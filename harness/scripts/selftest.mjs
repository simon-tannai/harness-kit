#!/usr/bin/env node
// Self-test of the path guard and the gate: builds a small repository with the starter-nestjs-next lanes in
// a temp folder, sends hook input to guard-paths.mjs and verify-gate.mjs, and checks the exit codes.
// Run it after changing a script in this folder:
//
//   node harness/scripts/selftest.mjs [--keep]

import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.resolve(HERE, '..');
const temp = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'scripts-selftest-')));
const repo = path.join(temp, 'shop');
const home = path.join(temp, 'home');
const env = { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: path.join(temp, 'gitconfig') };
delete env.CLAUDE_PROJECT_DIR;
delete env.HARNESS_PROFILE;

const write = (rel, text = '') => {
  mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  writeFileSync(path.join(repo, rel), text);
};
const git = (...args) => {
  const r = spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
};
const commit = () => {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', 'test');
};

let passes = 0;
let failures = 0;
function check(name, ok, detail) {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n     ${detail}`}`);
}
const node = (script, args, options = {}) => spawnSync(process.execPath, [path.join(HERE, script), ...args], { cwd: repo, env, encoding: 'utf8', ...options });

// ------------------------------------------------------------------ fixture

mkdirSync(home);
write('.gitignore', '.context/\n');
cpSync(path.join(PLUGIN, 'profiles/starter-nestjs-next/lanes.json'), path.join(repo, '.claude/harness/lanes.json'), { recursive: true });
write('api/src/order.ts', 'export {};\n');
write('api/src/order.spec.ts', 'export {};\n');
write('web/src/page.tsx', 'export {};\n');
writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = Self-test\n\temail = selftest@example.test\n');
git('init', '-q', '-b', 'main');

// ------------------------------------------------------------------ the guard

const ENGINEER = 'harness:backend-engineer';
function guard(agent, tool, input, cwd = repo) {
  return node('guard-paths.mjs', ['hook'], { input: JSON.stringify({ agent_type: agent, tool_name: tool, tool_input: input, cwd }) });
}
function bash(expected, command, { agent = ENGINEER, cwd } = {}) {
  const r = guard(agent, 'Bash', { command }, cwd);
  check(`${expected === 2 ? 'blocks' : 'allows'} ${agent.replace('harness:', '')}: ${command.replaceAll(temp, '<temp>').replaceAll('\n', '\\n')}`, r.status === expected, `exit ${r.status} ${r.stderr}`);
}
function edit(expected, agent, file, cwd) {
  const r = guard(agent, 'Write', { file_path: path.join(repo, file) }, cwd);
  check(`${expected === 2 ? 'blocks' : 'allows'} ${agent}: write ${file}`, r.status === expected, `exit ${r.status} ${r.stderr}`);
}
commit();

edit(0, ENGINEER, 'api/src/order.ts');
edit(2, ENGINEER, 'api/src/order.spec.ts');
edit(2, ENGINEER, 'web/src/page.tsx');
edit(2, ENGINEER, '.claude/harness/lanes.json');
edit(0, 'harness:tester-engineer', 'api/src/order.spec.ts');
edit(2, 'harness:code-reviewer', 'api/src/order.ts');
edit(0, 'other-plugin:code-reviewer', 'api/src/order.ts');
edit(0, undefined, 'web/src/page.tsx');
edit(2, ENGINEER, 'web/src/page.tsx', path.join(repo, 'api')); // Claude Code started in a subfolder

bash(0, 'git status && git diff');
bash(2, 'git commit -m x');
bash(2, 'if true; then git push origin HEAD; fi');
bash(2, 'for f in b; do git commit -m $f; done');
bash(2, '{ git commit -m x; }');
bash(2, '! git commit -m x');
bash(2, 'git \\\n  commit -m x');
bash(2, 'if true; rm web/src/page.tsx; fi');
bash(2, 'harness-check architecture --update-baseline');

bash(0, 'cd api && touch src/new.ts');
bash(0, 'cd api && cp /tmp/x.ts .');
bash(0, '(cd web && ls) && echo x > api/src/new.ts');
bash(0, 'echo x > /dev/null 2>&1');
bash(2, 'cd web/src && echo x > api/route.ts');
bash(2, 'cp /tmp/x.ts web/src');
bash(2, 'mv web/src/page.tsx api/src/');
bash(0, 'cd api && cp -R /tmp/generated/. .');
bash(2, 'cp -R /tmp/generated/. web');

// A `cd` ends with its subshell, its pipe or its background list.
bash(2, '(cd api && ls); (cd web && touch src/x.ts)');
bash(2, '(cd /tmp && ls) && (rm web/src/page.tsx)');
bash(0, '(cd web && ls); (touch api/src/new.ts)');
bash(0, 'diff <(cd web && ls) <(ls api > api/src/list.ts)');
bash(2, 'cd /tmp & rm web/src/page.tsx');
bash(2, 'cd /tmp | rm web/src/page.tsx');
bash(0, 'cd web & touch api/src/new.ts');
bash(0, 'cd api && ls | head; touch src/new.ts');
bash(0, 'cd api && ls |& tee src/log.txt');
bash(2, 'cd api && ls |& tail -20; rm ../web/src/page.tsx');
bash(0, 'cd api && { ls & sleep 0.1; touch src/new.ts; }');
bash(0, 'cd api && ls <&- > src/log.txt 2>&1 &');

