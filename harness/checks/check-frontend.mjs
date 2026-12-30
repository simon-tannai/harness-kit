#!/usr/bin/env node
// Frontend check for React apps: Next.js on the web, Expo and React Native on phones. It covers:
//   - the rendering model of each web app (for example "static shell, data in the browser");
//   - the layer direction, which is also the atomic-design direction (shared UI never imports features);
//   - reuse of the shared primitives and design tokens, on the web and in native apps;
//   - mobile first;
//   - cache, HTML and storage rules.
// Rules, configuration and the baseline: FRONTEND.md next to this script.
//
//   harness-check frontend                      report new violations
//   harness-check frontend --inventory [app]    list the shared components to reuse, with their props
//   --all  --json  --only <rule,...>  --no-baseline  --update-baseline  --config <file>   as in the architecture check
//
// Exit 0: no new error. Exit 1: new errors. Exit 2: the check could not run (config, TypeScript).

import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { findProfile, projectRoot } from '../scripts/profile.mjs';

const argv = process.argv.slice(2);
const hasFlag = (name) => argv.includes(name);
const optionValue = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
function die(message) {
  console.error(`frontend-check: ${message}`);
  process.exit(2);
}

// macOS cuts piped output at 64 KB when the process exits before it is written.
const flushOutput = () => new Promise((done) => process.stdout.write('', done));

// ---------------------------------------------------------------- configuration

const DEFAULT_RULES = {
  'fe/server-data': 'error',
  'fe/page-shape': 'error',
  'fe/forbidden-files': 'error',
  'fe/layer-direction': 'error',
  'fe/cross-feature': 'warn',
  'fe/primitives': 'error',
  'fe/design-tokens': 'error',
  'fe/palette-classes': 'warn',
  'fe/mobile-first': 'error',
  'fe/fixed-width': 'warn',
  'fe/query-keys': 'error',
  'fe/mutation-retry': 'error',
  'fe/safe-html': 'error',
  'fe/secure-storage': 'error',
};

const DEFAULTS = {
  repoRoot: null, // relative to the config file; default: the project root
  baseline: 'frontend.baseline.json',
  typescript: null,
  typescriptFrom: [], // extra folders (relative to repoRoot) to look for TypeScript in
  apps: [],
  include: ['src/**/*.{ts,tsx}'],
  exclude: ['**/*.d.ts', '**/*.{test,spec}.{ts,tsx}', '**/*.mock.{ts,tsx}', '**/*.stories.{ts,tsx}', '**/{__tests__,__mocks__,test,tests}/**'],
  layers: [
    { layer: 'route', path: 'src/app/**' },
    { layer: 'app-shell', path: 'src/components/app-shell/**' },
    { layer: 'template', path: 'src/components/layout/**' },
    { layer: 'ui', path: 'src/components/ui/**' },
    { layer: 'feature', path: 'src/components/*/**' },
    { layer: 'hook', path: 'src/hooks/**' },
    { layer: 'service', path: 'src/services/**' },
    { layer: 'context', path: 'src/contexts/**' },
    { layer: 'lib', path: 'src/lib/**' },
  ],
  featureRoot: 'src/components',
  allowedImports: {
    route: ['route', 'feature', 'app-shell', 'template', 'ui', 'context', 'lib'],
    'app-shell': ['app-shell', 'template', 'ui', 'hook', 'context', 'lib'],
    template: ['template', 'ui', 'hook', 'context', 'lib'],
    ui: ['ui', 'hook', 'lib'],
    feature: ['feature', 'app-shell', 'template', 'ui', 'hook', 'context', 'lib'],
    hook: ['hook', 'service', 'context', 'lib'],
    service: ['service', 'lib'],
    context: ['context', 'hook', 'lib'],
    lib: ['lib', 'service'],
  },
  queryKeysFiles: ['src/lib/query-keys.ts'],
  safeHtmlFiles: ['src/components/ui/safe-html.tsx', 'src/components/ui/SafeHtml.tsx'],
  rawElements: { button: 'Button', input: 'Input', select: 'Select', textarea: 'Textarea', dialog: 'Dialog' },
  rawElementsAllowedIn: ['src/components/ui/**', 'src/app/global-error.tsx'],
  rawColorsAllowedIn: ['**/opengraph-image.tsx', '**/twitter-image.tsx', '**/icon.tsx', '**/apple-icon.tsx', 'src/app/global-error.tsx'],
  classFunctions: ['cn', 'clsx', 'classnames', 'twMerge', 'twJoin', 'cva', 'tv'],
  // Native apps ("platform": "native"): components of these modules that features must not use directly,
  // mapped to the shared primitive to use instead.
  rawComponents: {
    'react-native': {
      Pressable: 'Button', TouchableOpacity: 'Button', TouchableHighlight: 'Button', TouchableWithoutFeedback: 'Button', Button: 'Button',
      TextInput: 'Input', Text: 'Text', Switch: 'Switch', Modal: 'Modal',
    },
  },
  // Stores that must never hold a secret, and what counts as one (fe/secure-storage).
  insecureStores: ['localStorage', 'sessionStorage', 'AsyncStorage'],
  secretNames: '(token|jwt|secret|password|passcode|credential|otp|api[-_]?key|session)',
  phoneWidth: 320,
  rules: {},
  ignore: {},
};

