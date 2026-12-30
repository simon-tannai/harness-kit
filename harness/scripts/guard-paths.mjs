#!/usr/bin/env node
// Keeps each role in its lane. Rules live in the project profile's lanes.json (see profile.mjs),
// read from HEAD when the profile is committed with the repository.
//
// 1. Hook, wired in the plugin's hooks/hooks.json on PreToolUse (Edit, MultiEdit, Write, NotebookEdit, Bash):
//      node <plugin>/scripts/guard-paths.mjs hook
//    The hook input names the subagent (`agent_type`); lanes.json maps it to a mode:
//      specs-only   .context/ only                                 (tech-lead)
//      design-only  .context/ only, never the spec; owns the UI brief (ui-ux-designer)
//      tests-only   test files and .context/ only                  (tester-engineer)
//      <lane>       that lane's paths + `shared`, never tests       (the lane's engineer)
//      read-only    nothing                                        (the reviewers)
//    `protected` paths, the profile and the plugin itself are blocked in every mode. Sessions and
//    agents without a mode (your own chats, the maestro) are never blocked, and a project without a
//    profile is left alone.
//    For Bash, the hook blocks git commands that change history or branches, `--update-baseline`,
//    the profile's `blockedCommands`, and shell writes (redirects, rm, mv, cp, sed -i, tee ...)
//    whose targets break the lane. It follows a literal `cd`.
//    That parse is best effort: `bash -c`, `eval`, a command substitution in quotes, `timeout`, `xargs`,
//    `find -delete`, `patch`, `tar`, `curl -o`, git's own file commands (except for a read-only role), the
//    command after `cd x ||`, scripts and formatters go unseen. After `cd x && cmd &` the folder stays x, as in
//    zsh; bash goes back. The audit below is the backstop.
//    Exit 2 = block (stderr is shown to the agent). Exit 1 = could not decide. Exit 0 = allow.
//
// 2. Audit, run by the maestro after a role returns, to catch what went around the hook:
//      harness-audit <mode> --base <commit before the role started>
//    Checks every path changed since --base (committed, staged, unstaged, untracked) with the
//    lanes as they were at --base, flags commits made by the role and changes to package.json
//    "scripts". Exit 0 = clean, 2 = violations (listed on stdout), 1 = could not run.
//    Gitignored files are invisible to it.

import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { changedScripts, changedSince, compileLanes, git, KNOWN_ROLES, readLanes, roleOf, verdict } from './lanes.mjs';
import { isHarnessPath, PLUGIN_ROOT, projectRoot } from './profile.mjs';

function fail(message) {
  console.error(`guard-paths: ${message}`);
  process.exit(1);
}

// ------------------------------------------------------------------ hook

// The folder without symbolic links, also when its last parts don't exist yet.
function real(abs) {
  try {
    return realpathSync(abs);
  } catch {
    const parent = path.dirname(abs);
    return parent === abs ? abs : path.join(real(parent), path.basename(abs));
  }
}

function runHook() {
  let input;
  try {
    input = JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    fail('could not parse hook input');
  }
  const role = roleOf(input.agent_type);
  if (!role) process.exit(0); // the main conversation: never blocked here

  const root = projectRoot(input.cwd || process.cwd());
  let c;
  let profile;
  try {
    const found = readLanes(root, 'HEAD');
    if (!found) process.exit(0); // no profile: this project doesn't use the harness
    profile = found.profile;
    c = compileLanes(found.lanes, found.source);
  } catch (error) {
    if (!KNOWN_ROLES.includes(role)) process.exit(0);
    console.error(`Blocked: ${error.message}. ${role} can't work until the profile is fixed: stop and say so in your report.`);
    process.exit(2);
  }
  const mode = c.roles[role];
  if (!mode) process.exit(0);

  const cwd = input.cwd || root;
  const block = (reason) => {
    console.error(`Blocked: ${reason}`);
    process.exit(2);
  };
  // Refuses the target, whatever its name. As written, then with the symbolic links of its folder resolved: on macOS
  // /tmp is /private/tmp, and a workspace package is linked in node_modules. The target itself may be a link: `rm link`.
  const judge = (target, explain) => {
    const written = path.resolve(cwd, target);
    for (const [abs, name] of [[written, (p) => p], [path.join(real(path.dirname(written)), path.basename(written)), real]]) {
      const [top, own, plugin] = [root, profile.dir, PLUGIN_ROOT].map(name);
      if (isHarnessPath(abs, { dir: own })) block(`${target} belongs to the harness (the plugin or this project's profile): roles never change it. If it is wrong or blocks you, stop and say so in your report.`);
      const holds = [top, own, plugin].find((dir) => dir !== abs && !path.relative(abs, dir).startsWith('..'));
      if (holds) block(`${target} contains ${holds}: roles never change it.`);
      const rel = path.relative(top, abs).split(path.sep).join('/') || '.';
      if (rel.startsWith('..') || path.isAbsolute(rel)) continue; // elsewhere outside the project: not this hook's business
      const reason = verdict(c, mode, rel);
      if (reason) block(explain(reason));
    }
  };

  if (input.tool_name === 'Bash') {
    const command = String(input.tool_input?.command ?? '');
    const { gitReason, targets, other } = inspectShell(command, cwd, c.blocked, mode === 'read-only');
    if (gitReason) block(gitReason);
    if (other) block(other);
    for (const target of targets) judge(target, (reason) => `this command writes to ${reason} If it doesn't write there, rephrase it without the redirect or file argument.`);
    process.exit(0);
  }

  const target = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (!target) process.exit(0);
  judge(target, (reason) => reason);
  process.exit(0);
}

