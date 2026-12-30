#!/usr/bin/env node
// harness-doctor: checks that this project's profile is complete and consistent.
// Exit 0 = usable (warnings may remain), 1 = problems to fix.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { compileLanes, readLanes } from './lanes.mjs';
import { git, PLUGIN_ROOT, projectRoot, repositoryName } from './profile.mjs';

const root = projectRoot();
const problems = [];
const warnings = [];
const notes = [];

let found = null;
try {
  found = readLanes(root, null);
} catch (error) {
  problems.push(error.message);
}
if (!found && !problems.length) {
  console.log(`No harness profile found. Looked for lanes.json in ${path.join(root, '.claude/harness')}, then in ${path.join(homedir(), '.claude/harness', repositoryName(root))}. Run /harness:init to create one.`);
  process.exit(1);
}

if (found) {
  const dir = found.profile.dir;
  notes.push(`profile: ${dir}${found.profile.inRepo ? '' : ' (outside the repository)'}`);
  let c = null;
  try {
    c = compileLanes(found.lanes, found.source);
  } catch (error) {
    problems.push(error.message);
  }
  const readJson = (name) => {
    const file = path.join(dir, name);
    if (!existsSync(file)) return null;
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      problems.push(`${name} is not valid JSON (${error.message})`);
      return null;
    }
  };
  if (c) {
    const agents = new Set(readdirSync(path.join(PLUGIN_ROOT, 'agents')).map((f) => f.replace(/\.md$/, '')));
    const packs = new Set(readdirSync(path.join(PLUGIN_ROOT, 'packs')));
    for (const [name, info] of Object.entries(c.info)) {
      if (!info.engineer) warnings.push(`lane "${name}" has no engineer: nobody may write there and its gate never runs from a hook`);
      else if (!agents.has(info.engineer)) warnings.push(`lane "${name}": engineer "${info.engineer}" is not an agent of this plugin (fine if your project defines it in .claude/agents/)`);
      if (!info.pack) warnings.push(`lane "${name}" has no stack pack: harness-facts ${name} will show the project's facts only`);
      else if (!packs.has(info.pack)) problems.push(`lane "${name}": unknown pack "${info.pack}" (have: ${[...packs].filter((p) => p !== 'core').join(', ')})`);
      if (!existsSync(path.join(dir, 'facts', `${name}.md`))) warnings.push(`facts/${name}.md is missing: the ${name} engineer gets no project facts`);
    }
    const hasUi = Object.values(c.info).some((info) => info.kind === 'web' || info.kind === 'mobile');
    for (const role of ['tech-lead', 'tester-engineer', ...(hasUi ? ['ui-ux-designer'] : []), 'code-reviewer', 'security-reviewer']) {
      if (!c.roles[role]) warnings.push(`"roles" doesn't list ${role}: its edits are not restricted${role === 'ui-ux-designer' ? ' (add "ui-ux-designer": "design-only")' : ''}`);
    }
    if (hasUi && !existsSync(path.join(root, '.claude/skills/ui-ux-pro-max/SKILL.md')) && !existsSync(path.join(homedir(), '.claude/skills/ui-ux-pro-max/SKILL.md'))) {
      warnings.push('the ui-ux-pro-max skill is not installed (.claude/skills/ui-ux-pro-max/): the UI/UX designer and the UI engineers work from the stack rules alone');
    }
    for (const topic of ['project', 'testing', 'security']) {
      if (!existsSync(path.join(dir, 'facts', `${topic}.md`))) warnings.push(`facts/${topic}.md is missing`);
    }
    const gates = readJson('gates.json');
    if (!gates) problems.push('gates.json is missing: the engineers have no gate');
    else {
      const gateLanes = gates.lanes ?? gates;
      for (const name of Object.keys(c.lane)) {
        const steps = gateLanes[name];
        if (!Array.isArray(steps) || !steps.length) {
          warnings.push(`gates.json has no steps for the "${name}" lane`);
          continue;
        }
        for (const step of steps) {
          if (!step.name || !Array.isArray(step.run) || !step.run.length) problems.push(`gates.json, lane "${name}": every step needs "name" and "run"`);
          if (step.cwd && !existsSync(path.join(root, step.cwd))) problems.push(`gates.json, "${step.name}": cwd ${step.cwd} doesn't exist`);
          for (const arg of step.run ?? []) {
            const m = /^\{profile\}\/(.+)$/.exec(arg);
            if (m && !existsSync(path.join(dir, m[1]))) problems.push(`gates.json, "${step.name}": ${arg} doesn't exist in the profile`);
            const h = /^\{harness\}\/(.+)$/.exec(arg);
            if (h && !existsSync(path.join(PLUGIN_ROOT, h[1]))) problems.push(`gates.json, "${step.name}": ${arg} doesn't exist in the plugin`);
          }
        }
      }
      for (const name of Object.keys(gateLanes)) {
        if (!['base', '_readme', 'lanes'].includes(name) && !c.lane[name] && gates.lanes) problems.push(`gates.json has steps for "${name}", which is not a lane`);
      }
    }
    for (const [config, baseline, check] of [['architecture.config.json', 'architecture.baseline.json', 'architecture'], ['frontend.config.json', 'frontend.baseline.json', 'frontend']]) {
      if (!existsSync(path.join(dir, config))) continue;
      readJson(config);
      if (!existsSync(path.join(dir, baseline))) warnings.push(`${baseline} is missing: every existing violation counts as new. Review "harness-check ${check} --no-baseline", then run "harness-check ${check} --update-baseline" yourself`);
    }
  }
  if (found.profile.inRepo) {
    const rel = path.relative(root, path.join(dir, 'lanes.json')).split(path.sep).join('/');
    if (git(root, ['ls-files', '--error-unmatch', rel]).status !== 0) {
      warnings.push('the profile is not committed: the hooks read the working tree, so a role could change its own lane, and new workspaces start without it. Commit .claude/harness/');
    }
  }
}

for (const n of notes) console.log(n);
for (const p of problems) console.log(`PROBLEM  ${p}`);
for (const w of warnings) console.log(`warning  ${w}`);
console.log(problems.length ? `harness-doctor: ${problems.length} problem(s), ${warnings.length} warning(s)` : `harness-doctor: usable, ${warnings.length} warning(s)`);
process.exit(problems.length ? 1 : 0);
