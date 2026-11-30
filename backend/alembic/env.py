import asyncio
from logging.config import fileConfig

from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from alembic import context
from app.core.config import get_settings
from app.models import Base

config = context.config

# ConfigParser (used by set_main_option) treats `%` as its own interpolation
# syntax, so a percent-encoded password character like `%23` raises before
# a connection is attempted. Doubling it here escapes it for ConfigParser
# only; get_main_option reads back the original value unaffected.
config.set_main_option(
    "sqlalchemy.url", get_settings().database_url.replace("%", "%%")
)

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


def run_migrations_offline() -> None:
    """Run migrations in offline mode: configures a URL only, no Engine."""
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
    """Creates an Engine and associates a connection with the context."""

    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
        # Supabase installs PostGIS in `extensions`, not `public`, so
        # geography/geometry types need it on the search_path. include_object
        # above already excludes PostGIS's own tables from autogenerate
        # regardless, so this doesn't reintroduce diff noise.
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
