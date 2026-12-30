// Finds a project's harness profile and reads its files. Shared by the hooks, the gate and the checks.
//
// A profile holds lanes.json, gates.json, the checker configs and baselines, and facts/*.md.
// Lookup order:
//   1. $HARNESS_PROFILE (an absolute folder)
//   2. <project>/.claude/harness/               committed with the repository
//   3. ~/.claude/harness/<repository name>/     for repositories that can't hold harness files
// In a repository without a profile, the harness does nothing.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const IN_REPO_DIR = '.claude/harness';

export function git(cwd, args) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
}

// The project root the hooks, the gates and the commands work from: where Claude Code started when that
// folder has a profile, else the git top level (Claude Code may start in a subfolder).
export function projectRoot(cwd = process.cwd()) {
  const start = process.env.CLAUDE_PROJECT_DIR || cwd;
  if (existsSync(path.join(start, IN_REPO_DIR, 'lanes.json'))) return start;
  // --show-cdup, not --show-toplevel: it keeps symbolic links as they are in the paths of the hook input.
  const up = git(start, ['rev-parse', '--show-cdup']);
  return up.status === 0 ? path.resolve(start, up.stdout.trim()) : start;
}

// The repository's name, the same in every worktree of it (Conductor workspaces are worktrees).
export function repositoryName(root) {
  const common = git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (common.status === 0 && common.stdout.trim()) {
    const dir = common.stdout.trim().replace(/[\\/]\.git[\\/]?$/, '');
    return path.basename(dir);
  }
  return path.basename(root);
}

// Returns { dir, inRepo } or null.
export function findProfile(root) {
  const fromEnv = process.env.HARNESS_PROFILE;
  if (fromEnv && existsSync(path.join(fromEnv, 'lanes.json'))) {
    const rel = path.relative(root, fromEnv);
    return { dir: path.resolve(fromEnv), inRepo: !rel.startsWith('..') && !path.isAbsolute(rel) };
  }
  const local = path.join(root, IN_REPO_DIR);
  if (existsSync(path.join(local, 'lanes.json'))) return { dir: local, inRepo: true };
  const external = path.join(os.homedir(), '.claude', 'harness', repositoryName(root));
  if (existsSync(path.join(external, 'lanes.json'))) return { dir: external, inRepo: false };
  return null;
}

// Reads a profile file. For a profile inside the repository, the committed version at `ref` wins when
// the file is tracked, so a role that edits it through Bash can't widen its own lane.
export function readProfileText(root, profile, name, ref = 'HEAD') {
  const file = path.join(profile.dir, name);
  if (profile.inRepo && ref) {
    const top = git(root, ['rev-parse', '--show-toplevel']);
    if (top.status === 0) {
      const relToTop = path.relative(top.stdout.trim(), file).split(path.sep).join('/');
      const shown = git(root, ['show', `${ref}:${relToTop}`]);
      if (shown.status === 0) return { text: shown.stdout, source: `${name} at ${ref}` };
    }
  }
  if (!existsSync(file)) throw new Error(`${name} not found in the profile (${profile.dir})`);
  return { text: readFileSync(file, 'utf8'), source: `${name} (${profile.inRepo ? 'working tree' : profile.dir})` };
}

export function readProfileJson(root, profile, name, ref = 'HEAD') {
  const { text, source } = readProfileText(root, profile, name, ref);
  try {
    return { data: JSON.parse(text), source };
  } catch (error) {
    throw new Error(`${source} is not valid JSON (${error.message})`);
  }
}

// True when `abs` is inside the plugin or the profile: no role may write there, whatever its lane.
export function isHarnessPath(abs, profile) {
  const inside = (dir) => {
    const rel = path.relative(dir, abs);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  };
  return inside(PLUGIN_ROOT) || Boolean(profile && inside(profile.dir));
}
