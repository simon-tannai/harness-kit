#!/usr/bin/env node
// The engineers' gate. Steps live in the profile's gates.json, per lane (read from HEAD when the
// profile is committed with the repository):
//   { "base": ["origin/main", ...], "lanes": { "<lane>": [ { "name", "run": [argv], "cwd", "files", "hookBlocks", "timeoutSeconds" } ] } }
// In `run`, "{files}" becomes the matching changed files, "{harness}" the plugin folder and
// "{profile}" the profile folder.
//
//   node <plugin>/scripts/verify-gate.mjs hook     SubagentStop hook: the lane comes from the agent
//                                                  (the lane's engineer in lanes.json); other agents pass.
//   harness-gate <lane|all> [--full]               by hand (the maestro). --full also runs the steps
//                                                  whose files didn't change (for a baseline check).
//
// Before the steps: package.json "scripts" must be unchanged since HEAD, so the commands are the
// committed ones. A step runs only if this branch changed one of its `files` (since the merge base
// with gates.json `base`, committed or not).
//
// Exit 0 = pass. Exit 2 = failing (the output is fed back to the agent). Exit 1 = could not run: a
// missing folder, a missing tool (also behind `pnpm exec` or a package script), or a code check without
// its config or TypeScript. It is not a pass, but it doesn't block, so a broken environment never traps
// the agent.
// A step with "hookBlocks": false fails the gate by hand (the maestro) but never holds the agent in the
// hook: it is for failures only another role can fix, such as a core file without its unit spec.
// No `stop_hook_active` early exit on purpose: the gate keeps holding while the agent fixes things.
// Claude Code overrides a stop hook after eight blocks in a row with no tool call in between, and
// `maxTurns` in the agent file caps the rest.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { changedScripts, changedSince, compileLanes, git, globToRegExp, readLanes, roleOf } from './lanes.mjs';
import { PLUGIN_ROOT, projectRoot, readProfileJson } from './profile.mjs';

const args = process.argv.slice(2);
const isHook = args[0] === 'hook';
let input = {};
if (isHook) {
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    console.error('verify-gate: could not parse hook input');
    process.exit(1);
  }
}
const root = projectRoot(input.cwd || process.cwd());
const fail = (message) => {
  console.error(`verify-gate: ${message}`);
  process.exit(1);
};

// The profile: lanes (who is an engineer of which lane) and gates.
let compiled;
let profile;
let gates;
try {
  const found = readLanes(root, 'HEAD');
  if (!found) {
    if (isHook) process.exit(0); // no profile: this project doesn't use the harness
    fail('this project has no harness profile (.claude/harness/lanes.json). Run /harness:init first.');
  }
  profile = found.profile;
  compiled = compileLanes(found.lanes, found.source);
  const read = readProfileJson(root, profile, 'gates.json', 'HEAD').data;
  // An older shape had the lanes at the top level.
  gates = { base: read.base ?? [], lanes: read.lanes ?? Object.fromEntries(Object.keys(compiled.lane).filter((k) => read[k]).map((k) => [k, read[k]])) };
} catch (error) {
  fail(error.message);
}

let lanesToRun;
if (isHook) {
  const mode = compiled.roles[roleOf(input.agent_type)] ?? null;
  if (!mode || !compiled.lane[mode]) process.exit(0); // not an engineer
  lanesToRun = [mode];
} else {
  const which = args[0] ?? 'all';
  const known = Object.keys(gates.lanes);
  if (which !== 'all' && !known.includes(which)) fail(`usage: harness-gate <${[...known, 'all'].join('|')}> [--full]`);
  lanesToRun = which === 'all' ? known : [which];
}
const full = args.includes('--full');

// What this branch changed: since the merge base with the first base ref that exists.
let changed = [];
let since = 'HEAD';
try {
  for (const ref of gates.base ?? []) {
    if (git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).status !== 0) continue;
    const mergeBase = git(root, ['merge-base', 'HEAD', ref]);
    if (mergeBase.status === 0 && mergeBase.stdout.trim()) {
      since = mergeBase.stdout.trim();
      break;
    }
  }
  changed = changedSince(root, since);
} catch (error) {
  fail(error.message);
}

