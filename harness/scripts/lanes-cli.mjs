#!/usr/bin/env node
// harness-lanes: what the maestro needs to run the pipeline in this project.
// Prints the lanes in order with their engineer, kind, commit scope and gate; --json for scripts.

import { compileLanes, readLanes } from './lanes.mjs';
import { projectRoot, readProfileJson } from './profile.mjs';

const root = projectRoot();
try {
  const found = readLanes(root, 'HEAD');
  if (!found) {
    console.log('No harness profile in this project (.claude/harness/). Run /harness:init first.');
    process.exit(1);
  }
  const c = compileLanes(found.lanes, found.source);
  const gates = readProfileJson(root, found.profile, 'gates.json', 'HEAD').data;
  const gateLanes = gates.lanes ?? gates;
  const lanes = Object.keys(c.lane).map((name) => ({ name, ...c.info[name], gate: gateLanes[name] ? `harness-gate ${name}` : null, steps: (gateLanes[name] ?? []).length }));
  const others = Object.entries(c.roles).filter(([, mode]) => !c.lane[mode]).map(([role, mode]) => ({ role, mode }));
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ profile: found.profile.dir, inRepo: found.profile.inRepo, lanes, roles: others }, null, 2));
  } else {
    console.log(`Profile: ${found.profile.dir}${found.profile.inRepo ? '' : ' (outside the repository)'}`);
    console.log('Lanes, in pipeline order:');
    for (const l of lanes) {
      console.log(`- ${l.name} (${l.kind}): engineer ${l.engineer ?? 'none'}, audit mode "${l.name}", gate ${l.gate ?? 'none'} (${l.steps} step(s)), tester phase "red ${l.name}", commit scope "${l.scope}"`);
    }
    console.log('Other roles:');
    for (const r of others) console.log(`- ${r.role}: audit mode "${r.mode}"`);
  }
} catch (error) {
  console.error(`harness-lanes: ${error.message}`);
  process.exit(1);
}
