# Archived migrations

These are the Prisma migrations that predate the P2.6 baseline (`migrations/00000000000000_baseline`,
the production schema as of 2026-10-08T14:19:58Z). They are history, not a build path: they cannot
rebuild a database (18 tables and ~100 functions never had a CREATE in any of them, and the order is
broken nine migrations in). Production's `_prisma_migrations` still lists them as applied.
Do not move them back.