const problems = [];
const notices = []; // hook mode: failures of "hookBlocks": false steps, which the agent can't fix
const report = [];
const notRun = []; // steps that could not run: never a pass
// What pnpm, yarn, npx and the shell of a package script print when the tool they should start isn't installed.
const TOOL_MISSING = /^\s*(?:\[?ERR_PNPM_\w+\]?\s+|error )Command "[^"]+" not found\.?$|^(?:\S+ \S+: )?(?:\S*\/)?(?:ba|z|da)?sh: (?:(?:line )?\d+: )?\S+: (?:command )?not found$|npx canceled due to missing packages/m;
const tail = (r) => `${r.stdout ?? ''}\n${r.stderr ?? ''}`.trim().split('\n').slice(-60).join('\n');

// Scripts must be the committed ones.
for (const rel of changedScripts(root, 'HEAD', changedSince(root, 'HEAD'))) {
  problems.push(`${rel}: "scripts" changed since the last commit. Restore them: the gates run the committed scripts. If one must change, say so in your report.`);
}

for (const lane of lanesToRun) {
  for (const step of gates.lanes[lane] ?? []) {
    const globs = (step.files ?? []).map(globToRegExp);
    const matching = globs.length ? changed.filter((rel) => globs.some((re) => re.test(rel))) : [];
    const needsFiles = step.run.includes('{files}');
    // A deleted or renamed file counts as a change, but it can't be linted or tested.
    const files = needsFiles ? matching.filter((rel) => existsSync(path.join(root, rel))) : matching;
    if (globs.length && !files.length && (!full || needsFiles)) {
      report.push(`- skipped (nothing changed): ${step.name}`);
      continue;
    }
    const cwd = path.join(root, step.cwd ?? '.');
    if (!existsSync(cwd)) {
      notRun.push(`${step.name}: the folder ${step.cwd} doesn't exist`);
      continue;
    }
    const relToCwd = files.map((rel) => path.relative(cwd, path.join(root, rel)).split(path.sep).join('/'));
    const argv = step.run.flatMap((a) => (a === '{files}' ? relToCwd : [a.replaceAll('{harness}', PLUGIN_ROOT).replaceAll('{profile}', profile.dir)]));
    const result = spawnSync(argv[0], argv.slice(1), {
      cwd,
      encoding: 'utf8',
      timeout: (step.timeoutSeconds ?? 600) * 1000,
      maxBuffer: 50 * 1024 * 1024,
    });
    if (result.error?.code === 'ENOENT') {
      notRun.push(`${step.name}: ${argv[0]} not found`);
      continue;
    }
    // The code checks exit 2 when their config or TypeScript is missing: not something to fix in the code.
    const checkNotRun = result.status === 2 && step.run.some((a) => a.startsWith('{harness}/checks/'));
    if (checkNotRun || (result.status && TOOL_MISSING.test(tail(result)))) {
      notRun.push(`${step.name}: ${tail(result)}`);
      continue;
    }
    if (result.status === 0) {
      report.push(`- passed: ${step.name}`);
      continue;
    }
    report.push(`- FAILED: ${step.name}`);
    const why = result.status === null ? 'timed out or was killed' : `exited ${result.status}`;
    const entry = `${step.name} ${why} (${argv.join(' ')}, in ${step.cwd ?? '.'}):\n\n${tail(result)}`;
    if (isHook && step.hookBlocks === false) notices.push(entry);
    else problems.push(entry);
  }
}

report.push(...notRun.map((why) => `- COULD NOT RUN: ${why}`));
const flush = (stream) => new Promise((done) => stream.write('', done)); // macOS cuts piped output at 64 KB on exit
const header = `gate (${lanesToRun.join(' + ')}, changes since ${since === 'HEAD' ? 'HEAD' : since.slice(0, 10)}, ${changed.length} file(s))`;
if (!problems.length && notRun.length) {
  console.error(`${header}: could not run, so this is not a pass. Fix the environment or the profile's gates.json.\n${[...report, ...notices].join('\n')}`);
  await flush(process.stderr);
  process.exit(1);
}
if (!problems.length) {
  if (!isHook) console.log(`${header}: pass\n${report.join('\n')}`);
  else if (notices.length) console.error(`${header}: your part passes. Left for another role (the maestro's gate will route it):\n\n${notices.join('\n\n---\n\n')}`);
  await flush(isHook ? process.stderr : process.stdout);
  process.exit(0);
}
const text = `${header}: not done yet. Fix the code (never the tests, the scripts or the harness) and finish only when all of this passes.\n${report.join('\n')}\n\n${problems.join('\n\n---\n\n')}`;
if (isHook) console.error(text);
else console.log(text);
await flush(isHook ? process.stderr : process.stdout);
process.exit(2);