// In a server-rendered app, pages and server components may load data through a service.
const SERVER_ALLOWED_IMPORTS = {
  ...DEFAULTS.allowedImports,
  route: [...DEFAULTS.allowedImports.route, 'service'],
  feature: [...DEFAULTS.allowedImports.feature, 'service'],
};

const profileDir = findProfile(projectRoot())?.dir ?? null;
if (!optionValue('--config') && !profileDir) die('this project has no harness profile (.claude/harness/). Run /harness:init, or pass --config <file>.');
const configPath = path.resolve(optionValue('--config') ?? path.join(profileDir, 'frontend.config.json'));
if (!existsSync(configPath)) die(`config not found: ${configPath}`);
let userConfig;
try {
  userConfig = JSON.parse(readFileSync(configPath, 'utf8'));
} catch (error) {
  die(`cannot parse ${configPath}: ${error.message}`);
}
const cfg = { ...DEFAULTS, ...userConfig };
const configDir = path.dirname(configPath);
const repoRoot = cfg.repoRoot ? path.resolve(configDir, cfg.repoRoot) : projectRoot();
const severityOf = (rule) => cfg.rules[rule] ?? DEFAULT_RULES[rule] ?? 'error';
if (!Array.isArray(cfg.apps) || cfg.apps.length === 0) die('config: "apps" must list at least one app');
for (const rule of Object.keys(cfg.rules)) {
  if (!(rule in DEFAULT_RULES)) die(`config: unknown rule "${rule}"`);
  if (!['error', 'warn', 'off'].includes(cfg.rules[rule])) die(`config: rule "${rule}" must be "error", "warn" or "off"`);
}
const ruleList = (flag) => {
  if (!hasFlag(flag)) return null;
  const rules = new Set((optionValue(flag) ?? '').split(',').map((r) => r.trim()).filter(Boolean));
  if (!rules.size) die(`${flag} needs rule names, separated by commas`);
  for (const rule of rules) if (!(rule in DEFAULT_RULES)) die(`${flag}: unknown rule "${rule}"`);
  if (hasFlag('--update-baseline')) die(`--update-baseline writes the whole baseline: run it without ${flag}`);
  return rules;
};
const onlyRules = ruleList('--only');

// ---------------------------------------------------------------- globs