// ------------------------------------------------------------------ shell parsing (best effort)

// Splits a command line into simple commands: { words, redirects, depth }. Handles quotes, escapes,
// comments, heredoc bodies, and the operators ; && || | & ( ) and newlines. `depth` counts the subshells
// around a command, where a `cd` ends with the subshell: ( ), each part of a pipe, a command sent to the background.
function splitCommands(command) {
  const cmds = [];
  let words = [];
  let redirects = [];
  let cur = '';
  let inWord = false;
  let expectTarget = null; // 'file' after > or >>, 'skip' after < or <<
  let depth = 0;
  const heredocs = [];
  const pushWord = () => {
    if (!inWord) return;
    if (expectTarget === 'file') redirects.push(cur);
    else if (expectTarget === 'heredoc') heredocs.push(cur.replace(/^-/, ''));
    else if (expectTarget !== 'skip') words.push(cur);
    expectTarget = null;
    cur = '';
    inWord = false;
  };
  const endCommand = () => {
    pushWord();
    if (words.length || redirects.length) cmds.push({ words, redirects, depth });
    words = [];
    redirects = [];
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === '\\' && i + 1 < command.length) {
      if (command[i + 1] !== '\n') {
        cur += command[i + 1];
        inWord = true;
      }
      i++;
    } else if (ch === "'") {
      const end = command.indexOf("'", i + 1);
      cur += command.slice(i + 1, end < 0 ? undefined : end);
      inWord = true;
      i = end < 0 ? command.length : end;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < command.length && command[j] !== '"') {
        if (command[j] === '\\' && j + 1 < command.length) j++;
        cur += command[j];
        j++;
      }
      inWord = true;
      i = j;
    } else if (ch === '#' && !inWord) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++;
    } else if (ch === '\n') {
      endCommand();
      while (heredocs.length) {
        const tag = heredocs.shift();
        let next = command.indexOf('\n', i + 1);
        while (true) {
          const line = command.slice(i + 1, next < 0 ? undefined : next);
          i = next < 0 ? command.length : next;
          if (line.trim() === tag || next < 0) break;
          next = command.indexOf('\n', i + 1);
        }
      }
    } else if (ch === ' ' || ch === '\t') {
      pushWord();
    } else if (ch === ';' || ch === '|' || ch === '(' || ch === ')' || (ch === '&' && command[i + 1] !== '>')) {
      const before = cmds.length;
      endCommand();
      if ((ch === '|' || ch === '&') && command[i + 1] === ch) {
        i++;
        continue;
      }
      if (ch === '|' && command[i + 1] === '&') i++; // |& pipes stderr too
      if (ch === '(') depth++;
      if (ch === ')') depth = Math.max(0, depth - 1);
      if ((ch === '|' || ch === '&') && cmds.length > before) cmds.at(-1).depth++;
      if (ch !== '(' && ch !== ';') cmds.push({ words: [], redirects: [], depth }); // back in the outer shell
    } else if (ch === '>' || (ch === '&' && command[i + 1] === '>')) {
      if (ch === '&') i++;
      if (/^\d+$/.test(cur)) {
        cur = '';
        inWord = false;
      } else pushWord();
      if (command[i + 1] === '>') i++;
      if (command[i + 1] === '|') i++;
      if (command[i + 1] === '&') {
        // fd duplication such as 2>&1: no file
        i++;
        while (i + 1 < command.length && /[0-9-]/.test(command[i + 1])) i++;
        continue;
      }
      expectTarget = 'file';
    } else if (ch === '<') {
      pushWord();
      if (command[i + 1] === '<') {
        i++;
        if (command[i + 1] === '<') {
          i++;
          expectTarget = 'skip'; // here-string
        } else expectTarget = 'heredoc';
      } else if (command[i + 1] === '(') {
        endCommand();
      } else {
        if (command[i + 1] === '&') i++; // <&- and <&0
        expectTarget = 'skip';
      }
    } else {
      cur += ch;
      inWord = true;
    }
  }
  endCommand();
  return cmds;
}

