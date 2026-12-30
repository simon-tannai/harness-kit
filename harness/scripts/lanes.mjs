// Shared by guard-paths.mjs and verify-gate.mjs: reads the profile's lanes.json and decides whether a
// role may change a path.
//
// lanes.json:
//   "lanes":  { "<name>": { "paths": [globs], "engineer": "<agent>", "scope": "api", "kind": "backend|web|mobile", "pack": "<pack>" } }
//   "roles":  { "<agent>": "specs-only" | "design-only" | "tests-only" | "read-only" }   (engineers come from "lanes")
//   "shared", "tests", "scratch", "spec", "protected": globs
//   "brief": globs of the UI brief, which only a design-only role edits (default: .context/ui-brief.md)
//   "blockedCommands": [{ "match": "<regex on a word of the command>", "flags": ["--x"], "reason": "..." }]
// An older shape (top-level "backend" and "frontend" glob lists, engineers in "roles") still loads.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { findProfile, git, IN_REPO_DIR, readProfileJson } from './profile.mjs';

export { git };
export const BUILT_IN_MODES = ['specs-only', 'design-only', 'tests-only', 'read-only'];
// Used only when the profile can't be read: these agents are blocked rather than let through.
export const KNOWN_ROLES = ['tech-lead', 'tester-engineer', 'backend-engineer', 'frontend-developer', 'mobile-developer', 'ui-ux-designer', 'code-reviewer', 'security-reviewer'];

// Small glob support: **, *, ?, {a,b}. Matched against repository-relative paths with forward slashes.
export function globToRegExp(glob) {
  let re = '';
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      braces++;
      re += '(?:';
    } else if (c === '}' && braces > 0) {
      braces--;
      re += ')';
    } else if (c === ',' && braces > 0) re += '|';
    else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

// The agent name in hook input: "backend-engineer", or "harness:backend-engineer" for this plugin's agents.
// Another plugin's agent keeps its prefix, so it never takes a role by accident.
export function roleOf(agentType) {
  if (typeof agentType !== 'string' || !agentType) return null;
  return agentType.replace(/^harness:/, '');
}

// Returns { lanes, source, profile }, or null when this project has no profile.
// Throws with a readable message when the file is invalid.
export function readLanes(root, ref = 'HEAD') {
  const profile = findProfile(root);
  if (!profile) return null;
  const { data, source } = readProfileJson(root, profile, 'lanes.json', ref);
  return { lanes: data, source, profile };
}

export function compileLanes(lanes, source) {
  const globs = (list, label, required = true) => {
    if (list === undefined && !required) return [];
    if (!Array.isArray(list) || !list.every((g) => typeof g === 'string')) {
      throw new Error(`${source}: "${label}" must be an array of globs`);
    }
    return list.map(globToRegExp);
  };
  // Lanes, in declaration order. An older shape had two fixed lanes.
  const declared = lanes.lanes ?? Object.fromEntries(['backend', 'frontend'].filter((k) => lanes[k]).map((k) => [k, { paths: lanes[k] }]));
  const lane = {};
  const info = {};
  const roles = { ...(lanes.roles ?? {}) };
  for (const [name, def] of Object.entries(declared)) {
    if (BUILT_IN_MODES.includes(name)) throw new Error(`${source}: a lane can't be named "${name}"`);
    lane[name] = globs(def.paths, `lanes.${name}.paths`);
    info[name] = { engineer: def.engineer ?? null, scope: def.scope ?? name, kind: def.kind ?? name, pack: def.pack ?? null };
    if (def.engineer) {
      if (roles[def.engineer] && roles[def.engineer] !== name) {
        throw new Error(`${source}: "${def.engineer}" is the engineer of the "${name}" lane and also has the mode "${roles[def.engineer]}". An agent works in one lane; give the second lane another agent.`);
      }
      roles[def.engineer] = name;
    }
  }
  const modes = [...BUILT_IN_MODES, ...Object.keys(lane)];
  for (const [role, mode] of Object.entries(roles)) {
    if (!modes.includes(mode)) throw new Error(`${source}: role "${role}" has unknown mode "${mode}" (expected ${modes.join(' | ')})`);
  }
  const blocked = (lanes.blockedCommands ?? []).map((b, n) => {
    if (typeof b.match !== 'string' || typeof b.reason !== 'string') throw new Error(`${source}: blockedCommands[${n}] needs "match" and "reason"`);
    return { match: new RegExp(b.match), flags: b.flags ?? [], reason: b.reason };
  });
  return {
    roles,
    modes,
    info,
    blocked,
    tests: globs(lanes.tests, 'tests'),
    scratch: globs(lanes.scratch, 'scratch'),
    spec: globs(lanes.spec, 'spec'),
    brief: globs(lanes.brief ?? ['.context/ui-brief.md'], 'brief'),
    shared: globs(lanes.shared, 'shared'),
    // The profile is protected even when the list forgets it.
    protected: [...globs(lanes.protected, 'protected', false), globToRegExp(`${IN_REPO_DIR}/**`)],
    lane,
  };
}

