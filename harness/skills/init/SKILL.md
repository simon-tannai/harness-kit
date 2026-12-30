---
name: init
description: Create or update this repository's harness profile (lanes, gates, checker configs and project facts) by reading its code and guide files. Run manually with /harness:init.
disable-model-invocation: true
---

You set up the harness for this repository: you write its profile, which the plugin's hooks, gates, checks and roles read. Extra instructions from me, if any: $ARGUMENTS

Work from what the repository says, never from what is usual elsewhere. Every fact you write comes from a guide file or from the code; what you can't find becomes a question to me.

## 1. See what exists

1. Run `harness-doctor`. If a profile exists, you are updating it: keep what is right, and tell me what you would change before you change it.
2. Read the guide files (`AGENTS.md`, every `CLAUDE.md`, design files, `REVIEW.md` files) and any architecture document under `docs/`.
3. Map the repository:
   - the package manager and the workspaces;
   - each app and what it is: a NestJS backend (`nest-cli.json`, `@nestjs/core`), a Next.js app (`next.config.*`), an Expo app (`expo` in `package.json`, `app.json`);
   - the `package.json` scripts for typecheck, lint and tests, and the test runner of each app;
   - the `tsconfig` path aliases;
   - on a backend: where controllers, app services, use cases, domain services and repositories live, how services are injected, which base classes exist, and what talks to the database or to an outside data source;
   - on a UI app: its routes, shared components, hooks, services, query keys, theme, how it renders, whether Playwright and the ui-ux-pro-max skill are installed, and the languages it ships.

## 2. Ask me, once

Ask everything in one message, each question with your recommended answer:

- **Where the profile lives:** `.claude/harness/` in the repository, committed (recommended), or `~/.claude/harness/<name>/` when the repository can't hold harness files. `<name>` is the folder name of the main clone, not of a worktree; `harness-doctor` prints the folder it looks in.
- **The lanes:** which folders each engineer owns, and who owns shared packages.
- **The core:** which files must have unit specs (usually domain services, use cases and security code).
- **The security contract:** anything the guide files don't say about sessions, status codes, roles and irreversible effects.
- **Anything you found that contradicts a guide file.**

## 3. Write the profile

Start from the closest skeleton in `${CLAUDE_PLUGIN_ROOT}/profiles/` (`starter-nestjs-next`, `starter-nestjs-expo` or `starter-nestjs-bff`), and write:

- **`lanes.json`:** one lane per engineer, with its paths, engineer (`backend-engineer`, `frontend-developer` or `mobile-developer`), commit scope, kind and stack pack (`nestjs-hex`, `next-static-shell` or `expo`). Then the modes of the other roles (`ui-ux-designer` is `design-only`; leave it out when there is no web or mobile lane), the test globs, including the shared test-helper folder, and the protected paths: the guide files, lint configs, and anything a role must never change.
- **`gates.json`:** per lane, the typecheck, the lint on changed files (never an auto-fixing command), the code check, and the tests this branch changed. Use the repository's real scripts.
- **`architecture.config.json`,** for a NestJS backend: the units, the allowed imports between them, the base classes, what counts as the ORM or data client, the core.
- **`frontend.config.json`,** for UI apps: each app with its platform, rendering model, layers and allowed files.
- **`facts/project.md`, `facts/<lane>.md` for each lane, `facts/testing.md`, `facts/security.md`;** for a repository with a web or mobile lane, `facts/design.md` (the design file and tokens, the widths, themes and languages to check, how to run the app and capture a signed-in page); and, if the repository has review files, `facts/review.md`. Keep each one short: what a newcomer must know that the stack rules don't say. Name real files and real helpers. Say where a guide file is the source of truth instead of repeating it.

Then make git ignore `.context/`, where the roles write the spec, the screenshots and any saved browser session: add it to `.gitignore`, or to `.git/info/exclude` when the repository can't hold harness files.

Leave nothing in italics or marked as a guess. If something stays unknown, say so in plain words in the file.

## 4. Check it

1. Run `harness-doctor` and fix what it reports.
2. Run `harness-check architecture --no-baseline` and `harness-check frontend --no-baseline`, where they apply. Group the findings by rule and tell me:
   - which look like false positives, with the config change that removes each;
   - which look real, and how many;
   - every `sql/raw-interpolation`, `fe/secure-storage` and `fe/safe-html` finding, one by one, because each may be a real hole.
3. **Stop and wait for me.** I decide what is accepted. Then I run `harness-check architecture --update-baseline` and `harness-check frontend --update-baseline` myself, or tell you to.
4. Run `harness-gate all --full`. It must pass on a clean default branch: the engineers can't finish on a red baseline. If a step fails for a reason that exists today, tell me, and propose to fix the cause or to remove the step.

## 5. Finish

Tell me:

- what you wrote and where, and what to commit;
- the questions still open;
- the permission rules that save approvals, to add to the settings: `Bash(harness-gate:*)`, `Bash(harness-facts:*)`, `Bash(harness-check:*)`, `Bash(harness-audit:*)`, `Bash(harness-lanes:*)`, `Bash(harness-doctor:*)`, `Bash(harness-screens:*)`;
- for Conductor, the setup script and prompts to adapt from `${CLAUDE_PLUGIN_ROOT}/extras/conductor/`;
- the smoke test: ask each role what its lane and gate are, and try one edit outside a lane.

Never run `/harness:maestro` yourself at the end.