function globToRegExp(glob) {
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
const compileGlobs = (list) => (list ?? []).map(globToRegExp);
const matchesAny = (regexps, rel) => regexps.some((re) => re.test(rel));
const toPosix = (p) => p.split(path.sep).join('/');
const repoRel = (abs) => toPosix(path.relative(repoRoot, abs));
const ignoreByRule = Object.fromEntries(Object.entries(cfg.ignore).map(([rule, globs]) => [rule, compileGlobs(globs)]));

// ---------------------------------------------------------------- TypeScript

function loadTypeScript(fromDirs) {
  const usable = (ts) => ts && typeof ts.createSourceFile === 'function' && typeof ts.resolveModuleName === 'function';
  const tried = [];
  for (const dir of fromDirs) {
    const requireFrom = createRequire(path.join(dir, 'noop.js'));
    const candidates = [];
    if (cfg.typescript) candidates.push([`"typescript": "${cfg.typescript}"`, () => requireFrom(cfg.typescript)]);
    candidates.push([`typescript from ${repoRel(dir) || '.'}`, () => requireFrom('typescript')]);
    candidates.push([`typescript of @nestjs/cli from ${repoRel(dir) || '.'}`, () => createRequire(requireFrom.resolve('@nestjs/cli/package.json'))('typescript')]);
    for (const [label, load] of candidates) {
      try {
        const ts = load();
        if (usable(ts)) return ts;
        tried.push(`${label}: no JavaScript compiler API (version ${ts?.version ?? 'unknown'})`);
      } catch (error) {
        tried.push(`${label}: ${error.code ?? error.message}`);
      }
    }
  }
  die(`no TypeScript with the JavaScript compiler API found.\n  ${tried.join('\n  ')}\n  Set "typescript" or "typescriptFrom" in the frontend config (see checks/README.md, "TypeScript").`);
}

const apps = cfg.apps.map((a, index) => {
  if (!a.name || !a.root) die(`config: apps[${index}] needs "name" and "root"`);
  const root = path.resolve(repoRoot, a.root);
  return {
    ...a,
    index,
    root,
    exists: existsSync(root),
    platform: a.platform ?? 'web',
    rendering: a.rendering ?? ((a.platform ?? 'web') === 'native' ? 'native' : 'static-shell'),
    rawComponents: a.rawComponents ?? cfg.rawComponents,
    tsconfig: path.resolve(root, a.tsconfig ?? 'tsconfig.json'),
    include: compileGlobs(a.include ?? cfg.include),
    exclude: compileGlobs(a.exclude ?? cfg.exclude),
    layers: (a.layers ?? cfg.layers).map((l) => ({ ...l, re: globToRegExp(l.path) })),
    allowedImports: a.allowedImports ?? (a.rendering === 'server' && !userConfig.allowedImports ? SERVER_ALLOWED_IMPORTS : cfg.allowedImports),
    featureRoot: a.featureRoot ?? cfg.featureRoot,
    serverDataAllowed: compileGlobs(a.serverDataAllowed),
    syncPages: compileGlobs(a.syncPages),
    forbiddenFiles: compileGlobs(a.forbiddenFiles),
    queryKeysFiles: compileGlobs(a.queryKeysFiles ?? cfg.queryKeysFiles),
    safeHtmlFiles: compileGlobs(a.safeHtmlFiles ?? cfg.safeHtmlFiles),
    rawElementsAllowedIn: compileGlobs(a.rawElementsAllowedIn ?? cfg.rawElementsAllowedIn),
    rawColorsAllowedIn: compileGlobs(a.rawColorsAllowedIn ?? cfg.rawColorsAllowedIn),
  };
});
const presentApps = apps.filter((a) => a.exists);
if (!presentApps.length) die('none of the configured apps exists under repoRoot');

const ts = loadTypeScript([...presentApps.map((a) => a.root), repoRoot, ...cfg.typescriptFrom.map((d) => path.join(repoRoot, d))]);
const { SyntaxKind } = ts;

for (const app of presentApps) {
  if (!existsSync(app.tsconfig)) die(`tsconfig not found: ${app.tsconfig}`);
  const read = ts.readConfigFile(app.tsconfig, ts.sys.readFile);
  if (read.error) die(`cannot read ${app.tsconfig}: ${ts.flattenDiagnosticMessageText(read.error.messageText, ' ')}`);
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(app.tsconfig));
  app.options = { ...parsed.options, jsx: parsed.options.jsx ?? ts.JsxEmit.Preserve };
  app.resolutionCache = ts.createModuleResolutionCache(app.root, (s) => s, app.options);
}

// ---------------------------------------------------------------- model

const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', 'build', 'out', 'coverage', '.git', '.turbo']);
function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) out.push(path.join(dir, entry.name));
  }
  return out;
}

function layerOf(app, prel) {
  for (const l of app.layers) {
    if (!l.re.test(prel)) continue;
    let feature = null;
    if (l.layer === 'feature') {
      const rest = prel.slice(app.featureRoot.length + 1);
      feature = rest.split('/')[0];
    }
    return { layer: l.layer, feature };
  }
  return null;
}

const lastName = (node) => {
  if (!node) return null;
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isQualifiedName(node)) return node.right.text;
  return null;
};
const hasModifier = (node, kind) => (ts.canHaveModifiers?.(node) ? (ts.getModifiers(node) ?? []) : (node.modifiers ?? [])).some((m) => m.kind === kind);

function resolveImport(app, spec, containingFile) {
  const result = ts.resolveModuleName(spec, containingFile, app.options, ts.sys, app.resolutionCache);
  const resolved = result.resolvedModule;
  if (!resolved) return null;
  const file = path.resolve(resolved.resolvedFileName);
  if (resolved.isExternalLibraryImport || file.split(path.sep).includes('node_modules')) return null;
  return file;
}

const files = [];
for (const app of presentApps) {
  const before = files.length;
  for (const abs of walk(app.root, [])) {
    const prel = toPosix(path.relative(app.root, abs));
    if (!matchesAny(app.include, prel) || matchesAny(app.exclude, prel)) continue;
    const text = readFileSync(abs, 'utf8');
    const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true, abs.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    files.push({ app, abs, prel, rel: repoRel(abs), sf, where: layerOf(app, prel) });
  }
  if (files.length === before) die(`no file of the app "${app.name}" matches its "include" (${(cfg.apps[app.index].include ?? cfg.include).join(', ')}): check the paths in frontend.config.json`);
}
const fileByAbs = new Map(files.map((f) => [f.abs, f]));

