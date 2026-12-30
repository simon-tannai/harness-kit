# Harness kit

A Claude Code plugin that turns a feature request into tested, reviewed commits.

You describe the feature. A lead agent, the *maestro*, has other agents write a spec, failing tests, the code and two reviews. You approve the spec at the start, and you push at the end.

> **Status:** used on real projects, and new as a public one. Try it on a branch first, and report problems in [Issues](https://github.com/simon-tannai/harness-kit/issues).

## Who it is for

Teams and solo developers with a TypeScript repository that has a NestJS API, a Next.js app or an Expo app. The kit has no rules for other stacks.

## Why use it

- **The agent that writes the code can't rewrite the tests.** Each agent may edit only its own files.
- **Unfinished work goes back.** An engineer agent is sent back to work while its type check, lint, tests or code check fail. The *code check* is the kit's own check of your code against architecture and UI rules, such as "database code only in repositories".
- **You decide before any code exists.** You read a short spec, with what can go wrong, and you change it while that is still cheap.
- **Old code doesn't block you.** You accept today's rule violations once. After that, only new errors fail.

## What you need

- Claude Code 2.1.295 or later. Run `claude --version` to check.
- Node 20 or later, and git 2.31 or later.
- macOS or Linux. The kit is developed on macOS. On Windows, use WSL.
- Your project's dependencies, installed. If it uses TypeScript 7, the code checks may need [one more package](harness/checks/README.md#typescript).

**What it costs:** a full run starts many agents, and the planning, design and review agents run on Opus. Use it for a feature that needs a spec, not for a one-line change.

## Quick start

**Only use this in repositories you trust.** A repository's `.claude/harness/` folder decides which commands the plugin runs on your machine. The commands in its `gates.json` run when an agent finishes, without asking you, and the code checks load JavaScript from the repository. If you didn't write that folder, read it first.

1. **Install the plugin.** In a Claude Code session, type:

   ```text
   /plugin marketplace add simon-tannai/harness-kit
   /plugin install harness@harness-kit
   ```

   If you are asked for a scope, choose "Install for you (user scope)". To check, type `/harness`: the list must show `/harness:init` and `/harness:maestro`. If it doesn't, run `/reload-plugins`.

2. **Describe your repository to the plugin.** Open a session at the root of the repository and type:

   ```text
   /harness:init
   ```

   It reads your code, asks what it can't see, and writes its settings to `.claude/harness/`. Then it runs the code checks, shows you what they found, and waits for you.

3. **Accept today's violations.** On existing code the list is long, and that is normal. Read the possible security holes, fix the real ones, then tell it to accept the rest. [How to sort them](HOW-TO-USE.md#day-one-sort-the-findings).

4. **Commit, then check.** Commit `.claude/harness/` and `.gitignore`. Then ask: `Run harness-doctor, then harness-gate all --full, and show me the output`. The first must say "usable" and the second "pass". If not, ask Claude to fix the cause before you go on.

5. **Ask for a small feature.** On a new branch, type:

   ```text
   /harness:maestro Customers can download a yearly summary of their orders as a PDF.
   ```

6. **Approve the spec.** The maestro asks its questions, shows you a summary of the spec, and waits. Then the agents write the tests and the code, try to break the API, and review the result. You get a report and local commits. Nothing is pushed.

If Claude Code asks for your approval too often, [allow the plugin's own commands](HOW-TO-USE.md#allow-the-plugins-commands).

## Words used here

- **Maestro:** the lead agent. It starts the other agents, checks their work and asks you the questions.
- **Role:** one specialised agent, such as the tester or the backend engineer.
- **Lane:** the folders one engineer may edit, for example `api/**`.
- **Gate:** the checks a lane must pass: type check, code check, and lint and tests on the files this branch changed.
- **Hook:** a script that Claude Code runs by itself, here before an edit and when an agent finishes.
- **Profile:** the settings of your repository (lanes, gates, check rules, facts), in `.claude/harness/`.
- **Facts:** short notes about your project that each role reads first.
- **Baseline:** the list of rule violations that already exist and that you accept for now.

## Known limits

- **It prevents mistakes; it is not a security sandbox.** Every edit by a role is checked. Shell commands are checked too, but a script or a code formatter can still write anywhere. Your own sessions and the maestro are not limited.
- **One NestJS layout.** The backend rules expect a Nest monorepo with `apps/`, `libs/domains/` and `libs/use-cases/`. In another layout, most rules find nothing until you change the config.
- **One lane per engineer.** One backend, one web and one mobile lane. A second web lane needs an agent of your own in `.claude/agents/`.
- **The Expo rules are generic.** Expect to adjust the layers, the component list and the theme paths.
- **Screenshots are for web pages only.** For native apps, the designer agent works from the code and the device screenshots you give it.
- **Tests with a mocked database can't prove that a query is safe.** Run the important queries against a real database too.
- **Claude Code only.** The plugin doesn't run in claude.ai, Cowork or other coding agents.

## Documentation

- [How to use the harness kit](HOW-TO-USE.md): the full guide, from setup to troubleshooting.
- [Backend rules](harness/checks/README.md) and [frontend rules](harness/checks/FRONTEND.md): what each check looks for, and how to configure it.
- Starter profiles, the examples `/harness:init` starts from: [NestJS and Next.js](harness/profiles/starter-nestjs-next/README.md), [NestJS and Expo](harness/profiles/starter-nestjs-expo/README.md), [NestJS on an outside data source](harness/profiles/starter-nestjs-bff/README.md).
- [Optional files](harness/extras/README.md) to copy into a repository, including settings for [Conductor](https://www.conductor.build), a Mac app that runs several agents in parallel. You don't need Conductor.

## Contributing

Issues and small pull requests are welcome. After any change, run this in a terminal, from the root of your clone:

```sh
npm install --prefix /tmp/ts typescript@5     # once: the two code checks need it
node harness/scripts/selftest.mjs
node harness/checks/selftest.mjs --typescript /tmp/ts/node_modules/typescript
node harness/checks/selftest-frontend.mjs --typescript /tmp/ts/node_modules/typescript
claude plugin validate ./harness
```

For a release, raise `version` in [plugin.json](harness/.claude-plugin/plugin.json). Without a new version, users keep their old copy.

To report a security problem, use "Report a vulnerability" in the repository's Security tab, not a public issue.

## License

[MIT](LICENSE)