const GIT_STATE = new Set(['commit', 'push', 'pull', 'reset', 'rebase', 'merge', 'cherry-pick', 'revert', 'stash', 'switch', 'clean', 'update-ref', 'filter-branch', 'filter-repo', 'replace', 'notes', 'am']);

// Words that come before a command without being one.
const PREFIXES = new Set(['sudo', 'command', 'env', 'nohup', 'time', 'exec', 'if', 'then', 'elif', 'else', 'while', 'until', 'do', '{', '!']);

// Returns the write targets as absolute paths, and the reason to refuse the command, if any.
function inspectShell(command, cwd, blocked = [], readOnly = false) {
  const targets = [];
  const dirs = [cwd]; // the current folder, one entry per subshell level
  const resolve = (target) => {
    const expanded = target.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, homedir()).replace(/^\$PWD(?=\/|$)/, dirs.at(-1));
    // Other variables and /dev/null: unknown or harmless.
    return !expanded || /^(?:\/dev\/|\$|~)/.test(expanded) ? null : path.resolve(dirs.at(-1), expanded);
  };
  const add = (...list) => targets.push(...list.map(resolve).filter(Boolean));
  const isFolder = (abs) => {
    try {
      return statSync(abs).isDirectory();
    } catch {
      return false; // missing, or not readable
    }
  };
  // Copying or moving into a folder writes a file of that name there. `cp -R src/. dest` writes several.
  const addInto = (dest, sources) => {
    const abs = resolve(dest);
    if (abs && isFolder(abs)) targets.push(...sources.map((s) => path.join(abs, path.basename(s) === '.' ? '*' : path.basename(s))));
    else add(dest);
  };
  let gitReason = null;
  let other = null;
  for (const { words: raw, redirects, depth } of splitCommands(command)) {
    while (dirs.length <= depth) dirs.push(dirs.at(-1));
    dirs.length = depth + 1;
    add(...redirects);
    const words = [...raw];
    while (words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]) || PREFIXES.has(words[0]))) words.shift();
    if (!words.length) continue;
    const cmd = path.basename(words[0]);
    const rest = words.slice(1);
    const operands = rest.filter((w) => !w.startsWith('-'));

    if (rest.includes('--update-baseline') && words.some((w) => /check-(architecture|frontend)|harness-check/.test(w))) {
      other = 'the architecture and frontend baselines are updated by humans only. Fix the violation instead, or report why the rule is wrong.';
    }
    // The profile's blockedCommands: a word of the command matches, and (when flags are listed) one of them is present.
    for (const rule of blocked) {
      if (!words.some((w) => rule.match.test(w))) continue;
      if (rule.flags.length && !rest.some((w) => rule.flags.some((f) => w === f || w.startsWith(`${f}=`)))) continue;
      other = rule.reason;
    }
    if (['npm', 'pnpm', 'yarn'].includes(cmd) && rest.includes('pkg') && rest.some((w) => w === 'set' || w === 'delete') && rest.some((w) => w.startsWith('scripts'))) {
      other = 'package.json "scripts" are part of the harness (verify, test and lint are what the gates run). Report the change you need instead.';
    }

    if (cmd === 'git') {
      let k = 0;
      while (k < rest.length && rest[k].startsWith('-')) k += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(rest[k]) ? 2 : 1;
      const sub = rest[k];
      const subArgs = rest.slice(k + 1);
      const flags = (list) => subArgs.some((a) => list.includes(a) || list.some((f) => f.startsWith('--') && a.startsWith(`${f}=`)));
      let blocked = GIT_STATE.has(sub);
      if (sub === 'checkout') blocked = !subArgs.includes('--');
      if (sub === 'branch') blocked = flags(['-d', '-D', '-m', '-M', '-c', '-C', '-f', '--delete', '--move', '--copy', '--force', '--set-upstream-to', '-u']) || subArgs.some((a) => !a.startsWith('-'));
      if (sub === 'tag') blocked = subArgs.some((a) => !['-l', '--list', '-n'].includes(a) && !a.startsWith('--sort') && !a.startsWith('-n'));
      if (sub === 'config') blocked = !flags(['--get', '--get-all', '--get-regexp', '--list', '-l', '--show-origin']);
      if (sub === 'worktree' || sub === 'remote') blocked = subArgs.length > 0 && !['list', '-v', 'show', 'get-url'].includes(subArgs[0]);
      if (readOnly && ['checkout', 'restore', 'rm', 'mv', 'apply'].includes(sub) && !flags(['--stat', '--numstat', '--summary', '--check', '--dry-run'])) {
        gitReason = `\`git ${sub}\` changes files, and this role is read-only. The changes in the working tree belong to other roles.`;
      } else if (blocked) {
        gitReason = `\`git ${sub}\` changes the repository's history, branches or configuration. Roles never commit, switch branches, stash or rewrite history: the maestro commits after each gate. To undo your own change to a file, use \`git restore <path>\` or \`git checkout -- <path>\`.`;
      }
      continue;
    }

    if (cmd === 'cd') dirs[dirs.length - 1] = (operands.length === 1 && resolve(operands[0])) || cwd;
    else if (['rm', 'unlink', 'truncate', 'touch', 'shred', 'tee'].includes(cmd)) add(...operands.filter((w) => !/^\d+[kKmMgG]?$/.test(w)));
    else if (['mv', 'cp', 'install', 'ln', 'rsync'].includes(cmd) && operands.length > 1) {
      if (cmd === 'mv') add(...operands.slice(0, -1));
      addInto(operands.at(-1), operands.slice(0, -1));
    } else if (['chmod', 'chown', 'chgrp'].includes(cmd)) add(...operands.slice(1));
    else if (cmd === 'dd') add(...rest.filter((w) => w.startsWith('of=')).map((w) => w.slice(3)));
    else if (cmd === 'sed' && rest.some((w) => /^-[a-zA-Z]*i/.test(w) || w.startsWith('--in-place'))) {
      const hasScriptOption = rest.some((w) => w === '-e' || w === '-f' || w.startsWith('--expression') || w.startsWith('--file'));
      const values = new Set();
      rest.forEach((w, n) => {
        if ((w === '-e' || w === '-f') && rest[n + 1] !== undefined) values.add(n + 1);
        // BSD/macOS: `sed -i '' ...` or `sed -i .bak ...` (the suffix is the next word)
        if (w === '-i' && rest[n + 1] !== undefined && (rest[n + 1] === '' || /^\.[\w.-]*$/.test(rest[n + 1]))) values.add(n + 1);
      });
      const files = rest.filter((w, n) => !w.startsWith('-') && !values.has(n));
      add(...(hasScriptOption ? files : files.slice(1)));
    } else if (cmd === 'perl' && rest.some((w) => /^-[a-zA-Z]*i/.test(w))) {
      const values = new Set();
      rest.forEach((w, n) => {
        if (/^-[a-zA-Z]*e$/.test(w) && rest[n + 1]) values.add(n + 1);
      });
      add(...rest.filter((w, n) => !w.startsWith('-') && !values.has(n)));
    }
  }
  return { gitReason, targets, other };
}

