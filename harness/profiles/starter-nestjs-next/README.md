# Starter: a NestJS API and a Next.js app

Two lanes: `backend` (the `nestjs-hex` stack pack, engineer `backend-engineer`) and `frontend` (the `next-static-shell` stack pack, engineer `frontend-developer`). The UI/UX designer works on the `frontend` lane.

The paths (`api/`, `web/`, `packages/shared-types/`), the commands in `gates.json` and the rendering model in `frontend.config.json` are guesses. Copy this folder to `.claude/harness/` in the repository and run `/harness:init`, which adjusts every file to the code and asks you what it can't see.

The architecture check expects a Nest monorepo with `apps/`, `libs/domains/` and `libs/use-cases/`. In another layout, such as a single `src/` folder, most of its rules find nothing until you change the `units` in `architecture.config.json`. It knows TypeORM and Mongoose; name any other ORM in `ormPackages` and `ormTypes`.