// ---------------------------------------------------------------- inventory mode

if (hasFlag('--inventory')) {
  const only = optionValue('--inventory');
  const wanted = only && !only.startsWith('--') ? presentApps.filter((a) => a.name === only) : presentApps;
  if (!wanted.length) die(`unknown app "${only}" (configured: ${presentApps.map((a) => a.name).join(', ')})`);
  const out = [];
  for (const app of wanted) {
    const levels = { ui: [], template: [], 'app-shell': [] };
    const features = new Map();
    for (const f of files.filter((x) => x.app === app && x.where)) {
      if (f.where.layer === 'feature') {
        features.set(f.where.feature, (features.get(f.where.feature) ?? 0) + componentsOf(f).length);
        continue;
      }
      if (!levels[f.where.layer]) continue;
      for (const c of componentsOf(f)) levels[f.where.layer].push({ ...c, file: f.prel });
    }
    out.push({ app: app.name, levels, features: Object.fromEntries([...features].sort()) });
  }
  if (hasFlag('--json')) console.log(JSON.stringify(out, null, 2));
  else {
    const titles = { ui: 'Shared UI: atoms, molecules, shared organisms', template: 'Templates and page chrome', 'app-shell': 'App shell and gates' };
    for (const a of out) {
      console.log(`# ${a.app}`);
      for (const [level, list] of Object.entries(a.levels)) {
        if (!list.length) continue;
        console.log(`\n## ${titles[level]} (${list.length})`);
        for (const c of list.sort((x, y) => x.file.localeCompare(y.file) || x.name.localeCompare(y.name))) {
          console.log(`- ${c.name}  ${c.file}${c.props.length ? `  props: ${c.props.join(', ')}` : ''}`);
        }
      }
      const feats = Object.entries(a.features);
      if (feats.length) console.log(`\n## Feature folders (components per folder)\n${feats.map(([n, count]) => `- ${n}: ${count}`).join('\n')}`);
      console.log('');
    }
  }
  await flushOutput();
  process.exit(0);
}

// Exported PascalCase components of a file, with the props they destructure.
function componentsOf(f) {
  const found = new Map();
  const exported = new Set();
  const consider = (name, fnNode) => {
    if (!name || !/^[A-Z]/.test(name)) return;
    const param = fnNode?.parameters?.[0];
    const props = [];
    if (param && ts.isObjectBindingPattern(param.name)) {
      for (const el of param.name.elements) {
        if (el.dotDotDotToken) continue;
        const key = el.propertyName ? lastName(el.propertyName) : lastName(el.name);
        if (key) props.push(key);
      }
    } else if (param?.type) props.push(param.type.getText(f.sf).replace(/\s+/g, ' ').slice(0, 80));
    found.set(name, { name, props });
  };
  const unwrapFn = (init) => {
    let n = init;
    while (n && ts.isCallExpression(n)) n = n.arguments.find((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a) || ts.isCallExpression(a));
    return n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) ? n : null;
  };
  for (const st of f.sf.statements) {
    const isExported = hasModifier(st, SyntaxKind.ExportKeyword);
    if (ts.isFunctionDeclaration(st) && st.name) {
      consider(st.name.text, st);
      if (isExported) exported.add(st.name.text);
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        const fn = unwrapFn(d.initializer);
        if (fn) consider(d.name.text, fn);
        if (isExported) exported.add(d.name.text);
      }
    } else if (ts.isExportDeclaration(st) && !st.moduleSpecifier && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) exported.add((el.propertyName ?? el.name).text);
    } else if (ts.isExportAssignment(st) && ts.isIdentifier(st.expression)) exported.add(st.expression.text);
  }
  return [...found.values()].filter((c) => exported.has(c.name));
}

// ---------------------------------------------------------------- rules

const violations = [];
function report(rule, f, node, subject, message) {
  const severity = severityOf(rule);
  if (severity === 'off') return;
  if (ignoreByRule[rule] && matchesAny(ignoreByRule[rule], f.rel)) return;
  let line = 1;
  let column = 1;
  if (node) {
    const pos = f.sf.getLineAndCharacterOfPosition(node.getStart(f.sf));
    line = pos.line + 1;
    column = pos.character + 1;
  }
  violations.push({ rule, severity, file: f.rel, line, column, subject, message });
}

