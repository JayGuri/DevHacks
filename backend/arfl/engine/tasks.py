"""The two learning tasks, and how their data is split across clients."""

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import numpy as np

from .model import Array, Mlp

DATA = Path(__file__).resolve().parents[1] / "data"
CONTEXT = 10  # characters of context for next-character prediction
VOCAB = "\n !'&,-.:;?ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz3$"


@dataclass(frozen=True)
class Task:
    """`x` stays compact (pixels as bytes, characters as indices); `encode` makes it dense."""

    name: str
    model: Mlp
    labels: list[str]
    x: Array
    y: Array
    owner: Array  # which writer or speaker each example came from
    x_test: Array
    y_test: Array
    lr: float
    per_client: int = 300  # examples each device holds
    people: tuple[str, ...] = ()  # names behind `owner`, when they are known

    def encode(self, x: Array) -> Array:
        if self.name == "digits":
            return x.reshape(len(x), -1).astype(np.float32) / 255
        dense = np.zeros((len(x), CONTEXT * len(VOCAB)), np.float32)
        dense[np.arange(len(x))[:, None], np.arange(CONTEXT) * len(VOCAB) + x] = 1
        return dense


def text_examples(text: str) -> tuple[Array, Array]:
    """Slide a window over the text: `CONTEXT` characters in, the next one out."""
    index = {c: i for i, c in enumerate(VOCAB)}
    codes = np.array([index[c] for c in text if c in index], np.uint8)
    if len(codes) <= CONTEXT:
        return np.empty((0, CONTEXT), np.uint8), np.empty(0, np.uint8)
    windows = np.lib.stride_tricks.sliding_window_view(codes, CONTEXT + 1)
    return windows[:, :-1], windows[:, -1]


@lru_cache
def load_task(name: str) -> Task:
    if name == "digits":
        with np.load(DATA / "femnist_digits.npz") as d:
            return Task(
                name,
                Mlp(784, 64, 10),
                list("0123456789"),
                d["x_train"],
                d["y_train"],
                d["client_train"],
                d["x_test"],
                d["y_test"],
                lr=0.1,
            )
    if name == "shakespeare":
        with np.load(DATA / "shakespeare.npz") as d:
            texts = [str(t) for t in d["text"]]
            speakers = tuple(map(str, d["speakers"]))
        # The last 15% of every speaker's lines is held out.
        train = [text_examples(t[: int(len(t) * 0.85)]) for t in texts]
        test = [text_examples(t[int(len(t) * 0.85) :]) for t in texts]
        x_test, y_test = (np.concatenate([t[i] for t in test]) for i in (0, 1))
        keep = np.random.default_rng(0).permutation(len(y_test))[:3000]
        return Task(
            name,
            Mlp(CONTEXT * len(VOCAB), 64, len(VOCAB)),
            list(VOCAB),
            np.concatenate([t[0] for t in train]),
            np.concatenate([t[1] for t in train]),
            np.repeat(np.arange(len(train)), [len(t[1]) for t in train]),
            x_test[keep],
            y_test[keep],
            lr=0.5,
            per_client=1200,
            people=speakers,
        )
    raise ValueError(f"unknown task {name!r}")


def partition(task: Task, clients: int, alpha: float, per_client: int, rng: np.random.Generator) -> list[Array]:
    """Give each client its own people, then skew its labels with Dirichlet(alpha).

    Clients differ in two ways, as real devices do: handwriting (or voice), because no
    writer is shared, and label mix. Lower alpha means more skew.
    """
    people = rng.permutation(np.unique(task.owner))
    shards = []
    for group in np.array_split(people, clients):
        pool = np.flatnonzero(np.isin(task.owner, group))
        classes = task.y[pool]
        preference = rng.dirichlet(np.full(task.model.classes, alpha)) + 1e-6
        weights = preference[classes]
        if task.name == "shakespeare":  # keep natural character frequencies, tilt them mildly
            weights = np.sqrt(weights)
        size = min(per_client, len(pool))
        shards.append(rng.choice(pool, size, replace=False, p=weights / weights.sum()))
    return shards
