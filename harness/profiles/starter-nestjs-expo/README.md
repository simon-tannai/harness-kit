# Starter: a NestJS API and an Expo app

Two lanes: `backend` (the `nestjs-hex` stack pack, engineer `backend-engineer`) and `mobile` (the `expo` stack pack, engineer `mobile-developer`).

The paths (`api/`, `mobile/`, `packages/shared-types/`) are guesses. Copy this folder to `.claude/harness/` in the repository and run `/harness:init`, which adjusts every file to the code and asks you what it can't see.

The architecture check expects a Nest monorepo with `apps/`, `libs/domains/` and `libs/use-cases/`. In another layout, such as a single `src/` folder, most of its rules find nothing until you change the `units` in `architecture.config.json`. It knows TypeORM and Mongoose; name any other ORM in `ormPackages` and `ormTypes`.