const COLOR_VALUE = /^\s*(#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\()/i;
const ARBITRARY_COLOR = /\[(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(|color:)/i;
const PALETTE = /^-?(?:bg|text|border(?:-[trblxyse])?|ring|ring-offset|fill|stroke|from|via|to|outline|decoration|divide|placeholder|accent|caret|shadow|inset-shadow|drop-shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950)(?:\/\d+)?$/;
const MAX_BREAKPOINT = /^max-(?:sm|md|lg|xl|2xl|\[[^\]]+\])$/;
const MIN_BREAKPOINT = /^(?:sm|md|lg|xl|2xl|min-\[[^\]]+\]|@[\w-]+)$/;
const FIXED_WIDTH = /^(?:w|min-w|basis)-\[(\d+(?:\.\d+)?)(px|rem)\]$/;

// Splits "md:hover:bg-[color:red]" into variants ["md", "hover"] and utility "bg-[color:red]".
function splitClass(token) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of token) {
    if (ch === '[' || ch === '(') depth++;
    if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ':' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  const utility = parts.pop().replace(/^!/, '').replace(/!$/, '');
  return { variants: parts, utility };
}

function checkClassString(f, node, text) {
  for (const token of text.split(/\s+/).filter(Boolean)) {
    const { variants, utility } = splitClass(token);
    const maxVariant = variants.find((v) => MAX_BREAKPOINT.test(v));
    if (maxVariant) {
      report('fe/mobile-first', f, node, token,
        `"${token}" undoes a desktop style below a breakpoint (${maxVariant}:). Mobile first: write the phone style without a prefix, and add sm:, md: or lg: for larger screens.`);
    }
    if (!matchesAny(f.app.rawColorsAllowedIn, f.prel) && ARBITRARY_COLOR.test(utility)) {
      report('fe/design-tokens', f, node, token,
        `"${token}" hard-codes a color. Use a semantic token from the app's theme (DESIGN.md), such as bg-muted or text-muted-foreground.`);
    }
    if (!matchesAny(f.app.rawColorsAllowedIn, f.prel) && PALETTE.test(utility)) {
      report('fe/palette-classes', f, node, token,
        `"${token}" uses the default Tailwind palette. Use the app's semantic tokens (DESIGN.md) so themes and dark mode stay consistent.`);
    }
    const fixed = FIXED_WIDTH.exec(utility);
    if (fixed && !variants.some((v) => MIN_BREAKPOINT.test(v))) {
      const px = Number(fixed[1]) * (fixed[2] === 'rem' ? 16 : 1);
      if (px > cfg.phoneWidth) {
        report('fe/fixed-width', f, node, token,
          `"${token}" is wider than a ${cfg.phoneWidth}px phone at every size. Use w-full with a max-w-..., or set the width from a breakpoint (md:${utility}).`);
      }
    }
  }
}

function stringsIn(node, out = []) {
  if (ts.isStringLiteralLike(node)) out.push(node);
  else if (ts.isTemplateExpression(node)) {
    out.push(node.head);
    for (const span of node.templateSpans) {
      stringsIn(span.expression, out);
      out.push(span.literal);
    }
    return out;
  }
  if (ts.isPropertyAssignment(node) && (ts.isStringLiteral(node.name) || ts.isNoSubstitutionTemplateLiteral(node.name))) out.push(node.name);
  ts.forEachChild(node, (child) => stringsIn(child, out));
  return out;
}

const isStaticShell = (app) => app.rendering === 'static-shell';

