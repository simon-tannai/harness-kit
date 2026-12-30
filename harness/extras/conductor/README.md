# Conductor settings for this repository

_An example to adapt: copy this folder to `conductor/` at the repository root, then replace the commands and paths in italics with the repository's own._

[Conductor](https://www.conductor.build) is a Mac app that runs several coding agents in parallel, each in its own git worktree. It keeps a repository's settings in the app (Settings, then the repository's name), per person and per Mac. It no longer reads `.conductor/settings.toml`, `.conductor/settings.local.toml` or `conductor.json`.

This folder holds what to enter there, and the scripts those settings call, so every teammate gets the same setup.

## The quick way: let a Conductor chat set it up

Paste this into a chat in a workspace of this repository:

> Use the bundled Conductor skill. Read conductor/README.md in this repository, then save its settings with the Conductor `GetRepositorySettings` and `UpdateRepositorySettings` tools. Call `GetRepositorySettings` first, and keep existing settings unless they contradict that file. Set the setup script, the actions and the run mode from its "Scripts" and "Actions" sections, and the four prompts from its "Prompts" section, verbatim. Don't create or edit settings files. If `UpdateRepositorySettings` isn't available, tell me what to enter by hand. Then summarize what you changed.

Check the result on the repository's Scripts and Actions tabs in Settings.

## Scripts

- Setup script: `./conductor/setup.sh`. It installs dependencies (with pnpm in the example; change the last line for another package manager), and checks:
  - that Node is on PATH, because the Claude Code hooks need it;
  - that its version matches `.nvmrc`;
  - that `python3` is on PATH, for the ui-ux-pro-max searches (a warning only).
- Archive script: none.

## Actions

Custom actions, to adapt to how you start the apps outside Docker:

- _The first web app:_ `pnpm --filter <app> dev --port $CONDUCTOR_PORT`
- _A second app:_ `pnpm --filter <app> dev --port $(($CONDUCTOR_PORT + 1))`
- _Backend tests in watch mode:_ `pnpm --dir <backend folder> test --watch`

Each server needs its own port, from the ten reserved from `$CONDUCTOR_PORT`. Services on fixed ports (a database, a cache, a proxy in Docker) run once on your Mac, not per workspace.

Run mode: concurrent.

## Files to copy

Nothing to set: Conductor reads `.worktreeinclude` at the repository root, and that file takes precedence over the setting.

## Environment

Nothing is required. Keep `ANTHROPIC_API_KEY` unset there, and in the shell that launches Conductor. If it is set, Claude Code may bill the API instead of your subscription.

## Prompts

These go in the prompt preferences on the Actions tab.

### Code review

```text
Review this workspace's diff against its base branch as an independent reviewer.
Read the repository's review files first (REVIEW.md, and the ones of the areas the diff touches), then the guide files they point to (AGENTS.md, each CLAUDE.md, the app's design file). If .context/spec.md exists, check each acceptance criterion and unexpected scenario against the code and its test.
For backend changes, run `harness-check architecture`; for frontend changes, run `harness-check frontend`. Report each new error as Important, with its rule ID.
For frontend changes, also read the layout as a 320 px phone first, and compare new components with `harness-check frontend --inventory <app>`: report duplicates of shared components.
Report only correctness bugs, security holes, spec gaps, violations of the written rules and weak tests (they assert implementation details, cannot fail, mock the unit under test, cover only the happy path, or skip the attacks of the catalog that apply (harness-facts attacks)). Unit specs are expected for the core only (harness-facts testing says which files).
Do not report style, formatting, or anything lint or typecheck already enforces.
Every finding needs file:line and a concrete failing scenario. Label each Important or Nit, with at most 5 Nits.
If nothing is Important, start with "No blocking issues".
```

### Fixing errors

```text
Find and fix the root cause. Do not suppress errors, loosen types, disable lint rules, edit tests, or touch the architecture or frontend config or baseline to make a failure disappear.
Re-run the failing command and show that it passes, then run the gate of the lane you changed: harness-gate <lane> (harness-lanes lists them).
```

### PR creation

```text
Write the description with:
- what changed and why (2 to 4 sentences);
- how it was verified: commands run and their results, including the gates and the architecture and frontend checks, the screens captured with harness-screens (320 px first), and what was not run;
- behavior or schema changes: migrations and the app that runs them, new environment variables, HTTP contract changes and the client change that goes with them, new ports;
- risks and rollback.
If .context/spec.md exists, map each acceptance criterion to the spec that covers it.
```

### Resolving conflicts

```text
Keep the intent of both sides. Do not change test expectations to resolve a conflict unless the conflict is in the tests themselves; if it is, explain the choice.
When both sides touched a module's providers, a port or a shared DTO, keep every token bound, every class implementing its port, and the backend and its clients consistent.
Re-run the gates afterwards: harness-gate all.
```
