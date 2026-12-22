from alembic import context

from arfl.db import SQLITE, Base, engine

with engine.connect() as connection:
    context.configure(connection=connection, target_metadata=Base.metadata, render_as_batch=SQLITE)
    with context.begin_transaction():
        context.run_migrations()