for (const f of files) {
  const { app } = f;
  const where = f.where;
  const fileName = path.basename(f.prel);
  const serverAllowed = matchesAny(app.serverDataAllowed, f.prel);

  // fe/forbidden-files
  if (matchesAny(app.forbiddenFiles, f.prel)) {
    report('fe/forbidden-files', f, null, f.prel,
      `${f.prel} is not allowed in ${app.name} (see its guide file): it breaks the persistent app shell that keeps the previous page on screen during navigation.`);
  }

  // fe/server-data and fe/page-shape (static-shell apps)
  if (isStaticShell(app)) {
    const fileDirectives = f.sf.statements.filter((s) => ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression)).map((s) => s.expression.text);
    if (where?.layer === 'route' && !serverAllowed) {
      if (/^route\.(ts|tsx)$/.test(fileName)) {
        report('fe/server-data', f, null, 'route-handler',
          `${f.prel} is a route handler: it puts data access on the Next server. In ${app.name} data loads in the browser from the API. If this is infrastructure (a health check), add it to serverDataAllowed.`);
      }
      if (/^page\.tsx$/.test(fileName) && app.pages === 'use-client' && !fileDirectives.includes('use client')) {
        report('fe/page-shape', f, null, 'use client',
          `${app.name} pages are client components: start ${f.prel} with "use client".`);
      }
      if (/^page\.tsx$/.test(fileName) && matchesAny(app.syncPages, f.prel)) {
        // `export default function`, `export default async () =>`, or `export default Name` with Name declared in the file.
        const exported = f.sf.statements.find((s) => ts.isExportAssignment(s))?.expression;
        const named = exported && ts.isIdentifier(exported) ? exported.text : null;
        const def = f.sf.statements.find((s) => ts.isFunctionDeclaration(s) && (hasModifier(s, SyntaxKind.DefaultKeyword) || (named && s.name?.text === named)))
          ?? (named ? f.sf.statements.filter(ts.isVariableStatement).flatMap((s) => [...s.declarationList.declarations]).find((d) => d.name.getText(f.sf) === named)?.initializer : exported);
        if (def && hasModifier(def, SyntaxKind.AsyncKeyword)) {
          report('fe/page-shape', f, def, 'async page',
            `${f.prel} must be a synchronous wrapper that returns one client component (for example return <AccountPage />). Read params in the client component.`);
        }
      }
    }
  }

  // Native apps: local names of the raw components this file imports (import { Pressable as P } from 'react-native').
  const rawNative = new Map();
  if (app.platform === 'native') {
    for (const st of f.sf.statements) {
      if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
      const map = app.rawComponents[st.moduleSpecifier.text];
      const named = st.importClause?.namedBindings;
      if (!map || !named || !ts.isNamedImports(named)) continue;
      for (const el of named.elements) {
        const imported = (el.propertyName ?? el.name).text;
        if (map[imported]) rawNative.set(el.name.text, { imported, primitive: map[imported], from: st.moduleSpecifier.text });
      }
    }
  }
  const secretName = new RegExp(cfg.secretNames, 'i');
  const NAMED_COLORS = /^(?:white|black|red|green|blue|gray|grey|yellow|orange|purple|pink|brown|cyan|magenta|silver|gold|navy|teal)$/i;

  const visit = (node) => {
    // Secrets never go in a store scripts or other apps can read.
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'setItem' &&
      cfg.insecureStores.includes(lastName(node.expression.expression)) && node.arguments.some((a) => secretName.test(a.getText(f.sf)))) {
      const store = lastName(node.expression.expression);
      report('fe/secure-storage', f, node, `${store}.setItem`,
        app.platform === 'native'
          ? `${store} is not encrypted: a token, code or password belongs in the device's secure store (expo-secure-store or the keychain).`
          : `${store} is readable by any script on the page: a token, code or password never goes there. The session lives in an HttpOnly cookie set by the API.`);
    }
    // Native apps: colors come from the theme, wherever the style object is written.
    if (app.platform === 'native' && ts.isPropertyAssignment(node) && /color$/i.test(lastName(node.name) ?? '') && ts.isStringLiteralLike(node.initializer) &&
      (COLOR_VALUE.test(node.initializer.text) || NAMED_COLORS.test(node.initializer.text)) && !matchesAny(app.rawColorsAllowedIn, f.prel)) {
      report('fe/design-tokens', f, node, `style ${lastName(node.name)}`,
        `${lastName(node.name)}: "${node.initializer.text}" hard-codes a color. Take it from the app's theme tokens, so themes and dark mode stay consistent.`);
    }

    // Imports: layer direction, cross-feature, server data
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      if (isStaticShell(app) && where?.layer === 'route' && !serverAllowed && spec === 'next/headers') {
        report('fe/server-data', f, node, spec,
          `${f.prel} imports next/headers. Pages and layouts never read cookies() or headers(): the server only sends the shell, and the session is a browser query.`);
      }
      const target = resolveImport(app, spec, f.abs);
      const targetFile = target ? fileByAbs.get(target) : null;
      const to = targetFile?.app === app ? targetFile.where : null;
      if (where && to) {
        const allowed = app.allowedImports[where.layer] ?? [];
        if (!allowed.includes(to.layer)) {
          const hint = to.layer === 'service' || to.layer === 'hook'
            ? where.layer === 'route'
              ? 'Routes render one component and never load data; the component uses a hook.'
              : 'Components get data through a hook (src/hooks) that calls a service.'
            : to.layer === 'feature' || to.layer === 'route'
              ? 'Shared levels never depend on features: pass data and callbacks as props, or move the shared piece down to src/components/ui.'
              : `The ${where.layer} layer may import ${allowed.join(', ')}.`;
          report('fe/layer-direction', f, node, spec, `${where.layer} imports ${to.layer} ('${spec}'). ${hint}`);
        } else if (where.layer === 'feature' && to.layer === 'feature' && where.feature !== to.feature) {
          report('fe/cross-feature', f, node, spec,
            `The ${where.feature} feature imports from the ${to.feature} feature ('${spec}'). A piece two features share belongs to a shared level: move it to src/components/ui (or layout for page chrome) and import it from there.`);
        }
      }
    }

    // Server actions ("use server", at the top of a file or of a function)
    if (isStaticShell(app) && ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression) && node.expression.text === 'use server') {
      report('fe/server-data', f, node, 'use server',
        `"use server" makes a server action, which runs on the Next server. In ${app.name} the browser calls the API directly through a service and a hook.`);
    }

    // fetch() on the server
    if (isStaticShell(app) && where?.layer === 'route' && !serverAllowed && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'fetch') {
      report('fe/server-data', f, node, 'fetch',
        `${f.prel} calls fetch on the server. In ${app.name} the server renders only the shell; data loads in the browser through a hook and a service.`);
    }

    // JSX
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(f.sf);
      const native = rawNative.get(tag);
      if (native && !matchesAny(app.rawElementsAllowedIn, f.prel)) {
        report('fe/primitives', f, node, `<${native.imported}>`,
          `<${tag}> comes straight from ${native.from}. Reuse the shared primitive ${native.primitive} from the app's ui components, so styles, touch size, accessibility and variants stay consistent. If it lacks a variant you need, add the variant to the primitive.`);
      }
      const primitive = app.platform === 'native' ? null : cfg.rawElements[tag];
      if (primitive && !matchesAny(app.rawElementsAllowedIn, f.prel)) {
        report('fe/primitives', f, node, `<${tag}>`,
          `<${tag}> is built by hand. Reuse the shared primitive ${primitive} from src/components/ui, so styles, focus, touch size and variants stay consistent. If it lacks a variant you need, add the variant to the primitive.`);
      }
      for (const attr of node.attributes.properties) {
        if (!ts.isJsxAttribute(attr)) continue;
        const name = attr.name.getText(f.sf);
        const init = attr.initializer;
        if (name === 'dangerouslySetInnerHTML' && !matchesAny(app.safeHtmlFiles, f.prel)) {
          report('fe/safe-html', f, attr, 'dangerouslySetInnerHTML', 'HTML from the API renders only through the app\'s sanitizing component (safeHtmlFiles in the config). Use it instead of dangerouslySetInnerHTML.');
        }
        if (!init) continue;
        if (name === 'className') {
          for (const s of stringsIn(init)) checkClassString(f, s, s.text);
        } else if (!matchesAny(app.rawColorsAllowedIn, f.prel)) {
          if (['fill', 'stroke', 'color', 'stopColor', 'floodColor', 'lightingColor'].includes(name) && ts.isStringLiteral(init) && COLOR_VALUE.test(init.text)) {
            report('fe/design-tokens', f, attr, `${name}="${init.text}"`, `${name}="${init.text}" hard-codes a color. Use currentColor or a theme variable such as var(--chart-1).`);
          }
          if (app.platform !== 'native' && name === 'style' && ts.isJsxExpression(init) && init.expression && ts.isObjectLiteralExpression(init.expression)) {
            for (const p of init.expression.properties) {
              if (ts.isPropertyAssignment(p) && ts.isStringLiteralLike(p.initializer) && COLOR_VALUE.test(p.initializer.text)) {
                report('fe/design-tokens', f, p, `style ${p.name.getText(f.sf)}`, `style ${p.name.getText(f.sf)}: "${p.initializer.text}" hard-codes a color. Use a theme variable (var(--...)) or a class with a semantic token.`);
              }
            }
          }
        }
      }
    }

    // Class strings passed to cn(), clsx(), cva() ...
    if (ts.isCallExpression(node) && cfg.classFunctions.includes(lastName(node.expression))) {
      for (const arg of node.arguments) for (const s of stringsIn(arg)) checkClassString(f, s, s.text);
    }

    // Query keys only from the query-keys file
    if (!matchesAny(app.queryKeysFiles, f.prel)) {
      if (ts.isPropertyAssignment(node) && ['queryKey', 'mutationKey'].includes(lastName(node.name)) && ts.isArrayLiteralExpression(node.initializer)) {
        report('fe/query-keys', f, node, lastName(node.name),
          `${lastName(node.name)} is written inline. Keys come only from src/lib/query-keys.ts, so every write can invalidate exactly what it changed.`);
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        ['setQueryData', 'getQueryData', 'setQueriesData', 'getQueriesData'].includes(node.expression.name.text) &&
        node.arguments[0] && ts.isArrayLiteralExpression(node.arguments[0])) {
        report('fe/query-keys', f, node, node.expression.name.text, `${node.expression.name.text} gets an inline key. Use a key from src/lib/query-keys.ts.`);
      }
    }

    // Mutations never retry
    if (ts.isPropertyAssignment(node) && lastName(node.name) === 'retry') {
      const value = node.initializer;
      const harmless = value.kind === SyntaxKind.FalseKeyword || (ts.isNumericLiteral(value) && Number(value.text) === 0);
      if (!harmless) {
        let p = node.parent;
        let inMutation = false;
        while (p && !ts.isSourceFile(p)) {
          if (ts.isCallExpression(p) && ['useMutation', 'mutationOptions'].includes(lastName(p.expression))) inMutation = true;
          if (ts.isPropertyAssignment(p) && lastName(p.name) === 'mutations') inMutation = true;
          if (inMutation) break;
          p = p.parent;
        }
        if (inMutation) {
          report('fe/mutation-retry', f, node, 'retry',
            'A mutation never retries: a retried write can happen twice. Remove retry (or set it to false) and let the user act again.');
        }
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(f.sf);
}

// ---------------------------------------------------------------- baseline and output

const fingerprint = (v) => `${v.rule}|${v.file}|${v.subject}`;
const baselinePath = path.resolve(configDir, cfg.baseline);
violations.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column || a.rule.localeCompare(b.rule));