const matches = (list, rel) => list.some((re) => re.test(rel));

// Returns null when `rel` (repository-relative, forward slashes) may change in this mode,
// otherwise the explanation for the agent. `audit` relaxes the spec rule: an audit can't tell
// who touched the spec, and the hook already blocks Edit and Write on it.
export function verdict(c, mode, rel, { audit = false } = {}) {
  if (matches(c.protected, rel)) {
    return `${rel} is part of the harness (protected in the profile's lanes.json): roles never change it. If it is wrong or blocks you, stop and say so in your report.`;
  }
  if (mode === 'read-only') return `${rel}: this role is read-only. Report what should change instead.`;
  if (matches(c.spec, rel)) {
    return mode === 'specs-only' || audit
      ? null
      : `${rel} is the spec and only the tech lead edits it. If the spec is wrong or ambiguous, stop and report it.`;
  }
  if (matches(c.brief, rel)) {
    return mode === 'design-only' || audit
      ? null
      : `${rel} is the UI brief and only the UI/UX designer edits it. If it is wrong, unclear or can't be built, stop and report it.`;
  }
  if (matches(c.scratch, rel)) return null;
  if (mode === 'specs-only') {
    return `${rel} is outside .context/. The tech lead writes the spec only; describe code changes in the spec instead.`;
  }
  if (mode === 'design-only') {
    return `${rel} is outside .context/. The designer writes the UI brief and its review only; describe the change in the brief or in your findings instead.`;
  }
  const isTest = matches(c.tests, rel);
  if (mode === 'tests-only') {
    return isTest
      ? null
      : `${rel} is not a test file and this role only writes tests. If production code must change (a missing interface, a bug), say so in your report.`;
  }
  if (isTest) {
    return `${rel} is a test file and this role may not change tests. If a test looks wrong or contradicts the spec, stop and report it instead of working around it.`;
  }
  if (matches(c.shared, rel) || matches(c.lane[mode] ?? [], rel)) return null;
  const other = Object.keys(c.lane).find((name) => name !== mode && matches(c.lane[name], rel));
  return other
    ? `${rel} belongs to the ${other} lane. Describe the change you need there in your report; the maestro will route it.`
    : `${rel} is outside the ${mode} lane (see the profile's lanes.json). If it must change, say so in your report.`;
}

// package.json files whose "scripts" differ between `ref` and the working tree. Roles must not
// change scripts: `verify`, `test` and `lint` are what the gates run.
export function changedScripts(root, ref, files) {
  const prefix = git(root, ['rev-parse', '--show-prefix']).stdout?.trim() ?? '';
  const out = [];
  for (const rel of files) {
    if (!/(^|\/)package\.json$/.test(rel)) continue;
    const before = git(root, ['show', `${ref}:${prefix}${rel}`]);
    const parse = (text) => {
      try {
        return JSON.stringify(JSON.parse(text).scripts ?? {});
      } catch {
        return null;
      }
    };
    const old = before.status === 0 ? parse(before.stdout) : JSON.stringify({});
    const now = existsSync(path.join(root, rel)) ? parse(readFileSync(path.join(root, rel), 'utf8')) : JSON.stringify({});
    if (old !== now) out.push(rel);
  }
  return out;
}

// Paths changed since `ref` (committed, staged, unstaged, untracked), relative to `root`.
export function changedSince(root, ref) {
  const prefix = git(root, ['rev-parse', '--show-prefix']);
  if (prefix.status !== 0) throw new Error(`not a git repository: ${root}`);
  const top = git(root, ['rev-parse', '--show-toplevel']).stdout.trim();
  const diff = git(top, ['diff', '--name-only', '--no-renames', '-z', ref]);
  if (diff.status !== 0) throw new Error(`git diff ${ref} failed: ${diff.stderr.trim()}`);
  const untracked = git(top, ['ls-files', '--others', '--exclude-standard', '-z']);
  const p = prefix.stdout.trim();
  const all = new Set([...diff.stdout.split('\0'), ...untracked.stdout.split('\0')].filter(Boolean));
  return [...all].filter((f) => f.startsWith(p)).map((f) => f.slice(p.length)).sort();
}
