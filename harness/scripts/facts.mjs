#!/usr/bin/env node
// Prints what a role must know before it works: the stack pack's rules, then this project's facts.
//
//   harness-facts                 the topics this project has
//   harness-facts project         the project: guide files, apps, commands, vocabulary
//   harness-facts <lane>          the lane's stack rules (its pack) and the project's facts for it
//   harness-facts testing         the test strategy, each lane's test rules, the project's test facts
//   harness-facts design          the UI and UX rules, then the project's design facts
//   harness-facts security        the project's security contract
//   harness-facts attacks         the attack catalog, then the security contract
//   harness-facts review          the project's review notes
//
// Pack files live in the plugin (packs/<pack>/rules.md, testing.md); project facts in the profile
// (facts/<topic>.md). A missing file is skipped, and said so.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { compileLanes, readLanes } from './lanes.mjs';
import { PLUGIN_ROOT, projectRoot } from './profile.mjs';

const topic = process.argv[2];
const root = projectRoot();
let found = null;
let lanes = null;
try {
  found = readLanes(root, null); // facts are read from the working tree
  if (found) lanes = compileLanes(found.lanes, found.source);
} catch (error) {
  console.error(`harness-facts: ${error.message}`);
  process.exit(1);
}
if (!found) {
  console.log('This project has no harness profile (.claude/harness/). Run /harness:init to create one. Until then, follow the repository\'s own guide files (AGENTS.md, CLAUDE.md).');
  process.exit(0);
}
const profileDir = found.profile.dir;
const laneNames = Object.keys(lanes.lane);

const stripFrontmatter = (text) => text.replace(/^---\n[\s\S]*?\n---\n/, '');
const out = [];
const missing = [];
function add(title, file, optional = false) {
  if (!existsSync(file)) {
    if (optional) return;
    missing.push(file.startsWith(profileDir) ? `facts/${path.basename(file)} (project profile)` : path.relative(PLUGIN_ROOT, file));
    return;
  }
  out.push(`<!-- ${title} -->\n${stripFrontmatter(readFileSync(file, 'utf8')).trim()}`);
}
const pack = (name, file) => path.join(PLUGIN_ROOT, 'packs', name, file);
const fact = (name) => path.join(profileDir, 'facts', `${name}.md`);

if (!topic) {
  console.log(`Topics: project, ${laneNames.join(', ')}, testing, design, security, attacks, review\nProfile: ${profileDir}`);
  process.exit(0);
}

if (topic === 'project') {
  add('How the harness works', pack('core', 'harness.md'));
  add('This project', fact('project'));
  out.push(`<!-- Lanes -->\n${laneNames.map((n) => `- ${n}: ${lanes.info[n].kind}, stack pack "${lanes.info[n].pack ?? 'none'}", engineer ${lanes.info[n].engineer ?? 'none'}. Details: harness-facts ${n}`).join('\n')}`);
} else if (laneNames.includes(topic)) {
  const info = lanes.info[topic];
  if (info.pack) add(`Stack rules: ${info.pack}`, pack(info.pack, 'rules.md'));
  add(`This project: the ${topic} lane`, fact(topic));
} else if (topic === 'testing') {
  add('Test strategy', pack('core', 'testing.md'));
  for (const n of laneNames) if (lanes.info[n].pack && existsSync(pack(lanes.info[n].pack, 'testing.md'))) add(`Tests in the ${n} lane (${lanes.info[n].pack})`, pack(lanes.info[n].pack, 'testing.md'));
  add('This project: tests', fact('testing'));
} else if (topic === 'design') {
  add('UI and UX rules', pack('core', 'design.md'));
  add('This project: design', fact('design'), true);
  const ui = laneNames.filter((n) => lanes.info[n].kind === 'web' || lanes.info[n].kind === 'mobile');
  out.push(`<!-- UI lanes -->\n${ui.length ? ui.map((n) => `- ${n} (${lanes.info[n].kind}): its stack rules and this project's facts are in harness-facts ${n}`).join('\n') : 'This project has no web or mobile lane.'}`);
} else if (topic === 'security') {
  add('This project: security contract', fact('security'));
} else if (topic === 'attacks') {
  add('Attack catalog', path.join(PLUGIN_ROOT, 'skills', 'break-the-api', 'SKILL.md'));
  add('This project: security contract', fact('security'));
} else if (topic === 'review') {
  add('This project: review notes', fact('review'));
} else {
  console.error(`harness-facts: unknown topic "${topic}". Topics: project, ${laneNames.join(', ')}, testing, design, security, attacks, review`);
  process.exit(1);
}

console.log(out.join('\n\n---\n\n') || '(nothing written for this topic yet)');
if (missing.length) console.log(`\n(Not found, so not shown: ${missing.join('; ')}. Say so in your report if you needed it.)`);