if (hasFlag('--update-baseline')) {
  const counts = {};
  for (const v of violations) counts[fingerprint(v)] = (counts[fingerprint(v)] ?? 0) + 1;
  const sorted = Object.fromEntries(Object.keys(counts).sort().map((k) => [k, counts[k]]));
  writeFileSync(baselinePath, `${JSON.stringify({
    _readme: 'Frontend violations accepted when the check was introduced. Only humans regenerate it (--update-baseline); agents never edit it. Key: rule|file|subject, value: occurrences.',
    violations: sorted,
  }, null, 2)}\n`);
  console.log(`frontend-check: baseline written with ${violations.length} violation(s) in ${Object.keys(sorted).length} entries: ${repoRel(baselinePath)}`);
  process.exit(0);
}

let baseline = {};
if (!hasFlag('--no-baseline') && existsSync(baselinePath)) {
  try {
    baseline = JSON.parse(readFileSync(baselinePath, 'utf8')).violations ?? {};
  } catch (error) {
    die(`cannot parse the baseline ${baselinePath}: ${error.message}`);
  }
}
const inScope = (rule) => !onlyRules || onlyRules.has(rule);
const reported = violations.filter((v) => inScope(v.rule));
const budget = Object.fromEntries(Object.entries(baseline).filter(([key]) => inScope(key.split('|')[0])));
for (const v of reported) {
  const key = fingerprint(v);
  v.baselined = (budget[key] ?? 0) > 0;
  if (v.baselined) budget[key] -= 1;
}
const fresh = reported.filter((v) => !v.baselined);
const newErrors = fresh.filter((v) => v.severity === 'error');
const newWarnings = fresh.filter((v) => v.severity === 'warn');
const stale = Object.values(budget).reduce((sum, n) => sum + n, 0);
const missing = apps.filter((a) => !a.exists).map((a) => a.name);

