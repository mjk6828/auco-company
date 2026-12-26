"""Every table of every context, for Alembic and startup. Like main.py, this module may know all contexts."""


def import_all_tables() -> None:
    from .office.infrastructure import repository as _office  # noqa: F401
    from .skill.infrastructure import repository as _skill  # noqa: F401
    from .staff.infrastructure import repository as _staff  # noqa: F401
    from .work.infrastructure import approvals as _approvals  # noqa: F401
    from .work.infrastructure import division_issues as _division_issues  # noqa: F401
    from .work.infrastructure import issues as _issues  # noqa: F401
    from .work.infrastructure import publications as _publications  # noqa: F401
    from .work.infrastructure import repository as _work  # noqa: F401
    from .work.infrastructure import result_edits as _result_edits  # noqa: F401
    from .work.infrastructure import usage as _usage  # noqa: F401
    from .work.infrastructure import workflows as _workflows  # noqa: F401
