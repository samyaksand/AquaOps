import asyncio
from logging.config import fileConfig

from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from alembic import context
from app.core.config import get_settings
from app.models import Base

# this is the Alembic Config object, which provides
# access to the values within the .ini file in use.
config = context.config

# set_main_option stores the value via ConfigParser, which treats any `%` as
# its own interpolation syntax (e.g. a percent-encoded password character
# like `%23` for `#`) and raises before a connection is ever attempted.
# Doubling `%` here escapes it for ConfigParser only — the URL stored and
# later read back via config.get_main_option is unaffected, since
# ConfigParser un-escapes `%%` back to a single `%` on retrieval.
config.set_main_option(
    "sqlalchemy.url", get_settings().database_url.replace("%", "%%")
)

# Interpret the config file for Python logging.
# This line sets up loggers basically.
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def include_object(obj, name, type_, reflected, compare_to):
    """Keep PostGIS-managed objects (tiger, topology, spatial_ref_sys) out of autogenerate."""
    if type_ == "table":
        if obj.schema not in (None, "public"):
            return False
        if name == "spatial_ref_sys":
            return False
    return True

# other values from the config, defined by the needs of env.py,
# can be acquired:
# my_important_option = config.get_main_option("my_important_option")
# ... etc.


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode.

    This configures the context with just a URL
    and not an Engine, though an Engine is acceptable
    here as well.  By skipping the Engine creation
    we don't even need a DBAPI to be available.

    Calls to context.execute() here emit the given string to the
    script output.

    """
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        include_object=include_object,
        compare_type=True,
    )

    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        include_object=include_object,
        compare_type=True,
        include_schemas=False,
    )

    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    """In this scenario we need to create an Engine
    and associate a connection with the context.

    """

    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
        # PostGIS images put tiger/topology on the search_path; restricting to
        # public (plus extensions — see below) keeps their tables out of
        # autogenerate diffs. `extensions` is included because Supabase
        # installs PostGIS there rather than in public, so the geography/
        # geometry types this migration's DDL references (e.g. network_node's
        # `location geography(POINT,4326)` column) aren't resolvable without
        # it; `include_object` above already excludes PostGIS's own tables
        # (spatial_ref_sys, etc.) from autogenerate regardless of what's on
        # the search_path, so this doesn't reintroduce the diff noise the
        # narrower search_path was meant to avoid.
        connect_args={"server_settings": {"search_path": "public,extensions"}},
    )

    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)

    await connectable.dispose()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode."""

    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
