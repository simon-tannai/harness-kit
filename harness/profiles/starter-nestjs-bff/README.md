# Starter: a NestJS backend on an outside data source

For a backend-only repository whose data comes from another system (Salesforce, for example) instead of its own database.

- One lane, `backend`, with the `nestjs-hex` stack pack.
- The data client plays the ORM's part: only repositories and clients may import and inject it (`ormPackages`, `ormTypes`).
- `sql/raw-interpolation` also watches the client's query methods (`sqlMethods`) and any text that starts like a SOQL or SOSL statement.
- The architecture check expects a Nest monorepo with `apps/`, `libs/domains/` and `libs/use-cases/`. In another layout, such as a single `src/` folder, most of its rules find nothing until you change the `units` in `architecture.config.json`.

**When the repository can't hold harness files** (a client's repository, for example), keep the profile outside it: copy this folder to `~/.claude/harness/<name>/`, where `<name>` is the folder name of your main clone (not of a worktree). The plugin finds it there, in every worktree of that repository. Two repositories with the same folder name share one profile, so rename one of them. Check first that the repository's owner allows this tooling on the code.
