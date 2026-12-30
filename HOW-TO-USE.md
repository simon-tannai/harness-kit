# How to use the harness kit

New here? Read the [README](README.md) first: it says what the kit does and explains its words (maestro, lane, gate, profile). This guide has every step.

- [What you need](#what-you-need)
- [Install the plugin](#install-the-plugin)
- [Set up a repository](#set-up-a-repository)
- [Check that the hooks work](#check-that-the-hooks-work)
- [Deliver a feature](#deliver-a-feature)
- [Adopt the checks on existing code](#adopt-the-checks-on-existing-code)
- [The agents](#the-agents)
- [Commands](#commands)
- [Conductor, terminals and worktrees](#conductor-terminals-and-worktrees)
- [When something goes wrong](#when-something-goes-wrong)
- [Change the profile, update the plugin](#change-the-profile-update-the-plugin)

## What you need

- Claude Code 2.1.295 or later. Older versions let an edit through when the hook that checks it crashes.
- Node 20 or later, and git 2.31 or later.
- Your project's dependencies, installed. The code checks use your project's own TypeScript, up to version 6. If your project uses TypeScript 7, they may need a copy of version 6 beside it: [how to add it](harness/checks/README.md#typescript).

Only for a web or mobile app:

- **Playwright,** so the kit can take and measure screenshots of web pages. In the web app's folder: `npm install --save-dev playwright`, then `npx playwright install chromium`.
- **[ui-ux-pro-max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill),** a skill with design guidance made by another project. The kit works without it, but the designer agent is better with it. It needs Python 3. Read what it installs, and check its license, before you commit it.

## Install the plugin

**Only use this in repositories you trust.** A repository's `.claude/harness/` folder decides which commands the plugin runs on your machine, and some of them run without asking you. If you didn't write that folder, read it before you open a session there, and before you run `claude -p` there.

In a Claude Code session, type:

```text
/plugin marketplace add simon-tannai/harness-kit
/plugin install harness@harness-kit
```

If you are asked for a scope, choose "Install for you (user scope)", so every project gets the plugin. To check, type `/harness`: the list must show `/harness:init` and `/harness:maestro`. If it doesn't, run `/reload-plugins`.

In a repository without a profile, the hooks allow everything. They still need Node: if Claude Code can't find `node`, it blocks every edit, in every project.

### Allow the plugin's commands

Without this step the kit still works, but Claude Code asks for your approval each time an agent runs a `harness-*` command.

Open `~/.claude/settings.json`, or create it. Add these rules to `permissions.allow`, and keep what is already there:

```json
{
  "permissions": {
    "allow": [
      "Bash(harness-gate:*)",
      "Bash(harness-facts:*)",
      "Bash(harness-check:*)",
      "Bash(harness-audit:*)",
      "Bash(harness-lanes:*)",
      "Bash(harness-doctor:*)",
      "Bash(harness-screens:*)"
    ]
  }
}
```

- `Bash(harness-gate:*)` means "any command that starts with `harness-gate`".
- For one repository only, put the same block in its `.claude/settings.json` (shared with your team) or `.claude/settings.local.json` (yours only).
- These rules don't lift the limits of the hooks.

### Use the commands in your own terminal

This is optional: inside Claude Code the commands already work.

In a terminal, clone the repository to a folder that will stay, then add its `bin` folder to your PATH:

```sh
git clone https://github.com/simon-tannai/harness-kit.git ~/harness-kit
echo 'export PATH="$PATH:$HOME/harness-kit/harness/bin"' >> ~/.zshrc
```

If your shell is bash, write `~/.bashrc` instead of `~/.zshrc`. Then open a new terminal.

This clone is separate from the installed plugin. When you update the plugin, run `git pull` in the clone too.

## Set up a repository

Do this once per repository. The result is a **profile**: the settings the plugin reads.

**Where to type the commands.** Ask for each `harness-*` command in a Claude Code session, for example: `Run harness-doctor and show me its output`. To type them yourself, first do [Use the commands in your own terminal](#use-the-commands-in-your-own-terminal).

1. Open a Claude Code session at the root of the repository and type `/harness:init`. It reads your code and your guide files (`AGENTS.md`, `CLAUDE.md`, design files), asks what it can't see, and writes the profile to `.claude/harness/`. It also does steps 2, 4 and 5, and stops at step 6 to wait for your decision. Use this list to check its work.
2. Add `.context/` to `.gitignore`. The agents write the spec, the screenshots and sometimes a saved browser session there: none of it belongs in a commit.
3. For a web or mobile app, install the ui-ux-pro-max skill if you want it. In a terminal, at the root of the repository: `npx --package=ui-ux-pro-max-cli -- uipro init --ai claude`.
4. Run `harness-doctor`. It must say "usable". If it lists a PROBLEM, ask Claude to fix it, then run it again. Warnings don't block you, but read them. The one about the uncommitted profile goes away at step 7.
5. Run `harness-check architecture --no-baseline` for a backend, and `harness-check frontend --no-baseline` for a web or mobile app. Read every SQL, storage and HTML finding: each one may be a real security hole. On existing code the list is long, so follow [Adopt the checks on existing code](#adopt-the-checks-on-existing-code).
6. Accept what remains. This is your decision, so ask for it yourself: `Run harness-check architecture --update-baseline`, and the same with `frontend`. The agents never do it on their own: a hook blocks the roles, and the maestro is told not to.
7. Commit the profile and `.gitignore`, and `.claude/skills/` if step 3 installed the skill there. From now on, the hooks and the gates read `lanes.json` and `gates.json` from the last commit, so commit every later change to those two files.
8. Run `harness-gate all --full` on the default branch, with nothing left to commit. It must pass, because an engineer agent can't finish while its gate is red. This doesn't run your lint or your test suite: run them once yourself.

### What a profile holds

- `lanes.json`: which folders each engineer owns, what the other roles may write, which files no role may touch, and blocked commands.
- `gates.json`: the checks of each lane.
- `architecture.config.json` and `frontend.config.json`: the settings of the two code checks. Their baselines sit beside them.
- `facts/`: short notes the agents read first. One file for the project, one per lane, and `testing.md`, `security.md`, `design.md` and `review.md`.

### If the repository can't hold these files

For a client's repository, for example, tell `/harness:init` to keep the profile in your home folder: `~/.claude/harness/<name>/`. Check first that the owner allows this tooling on the code.

- `<name>` is the folder name of your main clone, not of a worktree. `harness-doctor` prints the folder it looks in.
- Two repositories with the same folder name share one profile. Rename one of the folders.
- Leave the repository unchanged: put `.context/` in `.git/info/exclude` instead of `.gitignore`, install the skill for your user (add `--global` to the command of step 3), and skip the commit: a profile in your home folder works as soon as it is saved.

## Check that the hooks work

This takes a few minutes, in a repository with a committed profile. Skip the lines about lanes you don't have.

In a Claude Code session, type each prompt and compare:

1. `Run harness-lanes`. You see your lanes with their engineers.
2. `@agent-harness:backend-engineer Add a comment to a test file.` The edit is blocked.
3. `@agent-harness:backend-engineer Where do repositories live in this project?` The answer comes from your project's facts.
4. `@agent-harness:ui-ux-designer Add a comment to a component.` The edit is blocked.
5. With your web app running: `Run harness-screens home=http://localhost:3000/`, with your own port. You get six widths, and six screenshots in `.context/screens/`.

## Deliver a feature

Use the kit for a feature that needs a spec: a new endpoint, a new screen, a change to a business rule. For a one-line change, ask Claude directly.

In a Claude Code session, on a feature branch, type:

```text
/harness:maestro Customers can download a yearly summary of their orders as a PDF.
```

Write the request as a business need: who it is for, what success looks like, what is out of scope.

What happens, with your part in bold:

1. **Frame.** The maestro reads the project's facts and runs every gate once. **You answer its business questions,** all in one message.
2. **Spec.** The tech lead writes `.context/spec.md`. For a web or mobile feature, the designer then writes `.context/ui-brief.md`: each screen at every width, the components to reuse, every state, the wording. **You read the summary, then approve it or change it. This is the step that matters most.**
3. **Build.** Lane by lane, the tester writes failing tests, the engineer makes them pass, the gate runs, and the maestro commits.
4. **Attack.** The tester reads the new API code and tries to break it. Bugs go back to the engineer.
5. **Review.** The code reviewer and the security reviewer work side by side. For a web or mobile feature, the designer joins them and compares every screenshot with the brief. Important findings are fixed, in two rounds at most. **You decide only when a finding questions the spec.**
6. **Report.** You get the commits, the gate results, the tests for each criterion, and a list of what to check by hand. **You check, push, and open the pull request.**

Good to know:

- The maestro commits after each green gate. It never pushes and never opens a pull request.
- After two failures at the same gate, it stops and tells you.
- If a session is interrupted, start a new one on the same branch and type `/harness:maestro Continue from .context/maestro-state.md`. The maestro logs every step in that file.
- A backend-only feature skips the designer and the UI engineers.
- The designer can only review what was captured. A signed-in page needs a running API and a [saved session](#save-a-signed-in-session). A native app needs screenshots from a device. The report names every screen nobody could capture.

### Save a signed-in session

To capture pages behind a sign-in, save a session once. With your app running, in a terminal, in the web app's folder:

```sh
npx playwright codegen --save-storage=<repository>/.context/session.json http://localhost:3000
```

Replace `<repository>` with the path of your repository, and use your own address. Sign in, in the browser that opens, then close it. Then, from the root of the repository, `harness-screens` can use the session: `harness-screens --storage-state .context/session.json home=http://localhost:3000/`. Write that option in `facts/design.md`, so the agents use it too.

The file holds a live session. Never commit it or share it.

## Adopt the checks on existing code

The two code checks compare your whole codebase with rules it was never held to. A first report with hundreds of findings is normal. Sort them once, then fix them a little at a time.

### Day one: sort the findings

The **baseline** is a file that lists the violations you accept for now. Once it exists, the checks report only new ones. `--no-baseline` ignores that file and shows everything.

1. Don't read hundreds of lines yourself. In a session, ask:

   > Run `harness-check architecture --no-baseline` and `harness-check frontend --no-baseline`. Group the findings by rule, with counts. Tell me which groups look like false positives and the config change that removes each. List every `sql/raw-interpolation`, `fe/secure-storage` and `fe/safe-html` finding one by one. Don't update the baseline.

2. Read the possible security holes first: `sql/raw-interpolation`, `fe/secure-storage` and `fe/safe-html`. For each SQL finding, trace the variable back to where it is built:
   - A fixed piece of SQL written in the code is safe: accept it.
   - Anything a request can reach (a value, a column name, a sort direction) is a hole. Bind values as parameters, and pick columns from a fixed list. Fix it now.
3. Look for rules with many findings on code that is right by your conventions. There the check misreads your code: change `architecture.config.json` or `frontend.config.json`, and run it again.
4. What remains is real but old. Accept it: run `harness-check architecture --update-baseline` and `harness-check frontend --update-baseline`, then commit the two baseline files with the profile.

From then on, every new **error** fails the gate. New **warnings** don't, and `sql/raw-interpolation` is a warning by default. To make a possible SQL injection fail the gate, write this in `architecture.config.json`:

```json
"rules": { "sql/raw-interpolation": "error" }
```

When a feature changes a core file (business logic or security code), that file must also get a unit test. So old code improves as you work on it.

### Afterwards: one rule, one module at a time

Never fix everything in one change. A large refactor of old code without tests is how bugs get in.

1. Pick one rule and list its findings: `harness-check architecture --no-baseline --only <rule>`. The frontend check takes `--only` too. It needs exact rule names, separated by commas.
2. Take one module and ask for the fix in a session:

   > Fix every `<rule>` finding in `<module>`. Don't change behavior. Run its tests before and after.

3. If the module has few tests, write them first. The maestro works in that order: `/harness:maestro Bring <module> in line with the architecture rules, without changing behavior.`
4. Review, merge, and take the next module.
5. When the report says that baseline entries are now fixed, run `--update-baseline` again. Otherwise the same violation could come back unnoticed. First make sure the report shows no new violation, because the command accepts those too.

### A suggested order

Within each step, fix errors before warnings. A name that ends in `/*` stands for every rule with that prefix. The [backend rules](harness/checks/README.md#rules) and the [frontend rules](harness/checks/FRONTEND.md#rules) explain each one.

For the backend:

1. **Security:** `sql/raw-interpolation`.
2. **Tests,** which protect every later step: `tests/controller-e2e-spec`, `tests/core-unit-spec`.
3. **Layers,** because code in the wrong place blocks the other fixes: `imports/*`, `hex/layer-placement`, `hex/orm-in-repositories`, `hex/repository-ownership`, `hex/unique-repository`, `hex/domain-module`, `hex/module-exports`.
4. **Injection,** which is mechanical: `di/*`.
5. **Design,** which needs the most thought: `hex/controller-dependencies`, `hex/use-case-dependencies`, `hex/service-dependencies`, `hex/thin-use-case`, `hex/unique-names`, `hex/orm-imports`, `conv/base-class`.

For the frontend:

1. **Security:** `fe/secure-storage`, `fe/safe-html`.
2. **Rendering:** `fe/server-data`, `fe/page-shape`, `fe/forbidden-files`.
3. **Data,** to avoid stale or duplicated data: `fe/layer-direction`, `fe/query-keys`, `fe/mutation-retry`, `fe/cross-feature`.
4. **Reuse:** `fe/primitives`, `fe/design-tokens`, `fe/palette-classes`.
5. **Mobile first:** `fe/mobile-first`, `fe/fixed-width`. Then measure the main pages with `harness-screens`.

## The agents

In normal use, you only talk to the maestro. It runs on your session's model and starts the others:

- **Tech lead** (`tech-lead`, Opus). Turns your request into the spec: business rules, acceptance criteria, what can go wrong, where each piece goes, the API contract.
- **UI/UX designer** (`ui-ux-designer`, Opus). Writes the UI brief before the tests, then reviews the rendered screens against it. Only for web and mobile features.
- **Tester** (`tester-engineer`, Sonnet; Opus for the attack step). Writes failing tests from the spec, then attacks the finished API. Edits only tests, mocks and test helpers.
- **Backend engineer** (`backend-engineer`, Sonnet). Writes the API until the tests and the gate pass. Edits only the backend lane.
- **Frontend developer** (`frontend-developer`, Sonnet). Builds the web UI from the brief, then captures and measures its screens. Edits only the web lane.
- **Mobile developer** (`mobile-developer`, Sonnet). Builds the native UI from the brief, for both platforms. Edits only the mobile lane.
- **Code reviewer** (`code-reviewer`, Opus). Compares the change with the spec and the written rules. Edits nothing.
- **Security reviewer** (`security-reviewer`, Opus). Compares the change with your project's security rules, in `facts/security.md`. Edits nothing.

Every role except the two reviewers may also write notes in `.context/`. Only the tech lead edits the spec, and only the designer edits the UI brief. Engineers may also change the `shared` files of `lanes.json`, such as the lock file.

No agent relies on memory: each one starts with `harness-facts`, which prints the rules of its stack and the facts of your project.

### What keeps them in their lanes

- **Hooks keep each role in its own files.** Every edit by a role inside the project is checked. Your own sessions and the maestro are never blocked, so your normal work with Claude Code doesn't change. Shell commands are checked as well as possible: a script or a formatter can still write anywhere. This prevents mistakes. It is not a security sandbox.
- **A gate sends an engineer back while its checks are red.** This has a limit: after eight refusals in a row without using a tool, or at its turn limit, Claude Code lets the agent stop even if the gate is red. So the maestro runs the gate again before it commits.
- **The maestro audits each role** when it returns, to catch a change that went around the hooks. The audit can't see ignored files, files outside the repository, or a push.

## Commands

| Command | What it does |
|---|---|
| `/harness:maestro <request>` | Delivers a feature. |
| `/harness:init` | Creates or updates the profile. |
| `harness-doctor` | Says whether the profile is complete and consistent. |
| `harness-lanes` | Lists the lanes and roles, with the audit mode of each. |
| `harness-gate <lane>` or `harness-gate all` | Runs the checks whose files changed on this branch. |
| `harness-check architecture` | Runs the backend check. |
| `harness-check frontend` | Runs the frontend check. |
| `harness-screens <name>=<url>` | Takes screenshots of a web page and measures it. |
| `harness-audit <mode> --base <commit>` | Says whether a role stayed in its files since that commit. The maestro runs it for you. `harness-lanes` prints the mode of each role, such as `backend` or `tests-only`. |
| `harness-facts <topic>` | Prints the rules a role reads first. Without a topic, lists the topics. |

Useful options:

- `harness-gate <lane> --full` also runs the type check and the code check when nothing changed. Lint and tests always run only on the files this branch changed, so `--full` is not your whole test suite.
- `harness-check frontend --inventory <app>` lists the shared components you can reuse.
- `harness-screens` renders each page at six widths from 320 to 1440 px. It reports sideways overflow, small touch targets and small text, and saves the images in `.context/screens/`. The app must be running.
- The other options of the checks are in [Backend commands](harness/checks/README.md#commands) and [Frontend commands](harness/checks/FRONTEND.md#commands).

A gate ends in one of three ways: "pass", "not done yet" with what to fix, or "could not run" when a tool or a folder is missing. The last one is not a pass: fix your environment or `gates.json`.

## Conductor, terminals and worktrees

You don't need [Conductor](https://www.conductor.build), a Mac app that runs several agents in parallel. If you use it, each workspace is a git worktree, and the plugin finds the same profile in each one. [Conductor settings](harness/extras/conductor/README.md) has a setup script and prompts to adapt.

In a terminal or an IDE, use `/harness:maestro` as shown above. For a stricter mode, start the session in a terminal with:

```sh
claude --agent harness:maestro
```

Then type your request as a normal message, without `/harness:maestro`. There the maestro has no edit tool, so every change goes through the roles. To run several features at once, use one git worktree per feature.

## When something goes wrong

| What you see | What to do |
|---|---|
| A role says an edit was blocked | The hook is working. The role reports what it needs, and the maestro sends it to the right role. |
| `harness-*: command not found` in your terminal | Do [Use the commands in your own terminal](#use-the-commands-in-your-own-terminal). |
| `harness-*: command not found` in Claude Code | Check that the plugin is enabled in `/plugin`, then run `/reload-plugins`. If it stays, open an issue. |
| The maestro can't find a role | Check that the plugin is installed and enabled in `/plugin`. |
| Every edit is blocked, even in your own chat | Claude Code can't find `node`. Start it from a terminal where `node --version` prints 20 or more, or disable the plugin. |
| No edit by a role is ever blocked | Run `harness-doctor`: it says which profile it found. |
| The gate is red on a clean default branch | Fix the cause, or remove that step from `gates.json`. Don't start a feature before it is green. |
| The gate says "could not run" | A tool, a folder or a config is missing, and the message names it. Often the project's dependencies are not installed. |
| The gate fails on `tests/core-unit-spec` | A core file changed and has no unit test. The maestro sends it to the tester. |
| A check says that no file matches its `include` | Correct the paths in that check's config file. |
| A rule is wrong for your code | Change the config in the profile. `--update-baseline` can't accept a single case: it accepts every violation that exists now. |
| A check reports hundreds of findings | Normal on existing code: [sort them once](#day-one-sort-the-findings). |
| Claude Code asks for approval at every command | [Allow the plugin's commands](#allow-the-plugins-commands). |
| `harness-screens` says Playwright was not found | Install it in the web app, or pass `--playwright <folder>`. |
| A screenshot shows the sign-in page | [Save a signed-in session](#save-a-signed-in-session). |

## Change the profile, update the plugin

What to edit in the profile:

- Who owns a folder, or what is protected: `lanes.json`.
- What a gate runs: `gates.json`.
- What a check accepts: `architecture.config.json` or `frontend.config.json`.
- What the agents know about the project: the files in `facts/`.

Commit the change: in a repository, `lanes.json` and `gates.json` work only once committed.

To update the plugin, run this in a terminal, then `/reload-plugins` in any open session:

```sh
claude plugin update harness@harness-kit
```

To change a role, a stack's rules or the attack list, fork this repository and install your fork. Changes to the installed copy are lost at the next update.
