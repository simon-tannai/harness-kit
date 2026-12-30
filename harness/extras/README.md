# Extras: optional files for a repository

Examples to copy into a repository and adapt. The plugin doesn't read them, and `/harness:init` doesn't write them.

| File here | Copy to | What it is for |
|---|---|---|
| `conductor/README.md`, `conductor/setup.sh` | `conductor/` | The Conductor settings of the repository: the setup script, the actions, and the review, fix, pull-request and conflict prompts |
| `worktreeinclude` | `.worktreeinclude` | The gitignored files (env files) each new workspace receives |
| `rules/harness.md` | `.claude/rules/harness.md` | A short pointer, so your own sessions know the harness is there. The plugin adds no rules to them by itself |

A profile's `lanes.json` should protect `conductor/**` and `.worktreeinclude`, as the starters do.
