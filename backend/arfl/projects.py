"""Projects, membership, join requests and notifications.

Every route resolves access through `project_for`. A project you may not see returns 404,
so private projects cannot be discovered by guessing ids.
"""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, StringConstraints
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session as DbSession

from .auth import CurrentUser, Db, RateLimit, Viewer
from .db import JoinRequest, Member, Notification, Project, Run, User, new_code

router = APIRouter(prefix="/api", tags=["projects"])
code_limit = RateLimit(20, 60)
Text80 = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
Role = Literal["lead", "contributor"]


class ProjectIn(BaseModel):
    name: Text80
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = ""
    public: bool = False


class ProjectPatch(BaseModel):
    name: Text80 | None = None
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] | None = None
    public: bool | None = None


class MemberOut(BaseModel):
    user_id: str
    name: str
    role: Role
    joined_at: datetime


class RequestOut(BaseModel):
    id: str
    name: str
    message: str
    created_at: datetime


class ProjectCard(BaseModel):
    id: str
    name: str
    description: str
    public: bool
    role: Role | None
    requested: bool
    members: int
    runs: int


class ProjectOut(ProjectCard):
    people: list[MemberOut]
    invite_code: str | None  # leads only
    requests: list[RequestOut]  # leads only


class JoinIn(BaseModel):
    message: Annotated[str, StringConstraints(strip_whitespace=True, max_length=280)] = ""


class CodeIn(BaseModel):
    code: Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, min_length=8, max_length=8)]


class RoleIn(BaseModel):
    role: Role


class NotificationOut(BaseModel):
    id: str
    project_id: str | None
    message: str
    read: bool
    created_at: datetime


def role_in(db: DbSession, project_id: str, user: User | None) -> str | None:
    member = db.get(Member, (project_id, user.id)) if user else None
    return member.role if member else None


def project_for(db: DbSession, project_id: str, user: User | None, need: str = "view") -> tuple[Project, str | None]:
    """Load a project if `user` may "view" it, act as a "member", or act as a "lead"."""
    project = db.get(Project, project_id)
    role = role_in(db, project_id, user)
    if project is None or not (project.public or role):
        raise HTTPException(404, "Project not found.")
    if (need == "member" and role is None) or (need == "lead" and role != "lead"):
        who = "the project lead" if need == "lead" else "project members"
        raise HTTPException(403, f"Only {who} can do that.")
    return project, role


def notify(db: DbSession, user_id: str, project_id: str, message: str) -> None:
    db.add(Notification(user_id=user_id, project_id=project_id, message=message[:300]))


def _card(db: DbSession, project: Project, user: User | None) -> dict:
    # ponytail: a few small queries per card. Join them if lists ever exceed one page.
    asked = user and db.scalar(
        select(JoinRequest.id).where(JoinRequest.project_id == project.id, JoinRequest.user_id == user.id)
    )
    return {
        "id": project.id,
        "name": project.name,
        "description": project.description,
        "public": project.public,
        "role": role_in(db, project.id, user),
        "requested": bool(asked),
        "members": db.scalar(select(func.count()).select_from(Member).where(Member.project_id == project.id)),
        "runs": db.scalar(select(func.count()).select_from(Run).where(Run.project_id == project.id)),
    }


def _detail(db: DbSession, project: Project, user: User | None) -> ProjectOut:
    db.expire(project, ["members"])
    card = _card(db, project, user)
    lead = card["role"] == "lead"
    pending = select(JoinRequest).where(JoinRequest.project_id == project.id).order_by(JoinRequest.created_at)
    return ProjectOut(
        **card,
        people=[
            MemberOut(user_id=m.user_id, name=m.user.name, role=m.role, joined_at=m.joined_at) for m in project.members
        ],
        invite_code=project.invite_code if lead else None,
        requests=[
            RequestOut(id=r.id, name=r.user.name, message=r.message, created_at=r.created_at)
            for r in (db.scalars(pending) if lead else [])
        ],
    )


@router.get("/projects")
def list_projects(user: Viewer, db: Db) -> dict[str, list[ProjectCard]]:
    mine_query = select(Project).join(Member).where(Member.user_id == (user.id if user else ""))
    mine = db.scalars(mine_query.order_by(Project.created_at.desc())).all()
    open_query = select(Project).where(Project.public).order_by(Project.created_at.desc()).limit(30)
    ids = {p.id for p in mine}
    return {
        "mine": [ProjectCard(**_card(db, p, user)) for p in mine],
        "open": [ProjectCard(**_card(db, p, user)) for p in db.scalars(open_query) if p.id not in ids],
    }


@router.post("/projects", status_code=201)
def create_project(body: ProjectIn, user: CurrentUser, db: Db) -> ProjectOut:
    owned = select(func.count()).select_from(Member).where(Member.user_id == user.id, Member.role == "lead")
    if (db.scalar(owned) or 0) >= 20:
        raise HTTPException(409, "You already lead 20 projects. Delete one first.")
    project = Project(**body.model_dump(), members=[Member(user_id=user.id, role="lead")])
    db.add(project)
    db.commit()
    return _detail(db, project, user)


@router.get("/projects/{project_id}")
def get_project(project_id: str, user: Viewer, db: Db) -> ProjectOut:
    return _detail(db, project_for(db, project_id, user)[0], user)


