# The agent harness

_An example to adapt: copy it to `.claude/rules/harness.md` in the repository, so your own sessions know the harness is there._

This repository uses the `harness` plugin. Its profile is in `.claude/harness/`.

- `/harness:maestro <business request>` runs the delivery pipeline.
- `harness-facts project` prints the guide files and the lanes; `harness-facts <lane>`, `testing`, `design` and `security` print the rules for each.
- `harness-gate <lane>` runs a lane's checks; `harness-check architecture` and `harness-check frontend` run the code checks.
- The guide files (`AGENTS.md`, each `CLAUDE.md` and design file) are the source of truth. When the harness and a guide file disagree, follow the guide file.
- Tests: e2e specs first, in three layers per endpoint; unit specs for the core only.
- UI work: `.context/ui-brief.md` decides the look, the layout and the wording; `harness-screens` captures and measures the pages. When an app has a design file, that file is the design system and `ui-ux-pro-max` is for UX guidance only.