// ------------------------------------------------------------------ audit

function runAudit(rest) {
  const mode = rest[0];
  const baseAt = rest.indexOf('--base');
  const base = baseAt >= 0 ? rest[baseAt + 1] : 'HEAD';
  if (!base) fail('--base needs a commit');
  const root = projectRoot();
  if (git(root, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]).status !== 0) fail(`unknown commit "${base}"`);

  let c;
  let changed;
  try {
    const found = readLanes(root, base);
    if (!found) fail('this project has no harness profile (.claude/harness/lanes.json). Run /harness:init first.');
    c = compileLanes(found.lanes, found.source);
    changed = changedSince(root, base);
  } catch (error) {
    fail(error.message);
  }
  if (!c.modes.includes(mode)) fail(`unknown mode "${mode}" (expected ${c.modes.join(' | ')})`);

  const violations = [];
  const commits = Number(git(root, ['rev-list', '--count', `${base}..HEAD`]).stdout.trim() || 0);
  if (commits > 0) violations.push(`${commits} commit(s) were made since ${base}. Roles never commit; the maestro does, after each gate.`);
  for (const rel of changed) {
    const why = verdict(c, mode, rel, { audit: true });
    if (why) violations.push(why);
  }
  for (const rel of changedScripts(root, base, changed)) {
    violations.push(`${rel}: "scripts" changed. Scripts are part of the harness (verify, test and lint are what the gates run); restore them and report the need instead.`);
  }

  if (!violations.length) {
    console.log(`audit ${mode}: ${changed.length} changed path(s) since ${base}, all inside the lane`);
    process.exit(0);
  }
  console.log(`audit ${mode}: ${violations.length} problem(s) since ${base}`);
  for (const why of violations) console.log(`- ${why}`);
  process.exit(2);
}

// ------------------------------------------------------------------ entry point

const args = process.argv.slice(2);
if (args[0] === 'audit') runAudit(args.slice(1));
else if (args[0] === 'hook') runHook();
else fail('usage: guard-paths.mjs hook | audit <mode> [--base <ref>]');
