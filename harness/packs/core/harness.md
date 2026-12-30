# How the harness works

The repository's guide files are the source of truth (`harness-facts project` lists them). When the harness and a guide file disagree, follow the guide file and say so in your report.

- **The pipeline.** `/harness:maestro <business request>` directs the roles: a tech lead, a UI/UX designer, a tester, one engineer per lane, a code reviewer and a security reviewer.
- **Lanes.** Each role may only change its own files. A hook blocks every other edit, and an audit catches what went around it. A blocked edit means "report it", not "find another way".
- **Gates.** An engineer can't finish while its lane's gate is red: `harness-gate <lane>`.
- **Checks.** Two code checks enforce the architecture rules. Each has a baseline of accepted existing violations, which only a human updates.
  - `harness-check architecture` covers backend layers, injection through ports, unit specs for the core, and SQL built from strings.
  - `harness-check frontend` covers the rendering model, layers and reuse, design tokens, mobile first and storage. Its `--inventory <app>` lists the shared components to reuse.
- **The spec and the UI brief.** `.context/spec.md` decides behavior, data and the API. For web and mobile work, `.context/ui-brief.md` decides the layout at every width, the components, the look of each state and the wording. Only the tech lead changes the first, and only the designer the second.
- **Screens.** `harness-screens <name>=<url> ...` renders web pages from 320 to 1440 px, saves the screenshots in `.context/screens/` and measures sideways overflow, touch targets and text sizes.
- **Facts.** `harness-facts <topic>` prints the stack rules and this project's facts for a lane, for testing, for design or for security. Read your topic before you work.
- **Never touch the harness or the guide files:**
  - the plugin and the project's profile (`.claude/harness/`);
  - every `AGENTS.md`, `CLAUDE.md`, `DESIGN.md` and `REVIEW.md`.

If a `harness-*` command is not found, the plugin's `bin` folder is not on your PATH: say so in your report.