if (hasFlag('--json')) {
  console.log(JSON.stringify({
    files: files.length,
    typescript: ts.version,
    appsMissing: missing,
    newErrors: newErrors.length,
    newWarnings: newWarnings.length,
    baselined: reported.length - fresh.length,
    staleBaselineEntries: stale,
    violations: hasFlag('--all') ? reported : fresh,
  }, null, 2));
} else {
  const shown = hasFlag('--all') ? reported : fresh;
  for (const v of shown) {
    console.log(`${v.file}:${v.line}:${v.column}  ${v.severity === 'error' ? 'error' : 'warn '}  ${v.rule}${v.baselined ? ' (baseline)' : ''}\n    ${v.message}`);
  }
  const parts = [`${files.length} files (TypeScript ${ts.version})`, `${newErrors.length} new error(s)`, `${newWarnings.length} new warning(s)`];
  if (onlyRules) parts.push(`only ${[...onlyRules].join(', ')}`);
  if (reported.length - fresh.length) parts.push(`${reported.length - fresh.length} known in the baseline`);
  if (stale) parts.push(`${stale} baseline entr${stale === 1 ? 'y' : 'ies'} now fixed (a human can shrink the baseline with --update-baseline)`);
  if (missing.length) parts.push(`apps not found: ${missing.join(', ')}`);
  console.log(`${shown.length ? '\n' : ''}frontend-check: ${parts.join(', ')}`);
  if (newErrors.length) console.log('Fix the code to follow the rule; never edit the config or the baseline.');
}
await flushOutput();
process.exit(newErrors.length ? 1 : 0);