@router.patch("/projects/{project_id}")
def edit_project(project_id: str, body: ProjectPatch, user: CurrentUser, db: Db) -> ProjectOut:
    project, _ = project_for(db, project_id, user, "lead")
    for key, value in body.model_dump(exclude_none=True).items():
        setattr(project, key, value)
    db.commit()
    return _detail(db, project, user)


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: str, user: CurrentUser, db: Db) -> None:
    from .runs import manager

    project, _ = project_for(db, project_id, user, "lead")
    for run in project.runs:
        manager.stop(run.id)
    db.delete(project)
    db.commit()


@router.post("/projects/{project_id}/code")
def rotate_code(project_id: str, user: CurrentUser, db: Db) -> ProjectOut:
    project, _ = project_for(db, project_id, user, "lead")
    project.invite_code = new_code()
    db.commit()
    return _detail(db, project, user)


@router.post("/join", dependencies=[Depends(code_limit)])
def join_with_code(body: CodeIn, user: CurrentUser, db: Db) -> ProjectOut:
    project = db.scalar(select(Project).where(Project.invite_code == body.code))
    if project is None:
        raise HTTPException(404, "No project uses that code. Check it with whoever sent it.")
    if role_in(db, project.id, user) is None:
        db.add(Member(project_id=project.id, user_id=user.id))
        _drop_request(db, project.id, user.id)
        db.commit()
    return _detail(db, project, user)


def _drop_request(db: DbSession, project_id: str, user_id: str) -> None:
    query = select(JoinRequest).where(JoinRequest.project_id == project_id, JoinRequest.user_id == user_id)
    if request := db.scalar(query):
        db.delete(request)


@router.post("/projects/{project_id}/requests", status_code=201)
def ask_to_join(project_id: str, body: JoinIn, user: CurrentUser, db: Db) -> ProjectOut:
    project, role = project_for(db, project_id, user)
    card = _card(db, project, user)
    if role or card["requested"]:
        raise HTTPException(409, "You are already a member." if role else "Your request is already waiting.")
    db.add(JoinRequest(project_id=project.id, user_id=user.id, message=body.message))
    for member in project.members:
        if member.role == "lead":
            notify(db, member.user_id, project.id, f"{user.name} asked to join {project.name}")
    db.commit()
    return _detail(db, project, user)


@router.post("/projects/{project_id}/requests/{request_id}/{decision}")
def decide_request(
    project_id: str, request_id: str, decision: Literal["approve", "decline"], user: CurrentUser, db: Db
) -> ProjectOut:
    project, _ = project_for(db, project_id, user, "lead")
    request = db.get(JoinRequest, request_id)
    if request is None or request.project_id != project.id:
        raise HTTPException(404, "That request was already handled.")
    if decision == "approve":
        db.add(Member(project_id=project.id, user_id=request.user_id))
    outcome = "approved" if decision == "approve" else "declined"
    notify(db, request.user_id, project.id, f"Your request to join {project.name} was {outcome}")
    db.delete(request)
    db.commit()
    return _detail(db, project, user)


def _other_leads(project: Project, user_id: str) -> bool:
    return any(m.role == "lead" and m.user_id != user_id for m in project.members)


@router.patch("/projects/{project_id}/members/{user_id}")
def change_role(project_id: str, user_id: str, body: RoleIn, user: CurrentUser, db: Db) -> ProjectOut:
    project, _ = project_for(db, project_id, user, "lead")
    member = db.get(Member, (project_id, user_id))
    if member is None:
        raise HTTPException(404, "That person is not in this project.")
    if body.role != "lead" and not _other_leads(project, user_id):
        raise HTTPException(409, "A project needs a lead. Promote someone else first.")
    if member.role != body.role:
        member.role = body.role
        notify(db, user_id, project.id, f"You are now a {body.role} on {project.name}")
    db.commit()
    return _detail(db, project, user)


@router.delete("/projects/{project_id}/members/{user_id}", status_code=204)
def remove_member(project_id: str, user_id: str, user: CurrentUser, db: Db) -> None:
    """A lead removes someone, or a member leaves."""
    project, _ = project_for(db, project_id, user, "member" if user_id == user.id else "lead")
    member = db.get(Member, (project_id, user_id))
    if member is None:
        raise HTTPException(404, "That person is not in this project.")
    if member.role == "lead" and not _other_leads(project, user_id):
        raise HTTPException(409, "A project needs a lead. Promote someone else, or delete the project.")
    db.delete(member)
    project.invite_code = new_code()  # the old one would let them straight back in
    if user_id != user.id:
        notify(db, user_id, project.id, f"You were removed from {project.name}")
    db.commit()


@router.get("/notifications")
def notifications(user: CurrentUser, db: Db) -> list[NotificationOut]:
    query = select(Notification).where(Notification.user_id == user.id).order_by(Notification.created_at.desc())
    return [NotificationOut.model_validate(n, from_attributes=True) for n in db.scalars(query.limit(30))]


@router.post("/notifications/read", status_code=204)
def read_notifications(user: CurrentUser, db: Db) -> None:
    db.execute(update(Notification).where(Notification.user_id == user.id).values(read=True))
    db.commit()