// A folder nobody can read doesn't stop the check. The same project under another name is still the project.
const locked = path.join(temp, 'locked');
mkdirSync(locked);
chmodSync(locked, 0);
bash(2, `cp api/src/order.ts ${locked}/in/x; rm web/src/page.tsx`);
chmodSync(locked, 0o700);
const link = path.join(temp, 'link');
symlinkSync(repo, link);
bash(2, `cd ${link} && rm web/src/page.tsx`);
bash(2, `rm ${link}/web/src/new.tsx`);
bash(0, `touch ${link}/api/src/new.ts`);
bash(0, `rm ${link}`);
mkdirSync(path.join(repo, 'api/node_modules'));
symlinkSync('../../web', path.join(repo, 'api/node_modules/web'));
bash(2, 'touch api/node_modules/web/src/new.tsx');
bash(0, 'rm api/node_modules/web');
rmSync(path.join(repo, 'api/node_modules'), { recursive: true });

const REVIEWER = { agent: 'harness:code-reviewer' };
bash(2, `rm -rf ${repo}`, REVIEWER);
bash(2, 'rm -rf .', REVIEWER);
bash(2, 'rm -rf ..', REVIEWER);
bash(2, 'cp -R /tmp/generated .', REVIEWER);
bash(2, 'cp -R /tmp/generated/. .', REVIEWER);
bash(2, 'rm api/src/order.ts', REVIEWER);
bash(2, 'git checkout -- .', REVIEWER);
bash(2, 'git restore api/src/order.ts', REVIEWER);
bash(0, 'git diff HEAD -- api', REVIEWER);
bash(0, 'git apply --stat /tmp/x.patch', REVIEWER);
bash(0, 'git restore package.json');

// A profile outside the repository, which no audit can see.
const external = path.join(home, '.claude/harness/shop');
mkdirSync(path.dirname(external), { recursive: true });
renameSync(path.join(repo, '.claude/harness'), external);
commit();
bash(2, "echo '{}' > ~/.claude/harness/shop/lanes.json");
bash(2, 'echo "{}" > "$HOME/.claude/harness/shop/lanes.json"');
bash(2, 'rm -rf ~/.claude/harness');
bash(0, 'echo x > ~/notes.txt');
edit(2, ENGINEER, 'web/src/page.tsx');
renameSync(external, path.join(repo, '.claude/harness'));

write('.claude/harness/lanes.json', '{ not json');
commit();
bash(2, 'ls');
bash(0, 'ls', { agent: 'Explore' });

// ------------------------------------------------------------------ the gate

cpSync(path.join(PLUGIN, 'profiles/starter-nestjs-next/lanes.json'), path.join(repo, '.claude/harness/lanes.json'));
// Lists the files it receives, and fails on one that isn't there, as a linter does.
write('lint.mjs', "import { existsSync } from 'node:fs';\nconst files = process.argv.slice(2);\nconsole.log('linted', files.join(' '));\nprocess.exit(files.every((f) => existsSync(f)) ? 0 : 1);\n");
function gate(name, steps, expected, { hook = false, says } = {}) {
  write('.claude/harness/gates.json', JSON.stringify({ base: [], lanes: { backend: steps } }));
  commit();
  rmSync(path.join(repo, 'api/src/order.ts'));
  write('api/src/invoice.ts', 'export {};\n');
  const r = hook ? node('verify-gate.mjs', ['hook'], { input: JSON.stringify({ agent_type: ENGINEER, cwd: repo }) }) : node('verify-gate.mjs', ['backend', '--full']);
  const output = r.stdout + r.stderr;
  check(`gate: ${name}`, r.status === expected && (!says || output.includes(says)), `exit ${r.status} ${output}`);
  git('checkout', '-q', '--', '.');
  rmSync(path.join(repo, 'api/src/invoice.ts'));
}
const lint = { name: 'lint', run: ['node', 'lint.mjs', '{files}'], files: ['api/**/*.ts'] };
const missingTool = { name: 'types', run: ['no-such-tool'] };
const failing = { name: 'tests', run: ['node', '-e', 'process.exit(1)'] };
gate('a deleted file is not passed to {files}', [lint], 0, { says: 'passed: lint' });
gate('a failing step', [failing], 2);
gate('a failing step holds the engineer', [failing], 2, { hook: true });
gate('a missing tool is not a pass', [missingTool], 1, { says: 'no-such-tool not found' });
gate('a missing tool does not hold the engineer', [missingTool], 1, { hook: true });
for (const text of ['[ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL] Command "tsc" not found', 'sh: jest: command not found', 'sh: 1: jest: not found', 'api test: sh: jest: command not found']) {
  gate(`a tool missing behind a package manager: ${text}`, [{ name: 'types', run: ['node', '-e', 'console.error(process.argv[1]); process.exit(1)', text] }], 1, { hook: true, says: 'COULD NOT RUN: types' });
}
gate("a test's own message is not a missing tool", [{ name: 'tests', run: ['node', '-e', 'console.error(process.argv[1]); process.exit(1)', 'Error: Command "deploy" not found'] }], 2, { hook: true });
gate('a missing folder is named', [{ ...lint, cwd: 'nowhere' }], 1, { says: "the folder nowhere doesn't exist" });
gate('a failure wins over a missing tool', [missingTool, failing], 2, { says: 'COULD NOT RUN: types' });
gate('a code check without its config could not run', [{ name: 'architecture', run: ['node', '{harness}/checks/check-architecture.mjs'] }], 1, { hook: true, says: 'config not found' });

if (process.argv.includes('--keep')) console.log(`fixture kept in ${temp}`);
else rmSync(temp, { recursive: true, force: true });
console.log(`\nselftest-scripts: ${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
