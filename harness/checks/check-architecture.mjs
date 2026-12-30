#!/usr/bin/env node
// Architecture check for NestJS backends: dependency injection through interfaces, and the
// hexagonal layout (domains in libs, controllers and use cases in apps, one repository per domain).
// Rules, configuration and the baseline: README.md next to this script.
//
//   harness-check architecture                    report new violations
//   harness-check architecture --all              also list the baselined ones
//   harness-check architecture --json             machine-readable report on stdout
//   harness-check architecture --update-baseline  accept every current violation (humans only)
//   --config <file>   another config file (default: architecture.config.json in the project's profile)
//   --no-baseline     ignore the baseline and report everything
//   --only <rule,...> report only these rules
//   --skip <rule,...> report every rule but these
//   --touched <file> ...  files this branch changed (the gate passes them, always last): the baseline
//                     stops covering their tests/core-unit-spec violations, so a touched core file needs its spec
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
  console.error(`architecture: ${message}`);
  process.exit(2);
}

// ---------------------------------------------------------------- configuration

const DEFAULT_RULES = {
  'di/interface-token-pair': 'error',
  'di/implements-interface': 'error',
  'di/provider-token': 'error',
  'di/provider-implements': 'error',
  'di/inject-by-token': 'error',
  'di/export-concrete': 'error',
  'di/export-token': 'warn',
  'hex/layer-placement': 'error',
  'hex/domain-module': 'error',
  'hex/controller-dependencies': 'error',
  'hex/use-case-dependencies': 'error',
  'hex/thin-use-case': 'warn',
  'hex/service-dependencies': 'error',
  'hex/repository-ownership': 'error',
  'hex/orm-in-repositories': 'error',
  'hex/unique-repository': 'error',
  'hex/unique-names': 'error',
  'hex/orm-imports': 'warn',
  'imports/layer-direction': 'error',
  'imports/cross-lib-relative': 'error',
  'imports/domain-internals': 'error',
  'hex/module-exports': 'error',
  'conv/base-class': 'error',
  'tests/controller-e2e-spec': 'error',
  'tests/core-unit-spec': 'error',
  'sql/raw-interpolation': 'warn',
};

const DEFAULTS = {
  repoRoot: null, // relative to the config file; default: the project root
  baseline: 'architecture.baseline.json',
  typescript: null,
  projects: [],
  kinds: { service: ['Service'], repository: ['Repository', 'Client'], useCase: ['UseCase'] },
  controllerDecorators: ['Controller', 'Resolver', 'WebSocketGateway'],
  allowedImports: {
    app: ['use-case', 'domain', 'entities', 'common'],
    'use-case': ['use-case', 'domain', 'entities', 'common'],
    domain: ['domain', 'entities', 'common'],
    entities: ['entities', 'common'],
    common: ['common'],
  },
  placement: {
    service: ['app', 'use-case', 'domain', 'common'],
    repository: ['domain', 'common'],
    useCase: ['use-case', 'app'],
    controller: ['app'],
  },
  // Where each kind lives in this project, appended to hex/layer-placement messages. Keys: service, repository, useCase, controller.
  placementHints: {},
  // Methods whose arguments are SQL or SOQL text, on top of the built-in list (sql/raw-interpolation).
  sqlMethods: [],
  moduleRequiredIn: ['domain', 'use-case'],
  countServicesFrom: ['domain'],
  appServicesByClass: true,
  allowConcrete: [],
  baseClasses: { service: [], repository: [] },
  baseClassUnits: ['domain'],
  exportOnlyServicesIn: ['domain', 'use-case'],
  maxOtherDomainServices: 1,
  sharedRepositoryKinds: ['common'],
  clientLibs: ['*-client'],
  ormPackages: ['typeorm', '@nestjs/typeorm', 'mongoose', '@nestjs/mongoose'],
  ormInjectDecorators: ['InjectRepository', 'InjectDataSource', 'InjectEntityManager', 'InjectConnection', 'InjectModel'],
  ormTypes: ['DataSource', 'EntityManager', 'Repository', 'TreeRepository', 'MongoRepository', 'QueryRunner', 'Connection', 'Model'],
  ormAllowedIn: [],
  ormImportsAllowedFiles: ['**/*.repository.ts', '**/*.entity.ts', '**/*.module.ts', '**/*.subscriber.ts', '**/migrations/**'],
  implementationFiles: ['**/*.service.ts', '**/*.repository.ts', '**/*.use-case.ts', '**/*.client.ts'],
  publicFiles: ['**/*.interface.ts', '**/*.interface.*.ts', '**/*.module.ts', '**/index.ts', '**/types/**', '**/*.type.ts', '**/*.types.ts', '**/*.enum.ts', '**/*.dto.ts'],
  ignoreInterfaces: [],
  // The core: code that must have a unit spec beside it. Everything else is proven by e2e specs.
  coreUnitSpecs: {
    classes: [{ kind: 'service', units: ['domain'] }, { kind: 'useCase', units: ['use-case', 'app'] }],
    files: [],
    exclude: ['**/index.ts', '**/*.module.ts', '**/*.interface.ts', '**/*.interface.*.ts', '**/types/**', '**/*.type.ts', '**/*.types.ts',
      '**/*.enum.ts', '**/*.constant.ts', '**/*.constants.ts', '**/*.decorator.ts', '**/*.decorators.ts', '**/*.dto.ts', '**/*.d.ts'],
  },
  rules: {},
  ignore: {},
};

const profileDir = findProfile(projectRoot())?.dir ?? null;
if (!optionValue('--config') && !profileDir) die('this project has no harness profile (.claude/harness/). Run /harness:init, or pass --config <file>.');
const configPath = path.resolve(optionValue('--config') ?? path.join(profileDir, 'architecture.config.json'));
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
if (!Array.isArray(cfg.projects) || cfg.projects.length === 0) die('config: "projects" must list at least one backend');
for (const rule of Object.keys(cfg.rules)) {
  if (!(rule in DEFAULT_RULES)) die(`config: unknown rule "${rule}"`);
  if (!['error', 'warn', 'off'].includes(cfg.rules[rule])) die(`config: rule "${rule}" must be "error", "warn" or "off"`);
}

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

const implementationFiles = compileGlobs(cfg.implementationFiles);
const publicFiles = compileGlobs(cfg.publicFiles);
const ormImportsAllowedFiles = compileGlobs(cfg.ormImportsAllowedFiles);
const clientLibs = compileGlobs(cfg.clientLibs);
const ignoreByRule = Object.fromEntries(Object.entries(cfg.ignore).map(([rule, globs]) => [rule, compileGlobs(globs)]));

// ---------------------------------------------------------------- TypeScript

function loadTypeScript(fromDir) {
  const usable = (ts) => ts && typeof ts.createSourceFile === 'function' && typeof ts.resolveModuleName === 'function';
  const requireFrom = createRequire(path.join(fromDir, 'noop.js'));
  const tried = [];
  const attempt = (label, load) => {
    try {
      const ts = load();
      if (usable(ts)) return ts;
      tried.push(`${label}: no JavaScript compiler API (version ${ts?.version ?? 'unknown'})`);
    } catch (error) {
      tried.push(`${label}: ${error.code ?? error.message}`);
    }
    return null;
  };
  if (cfg.typescript) {
    const ts = attempt(`"typescript": "${cfg.typescript}" in the config`, () => requireFrom(cfg.typescript));
    if (ts) return ts;
  }
  const own = attempt('typescript', () => requireFrom('typescript'));
  if (own) return own;
  const viaCli = attempt('typescript of @nestjs/cli', () =>
    createRequire(requireFrom.resolve('@nestjs/cli/package.json'))('typescript'),
  );
  if (viaCli) return viaCli;
  die(
    `no TypeScript with the JavaScript compiler API found from ${fromDir}.\n  ${tried.join('\n  ')}\n` +
      '  TypeScript 7 ships without it. Add one for this tool, for example\n' +
      '  `pnpm add -D typescript-js@npm:typescript@6`, and set "typescript": "typescript-js" in architecture.config.json.',
  );
}

// ---------------------------------------------------------------- project model

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.turbo', '.nx', '.next', 'tmp']);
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
    } else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(path.join(dir, entry.name));
  }
  return out;
}

const toPosix = (p) => p.split(path.sep).join('/');
const repoRel = (abs) => toPosix(path.relative(repoRoot, abs));

const ruleList = (flag) => {
  if (!hasFlag(flag)) return null;
  const rules = new Set((optionValue(flag) ?? '').split(',').map((r) => r.trim()).filter(Boolean));
  if (!rules.size) die(`${flag} needs rule names, separated by commas`);
  for (const rule of rules) if (!(rule in DEFAULT_RULES)) die(`${flag}: unknown rule "${rule}"`);
  if (hasFlag('--update-baseline')) die(`--update-baseline writes the whole baseline: run it without ${flag}`);
  return rules;
};
const onlyRules = ruleList('--only');
const skipRules = ruleList('--skip');
const touchedFiles = new Set();
if (argv.includes('--touched')) {
  for (const arg of argv.slice(argv.indexOf('--touched') + 1)) {
    if (arg.startsWith('--')) break;
    touchedFiles.add(repoRel(path.resolve(process.cwd(), arg)));
  }
}
// Rules whose baselined violations come back when the branch changes the file.
const TOUCH_SENSITIVE_RULES = new Set(['tests/core-unit-spec']);

const projects = cfg.projects.map((p, index) => {
  if (!p.root) die(`config: projects[${index}].root is missing`);
  const root = path.resolve(repoRoot, p.root);
  if (!existsSync(root)) die(`config: projects[${index}].root does not exist: ${root}`);
  const units = (p.units ?? []).map((u) => {
    if (!u.kind || !u.path || !u.path.includes('{name}')) die(`config: each unit needs "kind" and a "path" containing {name}`);
    const pattern = u.path.split('{name}').map((part) => part.replace(/[.+^$()|[\]\\*?{}]/g, '\\$&')).join('([^/]+)');
    return { kind: u.kind, path: u.path, re: new RegExp(`^${pattern}(?:/|$)`) };
  });
  return {
    index,
    root,
    rootRel: repoRel(root) || '.',
    tsconfig: path.resolve(root, p.tsconfig ?? 'tsconfig.json'),
    include: compileGlobs(p.include ?? ['**/*.ts']),
    exclude: compileGlobs(p.exclude ?? []),
    units,
  };
});

const ts = loadTypeScript(projects[0].root);
const { SyntaxKind } = ts;

for (const project of projects) {
  if (!existsSync(project.tsconfig)) die(`tsconfig not found: ${project.tsconfig}`);
  const read = ts.readConfigFile(project.tsconfig, ts.sys.readFile);
  if (read.error) die(`cannot read ${project.tsconfig}: ${ts.flattenDiagnosticMessageText(read.error.messageText, ' ')}`);
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(project.tsconfig));
  project.options = parsed.options;
  project.pathsBase = parsed.options.baseUrl ?? parsed.options.pathsBasePath ?? path.dirname(project.tsconfig);
  project.resolutionCache = ts.createModuleResolutionCache(project.root, (s) => s, parsed.options);
}

function projectOf(abs) {
  let best = null;
  for (const project of projects) {
    const rel = path.relative(project.root, abs);
    if (!rel.startsWith('..') && !path.isAbsolute(rel) && (!best || project.root.length > best.root.length)) best = project;
  }
  return best;
}

function unitOf(project, prel) {
  if (!project) return null;
  for (const unit of project.units) {
    const m = unit.re.exec(prel);
    if (m) {
      const rootPrel = unit.path.replace('{name}', m[1]);
      return {
        kind: unit.kind,
        name: m[1],
        key: `${project.index}:${unit.kind}:${m[1]}`,
        label: `${unit.kind} ${m[1]}`,
        rootAbs: path.join(project.root, rootPrel),
        rootRel: repoRel(path.join(project.root, rootPrel)),
      };
    }
  }
  return null;
}

const kindOfName = (name) => {
  for (const [kind, suffixes] of Object.entries(cfg.kinds)) {
    if (suffixes.some((s) => name.endsWith(s) && name.length > s.length)) return kind;
  }
  return null;
};
const isInterfaceName = (name) => /^I[A-Z]/.test(name ?? '');
const USE_CASE_FILE = /\.use-case\.ts$/;
const tokenKind = (name) => (isInterfaceName(name) ? kindOfName(name.slice(1)) : null);
const lastName = (node) => {
  if (!node) return null;
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isQualifiedName(node)) return node.right.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  return null;
};
const decoratorsOf = (node) => (ts.canHaveDecorators?.(node) ? (ts.getDecorators(node) ?? []) : (node.decorators ?? []));
const modifiersOf = (node) => (ts.canHaveModifiers?.(node) ? (ts.getModifiers(node) ?? []) : (node.modifiers ?? []));
const hasModifier = (node, kind) => modifiersOf(node).some((m) => m.kind === kind);
function decoratorInfo(decorator) {
  const expr = decorator.expression;
  if (ts.isCallExpression(expr)) return { name: lastName(expr.expression), args: expr.arguments };
  return { name: lastName(expr), args: [] };
}
function unwrap(node) {
  let n = node;
  while (n && (ts.isAsExpression(n) || ts.isParenthesizedExpression(n) || ts.isSatisfiesExpression?.(n))) n = n.expression;
  return n;
}
// `forwardRef(() => IFoo)` and `IFoo` both give "IFoo".
function tokenName(node) {
  const n = unwrap(node);
  if (!n) return null;
  if (ts.isIdentifier(n) || ts.isPropertyAccessExpression(n)) return lastName(n);
  if (ts.isCallExpression(n) && lastName(n.expression) === 'forwardRef') {
    const fn = n.arguments[0];
    if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
      const body = ts.isBlock(fn.body) ? fn.body.statements.find(ts.isReturnStatement)?.expression : fn.body;
      return tokenName(body);
    }
  }
  return null;
}

const infos = new Map(); // abs path -> parsed file info

function resolveImport(project, spec, containingFile) {
  if (!project) return { external: !spec.startsWith('.'), resolved: null };
  const result = ts.resolveModuleName(spec, containingFile, project.options, ts.sys, project.resolutionCache);
  const resolved = result.resolvedModule;
  if (!resolved) return { external: !spec.startsWith('.') && !spec.startsWith('/'), resolved: null };
  const file = path.resolve(resolved.resolvedFileName);
  const external = Boolean(resolved.isExternalLibraryImport) || file.split(path.sep).includes('node_modules');
  return { external, resolved: external ? null : file };
}

function getInfo(abs) {
  if (infos.has(abs)) return infos.get(abs);
  if (!abs.endsWith('.ts') || !existsSync(abs)) return null;
  const project = projectOf(abs);
  const prel = project ? toPosix(path.relative(project.root, abs)) : null;
  const sf = ts.createSourceFile(abs, readFileSync(abs, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const info = {
    abs,
    rel: repoRel(abs),
    prel,
    project,
    unit: unitOf(project, prel),
    sf,
    imports: [],
    importByLocal: new Map(),
    declares: new Map(),
    reexports: [],
    exportedLocals: new Set(),
    localArrays: new Map(),
    classes: [],
    interfaces: [],
    tokens: new Map(),
    modules: [],
  };
  infos.set(abs, info);
  const declare = (name, kind, node, exported) => {
    if (!name) return;
    if (!info.declares.has(name)) info.declares.set(name, []);
    info.declares.get(name).push({ kind, node, exported });
  };

  for (const st of sf.statements) {
    const exported = hasModifier(st, SyntaxKind.ExportKeyword);
    if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier)) {
      const spec = st.moduleSpecifier.text;
      const target = resolveImport(project, spec, abs);
      const clause = st.importClause;
      const names = [];
      if (clause?.name) names.push({ imported: 'default', local: clause.name.text });
      if (clause?.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) names.push({ imported: '*', local: clause.namedBindings.name.text });
        else for (const el of clause.namedBindings.elements) names.push({ imported: (el.propertyName ?? el.name).text, local: el.name.text });
      }
      const record = { spec, node: st, typeOnly: Boolean(clause?.isTypeOnly), names, ...target };
      info.imports.push(record);
      for (const n of names) info.importByLocal.set(n.local, { ...record, imported: n.imported });
    } else if (ts.isExportDeclaration(st)) {
      if (st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
        const spec = st.moduleSpecifier.text;
        const target = resolveImport(project, spec, abs);
        let names = null;
        if (st.exportClause && ts.isNamedExports(st.exportClause)) {
          names = new Map(st.exportClause.elements.map((el) => [el.name.text, (el.propertyName ?? el.name).text]));
        } else if (st.exportClause) continue; // export * as ns from '...'
        info.reexports.push({ spec, names, ...target });
        info.imports.push({ spec, node: st, typeOnly: Boolean(st.isTypeOnly), names: [], reexport: true, ...target });
      } else if (st.exportClause && ts.isNamedExports(st.exportClause)) {
        for (const el of st.exportClause.elements) info.exportedLocals.add((el.propertyName ?? el.name).text);
      }
    } else if (ts.isClassDeclaration(st)) {
      declare(st.name?.text, 'class', st, exported);
      if (st.name) info.classes.push(readClass(info, st));
    } else if (ts.isInterfaceDeclaration(st)) {
      declare(st.name.text, 'interface', st, exported);
      info.interfaces.push({ name: st.name.text, node: st, exported, generic: Boolean(st.typeParameters?.length) });
    } else if (ts.isTypeAliasDeclaration(st)) declare(st.name.text, 'type', st, exported);
    else if (ts.isEnumDeclaration(st)) declare(st.name.text, 'enum', st, exported);
    else if (ts.isFunctionDeclaration(st)) declare(st.name?.text, 'function', st, exported);
    else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue;
        const name = d.name.text;
        declare(name, 'const', d, exported);
        const init = unwrap(d.initializer);
        if (init && ts.isArrayLiteralExpression(init)) info.localArrays.set(name, init);
        if (init && ts.isCallExpression(init)) {
          const callee = init.expression;
          const arg = init.arguments[0];
          const description = arg && ts.isStringLiteralLike(arg) ? arg.text : null;
          if (ts.isIdentifier(callee) && callee.text === 'Symbol') info.tokens.set(name, { node: d, form: 'symbol', description, exported });
          else if (ts.isPropertyAccessExpression(callee) && lastName(callee.expression) === 'Symbol' && callee.name.text === 'for') {
            info.tokens.set(name, { node: d, form: 'symbol.for', description, exported });
          }
        } else if (init && ts.isStringLiteralLike(init) && isInterfaceName(name)) {
          info.tokens.set(name, { node: d, form: 'string', description: init.text, exported });
        }
      }
    }
  }
  for (const name of info.exportedLocals) {
    for (const d of info.declares.get(name) ?? []) d.exported = true;
    const token = info.tokens.get(name);
    if (token) token.exported = true;
  }
  for (const cls of info.classes) if (cls.decorators.has('Module')) info.modules.push(readModule(info, cls));
  return info;
}

function readClass(info, node) {
  const decorators = new Map(decoratorsOf(node).map((d) => { const i = decoratorInfo(d); return [i.name, i]; }));
  const heritage = { extends: null, implements: [], ownContracts: [] };
  for (const clause of node.heritageClauses ?? []) {
    for (const t of clause.types) {
      const name = lastName(t.expression);
      if (clause.token === SyntaxKind.ExtendsKeyword) heritage.extends = name;
      else if (name) {
        heritage.implements.push(name);
        // IBaseService<T, R> is a generic base contract, not the class's own port.
        if (!t.typeArguments?.length) heritage.ownContracts.push(name);
      }
    }
  }
  const deps = [];
  const readDependency = (member, nameNode, typeNode) => {
    const decos = decoratorsOf(member).map(decoratorInfo);
    const inject = decos.find((d) => d.name === 'Inject');
    const orm = decos.find((d) => cfg.ormInjectDecorators.includes(d.name));
    // Mongoose names its model with the class: @InjectModel(Cat.name)
    const model = orm?.args[0] && ts.isPropertyAccessExpression(orm.args[0]) && orm.args[0].name.text === 'name' ? orm.args[0].expression : orm?.args[0];
    const typeName = typeNode && ts.isTypeReferenceNode(typeNode) ? lastName(typeNode.typeName) : null;
    return {
      name: nameNode && ts.isIdentifier(nameNode) ? nameNode.text : '?',
      node: member,
      typeName,
      token: inject ? tokenName(inject.args[0]) : null,
      hasInject: Boolean(inject),
      orm: orm ? { decorator: orm.name, entity: model ? tokenName(model) : null } : null,
    };
  };
  for (const member of node.members) {
    if (ts.isConstructorDeclaration(member)) {
      for (const p of member.parameters) deps.push(readDependency(p, p.name, p.type));
    } else if (ts.isPropertyDeclaration(member) && decoratorsOf(member).some((d) => decoratorInfo(d).name === 'Inject')) {
      deps.push(readDependency(member, member.name, member.type));
    }
  }
  const name = node.name.text;
  const isController = [...decorators.keys()].some((d) => cfg.controllerDecorators.includes(d));
  // A use case is known by its file: its class and port may be named ...Service (ICreateOrderService).
  const kind = isController ? 'controller' : USE_CASE_FILE.test(info.abs) ? 'useCase' : kindOfName(name);
  return {
    name,
    node,
    info,
    kind,
    decorators,
    abstract: hasModifier(node, SyntaxKind.AbstractKeyword),
    generic: Boolean(node.typeParameters?.length),
    extends: heritage.extends,
    implements: heritage.implements,
    ownContracts: heritage.ownContracts,
    deps,
  };
}

function readArray(info, node, out = []) {
  const n = unwrap(node);
  if (!n) return out;
  if (ts.isIdentifier(n) && info.localArrays.has(n.text)) return readArray(info, info.localArrays.get(n.text), out);
  if (!ts.isArrayLiteralExpression(n)) return out;
  for (const el of n.elements) {
    if (ts.isSpreadElement(el)) readArray(info, el.expression, out);
    else out.push(unwrap(el));
  }
  return out;
}

function readProvider(el) {
  if (ts.isIdentifier(el)) return { node: el, bare: el.text };
  if (!ts.isObjectLiteralExpression(el)) return null;
  const provider = { node: el };
  for (const prop of el.properties) {
    if (!prop.name) continue;
    const key = lastName(prop.name) ?? (ts.isStringLiteral(prop.name) ? prop.name.text : null);
    if (!key) continue;
    if (ts.isShorthandPropertyAssignment(prop)) provider[key] = prop.name.text;
    else if (ts.isPropertyAssignment(prop)) {
      const value = unwrap(prop.initializer);
      provider[key] = ts.isStringLiteralLike(value) ? { string: value.text } : tokenName(value) ?? { other: true };
    }
  }
  return provider.provide ? provider : null;
}

function readModule(info, cls) {
  const providers = [];
  const exports = [];
  const collect = (objectLiteral) => {
    for (const prop of objectLiteral.properties) {
      const key = prop.name ? lastName(prop.name) : null;
      const value = ts.isPropertyAssignment(prop) ? prop.initializer : ts.isShorthandPropertyAssignment(prop) ? prop.name : null;
      if (!value) continue;
      if (key === 'providers') providers.push(...readArray(info, value).map(readProvider).filter(Boolean));
      if (key === 'exports') exports.push(...readArray(info, value));
    }
  };
  const meta = cls.decorators.get('Module')?.args[0];
  if (meta && ts.isObjectLiteralExpression(unwrap(meta))) collect(unwrap(meta));
  // Dynamic modules: `return { module: X, providers: [...], exports: [...] }` inside the class.
  const visit = (node) => {
    if (ts.isObjectLiteralExpression(node) && node.properties.some((p) => p.name && lastName(p.name) === 'module')) collect(node);
    ts.forEachChild(node, visit);
  };
  for (const member of cls.node.members) visit(member);
  return { cls, providers, exports };
}

// Follows imports and barrels (`export * from`, `export { X } from`) to the file that declares `name`.
function findDeclaration(abs, name, seen = new Set()) {
  const key = `${abs}#${name}`;
  if (seen.has(key)) return null;
  seen.add(key);
  const info = getInfo(abs);
  if (!info) return null;
  if (info.declares.has(name)) return { file: abs, name };
  const imported = info.importByLocal.get(name);
  if (imported && info.exportedLocals.has(name)) {
    if (imported.external) return { external: imported.spec, name: imported.imported };
    if (imported.resolved) return findDeclaration(imported.resolved, imported.imported, seen);
  }
  for (const re of info.reexports) {
    if (re.names) {
      const local = re.names.get(name);
      if (local === undefined) continue;
      if (re.external) return { external: re.spec, name: local };
      if (re.resolved) {
        const found = findDeclaration(re.resolved, local, seen);
        if (found) return found;
      }
    } else if (re.resolved) {
      const found = findDeclaration(re.resolved, name, seen);
      if (found) return found;
    }
  }
  return null;
}

// Where does an identifier used in this file come from?
function resolveName(info, localName) {
  if (!localName) return null;
  if (info.declares.has(localName)) return { file: info.abs, name: localName };
  const imported = info.importByLocal.get(localName);
  if (!imported) return null;
  if (imported.external) return { external: imported.spec, name: imported.imported };
  if (!imported.resolved) return null;
  return findDeclaration(imported.resolved, imported.imported) ?? { file: imported.resolved, name: imported.imported, unresolved: true };
}
const classAt = (decl) => (decl?.file ? getInfo(decl.file)?.classes.find((c) => c.name === decl.name) ?? null : null);
const unitAt = (decl) => (decl?.file ? getInfo(decl.file)?.unit ?? null : null);

function classImplements(cls, iface, depth = 0) {
  if (cls.implements.includes(iface)) return true;
  if (!cls.extends || depth > 4) return false;
  const base = classAt(resolveName(cls.info, cls.extends));
  return base ? classImplements(base, iface, depth + 1) : false;
}
function implementedContract(cls, depth = 0) {
  const own = cls.ownContracts.find((i) => isInterfaceName(i) && !cfg.ignoreInterfaces.includes(i));
  if (own || !cls.extends || depth > 4) return own ?? null;
  const base = classAt(resolveName(cls.info, cls.extends));
  return base ? implementedContract(base, depth + 1) : null;
}

function aliasFor(project, absTarget) {
  const strip = (p) => p.replace(/\.(d\.)?[cm]?tsx?$/, '');
  const target = strip(absTarget);
  const candidates = target.endsWith(`${path.sep}index`) ? [target, target.slice(0, -6)] : [target];
  const found = [];
  for (const [key, targets] of Object.entries(project.options.paths ?? {})) {
    for (const t of targets) {
      const tAbs = strip(path.resolve(project.pathsBase, t));
      for (const c of candidates) {
        if (t.includes('*')) {
          const [pre, post] = tAbs.split('*');
          if (c.startsWith(pre) && c.endsWith(post) && c.length > pre.length + post.length - 1) {
            found.push(key.replace('*', toPosix(c.slice(pre.length, c.length - post.length))));
          }
        } else if (c === tAbs) found.push(key);
      }
    }
  }
  return found.sort((a, b) => a.length - b.length)[0] ?? null;
}

// ---------------------------------------------------------------- scan

const scanned = [];
for (const project of projects) {
  const before = scanned.length;
  for (const abs of walk(project.root, [])) {
    const prel = toPosix(path.relative(project.root, abs));
    if (!matchesAny(project.include, prel) || matchesAny(project.exclude, prel)) continue;
    if (projectOf(abs) !== project) continue;
    scanned.push(getInfo(abs));
  }
  if (scanned.length === before) die(`no file of ${project.rootRel} matches its "include" (${(cfg.projects[project.index].include ?? ['**/*.ts']).join(', ')}): check the paths in architecture.config.json`);
}

// ---------------------------------------------------------------- rules

const violations = [];
function report(rule, info, node, subject, message) {
  const severity = severityOf(rule);
  if (severity === 'off') return;
  if (ignoreByRule[rule] && matchesAny(ignoreByRule[rule], info.rel)) return;
  let line = 1;
  let column = 1;
  if (node) {
    const pos = info.sf.getLineAndCharacterOfPosition(node.getStart(info.sf));
    line = pos.line + 1;
    column = pos.character + 1;
  }
  violations.push({ rule, severity, file: info.rel, line, column, subject, message });
}

const allClasses = scanned.flatMap((info) => info.classes);
const unitLabel = (unit) => (unit ? (unit.kind === 'app' ? `app ${unit.name}` : `${unit.kind} lib ${unit.name}`) : 'outside the configured libs and apps');

// di/interface-token-pair
for (const info of scanned) {
  const ignored = new Set(cfg.ignoreInterfaces);
  for (const iface of info.interfaces) {
    if (!tokenKind(iface.name) || iface.generic || ignored.has(iface.name)) continue;
    const token = info.tokens.get(iface.name);
    const fix = `export const ${iface.name} = Symbol('${iface.name}');`;
    if (!token) {
      report('di/interface-token-pair', info, iface.node, iface.name, `${iface.name} has no DI token. Add right after the interface: ${fix}`);
    } else if (token.form !== 'symbol') {
      report('di/interface-token-pair', info, token.node, iface.name, `The token ${iface.name} must be a Symbol created with Symbol('${iface.name}'), not ${token.form === 'string' ? 'a string' : 'Symbol.for()'}: ${fix}`);
    } else if (token.description !== iface.name) {
      report('di/interface-token-pair', info, token.node, iface.name, `The token's description must match the interface name: ${fix}`);
    } else if (!iface.exported || !token.exported) {
      report('di/interface-token-pair', info, iface.node, iface.name, `Export both the interface and its token: export interface ${iface.name} { ... } and ${fix}`);
    }
  }
  for (const [name, token] of info.tokens) {
    if (!tokenKind(name) || info.interfaces.some((i) => i.name === name)) continue;
    report('di/interface-token-pair', info, token.node, name, `The token ${name} has no interface with the same name in this file. Declare export interface ${name} { ... } next to it.`);
  }
}

// App services (apps/<app>/src/modules/<feature>/<feature>.service.ts) may be provided and injected by
// class into their own controller (appServicesByClass). Everything else goes through interface tokens.
const isAppService = (cls) => Boolean(cfg.appServicesByClass && cls && cls.kind === 'service' && !cls.abstract && cls.info.unit?.kind === 'app');
const moduleDirs = new Map();
// The folder of the feature module a file belongs to: the nearest folder holding a *.module.ts.
function featureRoot(info) {
  const stop = info.unit?.rootAbs ?? path.dirname(info.abs);
  let dir = path.dirname(info.abs);
  for (;;) {
    if (!moduleDirs.has(dir)) {
      let found = false;
      try {
        found = readdirSync(dir).some((f) => f.endsWith('.module.ts'));
      } catch {
        found = false;
      }
      moduleDirs.set(dir, found);
    }
    if (moduleDirs.get(dir) || dir === stop || !dir.startsWith(stop) || path.dirname(dir) === dir) return dir;
    dir = path.dirname(dir);
  }
}
const isOwnController = (consumer, injected) =>
  Boolean(consumer.kind === 'controller' && isAppService(injected) && consumer.info.unit?.key === injected.info.unit?.key &&
    featureRoot(consumer.info) === featureRoot(injected.info));
// The kind of a DI contract used in this file. Use-case ports are known by their file, whatever their name.
function contractKind(info, name) {
  if (!isInterfaceName(name)) return null;
  const decl = resolveName(info, name);
  if (decl?.file && USE_CASE_FILE.test(decl.file)) return 'useCase';
  return tokenKind(name);
}

// Classes registered as providers anywhere, to know which classes are DI classes.
const providerClassNames = new Set();
for (const info of scanned) {
  for (const mod of info.modules) {
    for (const p of mod.providers) {
      if (p.bare) providerClassNames.add(p.bare);
      if (typeof p.useClass === 'string') providerClassNames.add(p.useClass);
    }
  }
}

// di/implements-interface
for (const cls of allClasses) {
  if (!['service', 'repository', 'useCase'].includes(cls.kind) || cls.abstract || cls.generic || isAppService(cls)) continue;
  if (!cls.decorators.has('Injectable') && !providerClassNames.has(cls.name)) continue;
  if (implementedContract(cls)) continue;
  const iface = `I${cls.name}`;
  report('di/implements-interface', cls.info, cls.node.name, cls.name,
    `${cls.name} does not implement its contract. Declare export interface ${iface} and export const ${iface} = Symbol('${iface}') in an interface file, then: export class ${cls.name} implements ${iface}.`);
}

// di/provider-token, di/provider-implements, di/export-concrete, di/export-token
for (const info of scanned) {
  for (const mod of info.modules) {
    const tokenProvided = new Set();
    for (const p of mod.providers) {
      if (p.bare) {
        if (!kindOfName(p.bare) || isAppService(classAt(resolveName(info, p.bare)))) continue;
        report('di/provider-token', info, p.node, p.bare,
          `${p.bare} is registered as a class. Register it by its interface token: { provide: I${p.bare}, useClass: ${p.bare} }.`);
        continue;
      }
      const provide = typeof p.provide === 'string' ? p.provide : null;
      const useClass = typeof p.useClass === 'string' ? p.useClass : null;
      if (provide && isInterfaceName(provide)) tokenProvided.add(provide);
      if (provide && kindOfName(provide) && !isInterfaceName(provide)) {
        report('di/provider-token', info, p.node, provide,
          `The class ${provide} is used as a token. Provide the interface token instead: { provide: I${provide}, useClass: ${useClass ?? provide} }.`);
        continue;
      }
      if (useClass && kindOfName(useClass) && !(provide && isInterfaceName(provide))) {
        report('di/provider-token', info, p.node, useClass,
          `${useClass} is provided under ${provide ?? 'a string token'}. Provide it under its interface token: { provide: I${useClass}, useClass: ${useClass} }.`);
        continue;
      }
      if (provide && isInterfaceName(provide) && useClass) {
        const cls = classAt(resolveName(info, useClass));
        if (cls && !classImplements(cls, provide)) {
          report('di/provider-implements', info, p.node, `${provide}->${useClass}`,
            `{ provide: ${provide}, useClass: ${useClass} }: ${useClass} does not implement ${provide}. Add "implements ${provide}" to the class, or provide it under the token of the interface it implements.`);
        }
      }
    }
    for (const el of mod.exports) {
      if (ts.isObjectLiteralExpression(el)) {
        const p = readProvider(el);
        const token = p && typeof p.provide === 'string' ? p.provide : null;
        report('di/export-token', info, el, token ?? '?',
          `Export the token, not a provider object: exports: [${token ?? 'IYourToken'}]. Nest only reads "provide" in exports, so a repeated useClass can drift from the real provider.`);
      } else if (ts.isIdentifier(el) && kindOfName(el.text) && !isInterfaceName(el.text) && !el.text.endsWith('Module')) {
        const iface = `I${el.text}`;
        report('di/export-concrete', info, el, el.text,
          tokenProvided.has(iface)
            ? `${el.text} is registered under ${iface}, so it is not a provider of this module by its class. Export the token: exports: [${iface}].`
            : `Export the interface token, not the class: register { provide: ${iface}, useClass: ${el.text} } and export ${iface}.`);
      }
    }
  }
}

// Dependency helpers.
const isOrmDependency = (cls, dep) => {
  if (dep.orm) return true;
  if (!dep.typeName || !cfg.ormTypes.includes(dep.typeName)) return false;
  const decl = resolveName(cls.info, dep.typeName);
  return Boolean(decl?.external && cfg.ormPackages.some((p) => decl.external === p || decl.external.startsWith(`${p}/`)));
};
const depContract = (dep) => dep.token ?? (isInterfaceName(dep.typeName) ? dep.typeName : null);
// The kind of a dependency: from its interface token, or from a concrete project class (never a package's class).
const depKind = (cls, dep) => {
  const fromContract = contractKind(cls.info, depContract(dep));
  if (fromContract || dep.token || !dep.typeName) return fromContract;
  const decl = resolveName(cls.info, dep.typeName);
  if (!decl || decl.external) return null;
  return classAt(decl)?.kind ?? kindOfName(dep.typeName);
};
const depLabel = (cls, dep) => `${cls.name}(${dep.name}: ${dep.typeName ?? dep.token ?? '?'})`;
const contractUnit = (cls, name) => unitAt(resolveName(cls.info, name));
const isClientUnit = (unit) => Boolean(unit && matchesAny(clientLibs, unit.name));
const ormAllowed = (unit) => Boolean(unit && cfg.ormAllowedIn.includes(`${unit.kind}:${unit.name}`));

// di/inject-by-token
for (const cls of allClasses) {
  if (cls.abstract) continue;
  for (const dep of cls.deps) {
    if (isOrmDependency(cls, dep)) continue;
    const subject = `${cls.name}.${dep.name}`;
    if (dep.hasInject) {
      if (!dep.token) continue;
      if (kindOfName(dep.token) && !isInterfaceName(dep.token)) {
        const decl = resolveName(cls.info, dep.token);
        if (decl && !decl.external && !cfg.allowConcrete.includes(dep.token) && !isOwnController(cls, classAt(decl))) {
          report('di/inject-by-token', cls.info, dep.node, subject,
            `${cls.name} injects the class ${dep.token}. Inject its interface: @Inject(I${dep.token}) private readonly ${dep.name}: I${dep.token}.`);
        }
      } else if (contractKind(cls.info, dep.token) && dep.typeName && dep.typeName !== dep.token) {
        report('di/inject-by-token', cls.info, dep.node, subject,
          `${cls.name}.${dep.name} is injected with @Inject(${dep.token}) but typed ${dep.typeName}. Type it with the same interface: @Inject(${dep.token}) private readonly ${dep.name}: ${dep.token}.`);
      }
      continue;
    }
    if (!dep.typeName) continue;
    if (contractKind(cls.info, dep.typeName)) {
      report('di/inject-by-token', cls.info, dep.node, subject,
        `${cls.name}.${dep.name} is typed with the interface ${dep.typeName} but has no @Inject(${dep.typeName}). Interfaces don't exist at runtime, so Nest can't resolve it: @Inject(${dep.typeName}) private readonly ${dep.name}: ${dep.typeName}.`);
    } else {
      const decl = resolveName(cls.info, dep.typeName);
      const injected = decl && !decl.external ? classAt(decl) : null;
      const kind = injected?.kind ?? (decl && !decl.external ? kindOfName(dep.typeName) : null);
      if (kind && kind !== 'controller' && !cfg.allowConcrete.includes(dep.typeName) && !isOwnController(cls, injected)) {
        const hint = isAppService(injected)
          ? ' An app service is injected by class only into the controller of its own feature module.'
          : '';
        report('di/inject-by-token', cls.info, dep.node, subject,
          `${cls.name} injects the concrete class ${dep.typeName}. Inject its interface by token: @Inject(I${dep.typeName}) private readonly ${dep.name}: I${dep.typeName}.${hint}`);
      }
    }
  }
}

// hex/layer-placement
const PLACEMENT_HINT = {
  service: 'Domain services live in the domain libs, app services in their app, technical services in the common libs.',
  repository: 'Repositories and clients live in the domain lib that owns the data; an app never holds its own repository.',
  useCase: 'Use cases live in a use-case lib when any app or job may run them, or in the app for a flow only that app runs.',
  controller: 'Controllers, resolvers and gateways live in apps.',
  ...cfg.placementHints,
};
for (const cls of allClasses) {
  if (!cls.kind || cls.abstract || !cls.info.unit) continue;
  const allowed = cfg.placement[cls.kind];
  if (!allowed || allowed.includes(cls.info.unit.kind)) continue;
  report('hex/layer-placement', cls.info, cls.node.name, cls.name,
    `${cls.name} (${cls.kind === 'useCase' ? 'use case' : cls.kind}) is in the ${unitLabel(cls.info.unit)}. ${PLACEMENT_HINT[cls.kind]}`);
}

// hex/domain-module
const unitsSeen = new Map();
for (const info of scanned) if (info.unit) unitsSeen.set(info.unit.key, info.unit);
for (const unit of unitsSeen.values()) {
  if (!cfg.moduleRequiredIn.includes(unit.kind)) continue;
  const moduleFile = path.join(unit.rootAbs, `${unit.name}.module.ts`);
  const info = existsSync(moduleFile) ? getInfo(moduleFile) : null;
  if (info?.modules.length) continue;
  const anchor = scanned.find((i) => i.unit?.key === unit.key);
  report('hex/domain-module', anchor, null, unit.name,
    `The ${unit.kind} lib ${unit.name} has no module. Each domain or use-case lib is one Nest module: ${unit.rootRel}/${unit.name}.module.ts, providing its classes by token and exporting its service or use-case port.`);
}

// hex/module-exports: a domain or use-case module exports its service port, never a repository port.
for (const info of scanned) {
  const unit = info.unit;
  if (!unit || !cfg.exportOnlyServicesIn.includes(unit.kind) || isClientUnit(unit)) continue;
  for (const mod of info.modules) {
    for (const el of mod.exports) {
      const p = ts.isObjectLiteralExpression(el) ? readProvider(el) : null;
      const name = ts.isIdentifier(el) ? el.text : typeof p?.provide === 'string' ? p.provide : null;
      if (!name || contractKind(info, name) !== 'repository') continue;
      report('hex/module-exports', info, el, name,
        `${mod.cls.name} exports ${name}, a repository port. A ${unit.kind} module exports its service port only; other domains go through that service.`);
    }
  }
}

// conv/base-class: domain services and repositories extend one of the classes in baseClasses (none by default).
function extendsOneOf(cls, names, depth = 0) {
  if (!cls.extends || depth > 6) return false;
  if (names.includes(cls.extends)) return true;
  const base = classAt(resolveName(cls.info, cls.extends));
  return base ? extendsOneOf(base, names, depth + 1) : false;
}
for (const cls of allClasses) {
  const unit = cls.info.unit;
  if (cls.abstract || !unit || !cfg.baseClassUnits.includes(unit.kind) || isClientUnit(unit)) continue;
  const expected = cls.kind === 'service' ? cfg.baseClasses.service : cls.kind === 'repository' && cls.name.endsWith('Repository') ? cfg.baseClasses.repository : null;
  if (!expected?.length || extendsOneOf(cls, expected)) continue;
  report('conv/base-class', cls.info, cls.node.name, cls.name,
    `${cls.name} must extend ${expected.join(' or ')}, directly or through a base class, like every ${cls.kind === 'service' ? 'domain service' : 'repository'}.`);
}

// tests/controller-e2e-spec: every controller has an *.e2e-spec.ts beside it.
for (const cls of allClasses) {
  if (cls.kind !== 'controller' || cls.abstract || cls.info.unit?.kind !== 'app') continue;
  const stem = path.basename(cls.info.abs).replace(/\.controller\.ts$/, '').replace(/\.ts$/, '');
  let siblings = [];
  try {
    siblings = readdirSync(path.dirname(cls.info.abs));
  } catch {
    siblings = [];
  }
  if (siblings.some((f) => f.endsWith('.e2e-spec.ts') && f.startsWith(stem))) continue;
  report('tests/controller-e2e-spec', cls.info, cls.node.name, cls.name,
    `${cls.name} has no e2e spec beside it. Each controller has ${stem}.e2e-spec.ts (or ${stem}.controller.e2e-spec.ts) in its folder, covering every endpoint: happy path, invalid input, 401 and 403.`);
}

// tests/core-unit-spec: the core (coreUnitSpecs) has a unit spec beside it: <stem>.spec.ts, <stem>.<topic>.spec.ts,
// or the same in a __tests__ folder. Unit specs are mandatory there and nowhere else.
const coreCfg = { ...DEFAULTS.coreUnitSpecs, ...(cfg.coreUnitSpecs ?? {}) };
const coreFileGlobs = compileGlobs(coreCfg.files);
const coreExclude = compileGlobs(coreCfg.exclude);
function hasUnitSpec(abs) {
  const stem = path.basename(abs).replace(/\.ts$/, '');
  const isSpec = (f) => /\.spec\.ts$/.test(f) && f.startsWith(`${stem}.`);
  const list = (dir) => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  };
  return list(path.dirname(abs)).some(isSpec) || list(path.join(path.dirname(abs), '__tests__')).some(isSpec);
}
const coreFiles = new Map(); // abs -> { info, node, what }
for (const cls of allClasses) {
  const unit = cls.info.unit;
  if (cls.abstract || !unit || isClientUnit(unit) || coreFiles.has(cls.info.abs)) continue;
  if (!coreCfg.classes.some((c) => c.kind === cls.kind && (c.units ?? []).includes(unit.kind))) continue;
  coreFiles.set(cls.info.abs, { info: cls.info, node: cls.node.name, what: cls.kind === 'useCase' ? `the use case ${cls.name}` : `the domain service ${cls.name}` });
}
for (const info of scanned) {
  if (coreFiles.has(info.abs) || !matchesAny(coreFileGlobs, info.rel)) continue;
  let node = null;
  for (const st of info.sf.statements) {
    if (node) break;
    if (ts.isClassDeclaration(st) && st.name && !hasModifier(st, SyntaxKind.AbstractKeyword)) node = st.name;
    else if (ts.isFunctionDeclaration(st) && st.body) node = st.name ?? st;
    else if (ts.isVariableStatement(st)) {
      const fn = st.declarationList.declarations.find((d) => {
        const init = unwrap(d.initializer);
        return init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init));
      });
      if (fn) node = fn.name;
    }
  }
  if (node) coreFiles.set(info.abs, { info, node, what: `code of the ${unitLabel(info.unit)}` });
}
for (const { info, node, what } of coreFiles.values()) {
  if (matchesAny(coreExclude, info.rel) || hasUnitSpec(info.abs)) continue;
  const stem = path.basename(info.abs).replace(/\.ts$/, '');
  report('tests/core-unit-spec', info, node, path.basename(info.abs),
    `${path.basename(info.abs)} is core code (${what}) and has no unit spec. Add ${stem}.spec.ts beside it, with the project's test runner: its ports faked, one test per behavior and per failure. Unit specs are mandatory for the core only; the tester writes them.`);
}

// sql/raw-interpolation: a value pasted into SQL text instead of a bound parameter. Aliases, table and
// schema names, UPPER_CASE constants, literals and the alias parameter of Raw((alias) => ...) are accepted.
const SQL_METHODS = new Set([...cfg.sqlMethods, 'query', 'where', 'andWhere', 'orWhere', 'having', 'andHaving', 'orHaving', 'orderBy', 'addOrderBy', 'groupBy',
  'addGroupBy', 'select', 'addSelect', 'innerJoin', 'leftJoin', 'innerJoinAndSelect', 'leftJoinAndSelect', 'innerJoinAndMapOne',
  'leftJoinAndMapOne', 'innerJoinAndMapMany', 'leftJoinAndMapMany', 'setQuery']);
const SAFE_SQL_NAME = /(?:alias|tablename|table|schema|schemaname)$/i;
const CONSTANT_NAME = /^[A-Z][A-Z0-9_]*$/;
function safeSqlPart(expr, allowed) {
  const e = unwrap(expr);
  if (!e || ts.isStringLiteralLike(e) || ts.isNumericLiteral(e)) return true;
  if (ts.isIdentifier(e)) return allowed.has(e.text) || SAFE_SQL_NAME.test(e.text) || CONSTANT_NAME.test(e.text);
  if (ts.isPropertyAccessExpression(e)) return SAFE_SQL_NAME.test(e.name.text) || CONSTANT_NAME.test(e.name.text);
  if (ts.isConditionalExpression(e)) return safeSqlPart(e.whenTrue, allowed) && safeSqlPart(e.whenFalse, allowed);
  if (ts.isTemplateExpression(e)) return e.templateSpans.every((span) => safeSqlPart(span.expression, allowed));
  if (ts.isCallExpression(e)) return /escape|quote/i.test(lastName(e.expression) ?? '');
  return false;
}
function plusOperands(e, out = []) {
  const n = unwrap(e);
  if (n && ts.isBinaryExpression(n) && n.operatorToken.kind === SyntaxKind.PlusToken) {
    plusOperands(n.left, out);
    plusOperands(n.right, out);
  } else out.push(n);
  return out;
}
// The parts of an SQL argument that paste a value into the SQL text.
function pastedValues(arg, allowed) {
  const a = unwrap(arg);
  if (!a) return [];
  if (ts.isTemplateExpression(a)) return a.templateSpans.map((span) => span.expression).filter((x) => !safeSqlPart(x, allowed));
  if (ts.isArrayLiteralExpression(a)) return a.elements.flatMap((el) => pastedValues(el, allowed));
  if (ts.isBinaryExpression(a) && a.operatorToken.kind === SyntaxKind.PlusToken) {
    const parts = plusOperands(a);
    if (!parts.some((p) => p && (ts.isStringLiteralLike(p) || ts.isTemplateExpression(p)))) return [];
    return parts.flatMap((p) => (p && ts.isTemplateExpression(p) ? pastedValues(p, allowed) : safeSqlPart(p, allowed) ? [] : [p]));
  }
  return [];
}
// Text that starts like a statement, or a variable named ...sql / ...soql / ...sosl: also checked outside the calls above.
const SQL_START = /^\s*(?:SELECT\s|INSERT\s+INTO\s|UPDATE\s+\S+\s+SET\s|DELETE\s+FROM\s|WITH\s+\S+\s+AS\s*\(|FIND\s*\{)/i;
const SQL_VARIABLE = /(?:sql|soql|sosl)$/i;
const templateHead = (t) => (ts.isTemplateExpression(t) ? t.head.text : '');
for (const info of scanned) {
  const flagged = new Set();
  const flag = (method, part) => {
    if (flagged.has(part.pos)) return;
    flagged.add(part.pos);
    const text = part.getText(info.sf).replace(/\s+/g, ' ').slice(0, 80);
    report('sql/raw-interpolation', info, part, `${method}:${text}`,
      `\`${text}\` is pasted into the SQL text of ${method.startsWith('.') || method === 'Raw' ? `${method}()` : method}. Bind it as a parameter instead (:name with setParameters, or $1 with query(sql, [values])), and take user-chosen columns or directions from a fixed map. If it can only ever hold a fixed identifier, say so in your report.`);
  };
  const visit = (node, allowed) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isPropertyAccessExpression(callee) && SQL_METHODS.has(callee.name.text)) {
        for (const arg of node.arguments) for (const part of pastedValues(arg, allowed)) flag(`.${callee.name.text}`, part);
      } else if (ts.isIdentifier(callee) && callee.text === 'Raw') {
        const fn = unwrap(node.arguments[0]);
        if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
          const inner = new Set(allowed);
          const first = fn.parameters[0];
          if (first && ts.isIdentifier(first.name)) inner.add(first.name.text);
          const returned = ts.isBlock(fn.body) ? fn.body.statements.filter(ts.isReturnStatement).map((r) => r.expression) : [fn.body];
          for (const expr of returned) for (const part of pastedValues(expr, inner)) flag('Raw', part);
          for (const arg of node.arguments.slice(1)) ts.forEachChild(arg, (child) => visit(child, allowed));
          return;
        }
      }
    }
    if (ts.isTemplateExpression(node) && SQL_START.test(templateHead(node))) {
      for (const part of pastedValues(node, allowed)) flag('a statement', part);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && SQL_VARIABLE.test(node.name.text) && node.initializer) {
      for (const part of pastedValues(node.initializer, allowed)) flag(node.name.text, part);
    }
    ts.forEachChild(node, (child) => visit(child, allowed));
  };
  visit(info.sf, new Set());
}

// hex/controller-dependencies, hex/use-case-dependencies, hex/thin-use-case,
// hex/service-dependencies, hex/repository-ownership, hex/orm-in-repositories
for (const cls of allClasses) {
  if (cls.abstract) continue;
  const unit = cls.info.unit;
  const orm = cls.deps.filter((d) => isOrmDependency(cls, d));
  if (cls.kind === 'controller') {
    for (const dep of cls.deps) {
      if (orm.includes(dep) || depKind(cls, dep) === 'repository') {
        report('hex/controller-dependencies', cls.info, dep.node, `${cls.name}.${dep.name}`,
          `${depLabel(cls, dep)}: a controller calls its app service (or a service or use case port), never a repository, a client or the ORM.`);
      }
    }
    continue;
  }
  if (cls.kind === 'useCase') {
    // Domain services and other use cases count; technical services (logger, config) from common don't.
    const orchestrated = cls.deps.filter((d) => {
      if (!['service', 'useCase'].includes(depKind(cls, d))) return false;
      const owner = contractUnit(cls, depContract(d) ?? d.typeName);
      return !owner || owner.kind === 'use-case' || cfg.countServicesFrom.includes(owner.kind);
    });
    for (const dep of cls.deps) {
      if (orm.includes(dep) || depKind(cls, dep) === 'repository') {
        report('hex/use-case-dependencies', cls.info, dep.node, `${cls.name}.${dep.name}`,
          `${depLabel(cls, dep)}: a use case orchestrates domain services; data access stays behind each domain's service. Inject I<Domain>Service instead, and pass the caller's IUnitOfWork to its methods.`);
      }
    }
    if (orchestrated.length < 2) {
      report('hex/thin-use-case', cls.info, cls.node.name, cls.name,
        `${cls.name} orchestrates ${orchestrated.length} service(s). A use case exists for business cases that need two or more domain services; with one, call that service from the app service.`);
    }
    continue;
  }
  if (cls.kind === 'service' && unit && unit.kind !== 'app') {
    const others = [];
    for (const dep of cls.deps) {
      const contract = depContract(dep);
      if (depKind(cls, dep) === 'useCase') {
        report('hex/service-dependencies', cls.info, dep.node, `${cls.name}.${dep.name}`,
          `${depLabel(cls, dep)}: a service never depends on a use case. Dependencies go use case -> services.`);
      } else if (depKind(cls, dep) === 'service' && contract) {
        const owner = contractUnit(cls, contract);
        if (owner && owner.key !== unit.key && cfg.countServicesFrom.includes(owner.kind) && !isClientUnit(owner)) others.push({ dep, contract, owner });
      }
    }
    if (others.length > cfg.maxOtherDomainServices) {
      const list = others.map((o) => `${o.contract} (${o.owner.name})`).join(', ');
      report('hex/service-dependencies', cls.info, cls.node.name, cls.name,
        `${cls.name} injects ${others.length} services from other domains: ${list}. A domain service may use at most ${cfg.maxOtherDomainServices}; this business case needs a use case (in the use-case lib, or in the app if only that app runs it) that calls each service.`);
    }
  }
  for (const dep of cls.deps) {
    if (depKind(cls, dep) !== 'repository' || orm.includes(dep)) continue;
    const contract = depContract(dep);
    const owner = contract ? contractUnit(cls, contract) : null;
    if (!owner || !unit || owner.key === unit.key || isClientUnit(owner) || cfg.sharedRepositoryKinds.includes(owner.kind)) continue;
    report('hex/repository-ownership', cls.info, dep.node, `${cls.name}.${dep.name}`,
      `${depLabel(cls, dep)}: ${contract} belongs to the ${unitLabel(owner)}. Each repository is used only by its own domain; go through that domain's service (import its module, inject its I...Service).`);
  }
  for (const dep of orm) {
    const allowedHere = (cls.kind === 'repository' && unit && cfg.placement.repository.includes(unit.kind)) || ormAllowed(unit);
    if (allowedHere) continue;
    report('hex/orm-in-repositories', cls.info, dep.node, `${cls.name}.${dep.name}`,
      `${depLabel(cls, dep)}: only repositories talk to the ORM (${dep.orm ? `@${dep.orm.decorator}` : dep.typeName}). Move the query into the domain's repository (<domain>.repository.ts) behind its I...Repository contract.`);
  }
}

// hex/unique-repository
const entityOwners = new Map();
for (const cls of allClasses) {
  if (cls.kind !== 'repository' || cls.abstract) continue;
  for (const dep of cls.deps) {
    if (!dep.orm?.entity) continue;
    const decl = resolveName(cls.info, dep.orm.entity);
    const key = decl?.file ? `${decl.file}#${decl.name}` : dep.orm.entity;
    if (!entityOwners.has(key)) entityOwners.set(key, { entity: dep.orm.entity, owners: [] });
    const entry = entityOwners.get(key);
    if (!entry.owners.some((o) => o.cls === cls)) entry.owners.push({ cls, dep });
  }
}
for (const { entity, owners } of entityOwners.values()) {
  if (owners.length < 2) continue;
  owners.sort((a, b) => a.cls.info.rel.localeCompare(b.cls.info.rel));
  const first = owners[0].cls;
  for (const { cls, dep } of owners.slice(1)) {
    report('hex/unique-repository', cls.info, dep.node, entity,
      `${entity} already has a repository: ${first.name} (${first.info.rel}). Each entity has exactly one repository, in its domain; other domains go through that domain's service.`);
  }
}

// hex/unique-names
const byName = new Map();
const remember = (name, info, node, what) => {
  if (!byName.has(name)) byName.set(name, []);
  byName.get(name).push({ info, node, what });
};
for (const cls of allClasses) {
  if (!cls.info.unit || cls.info.unit.kind === 'app' || cls.abstract) continue;
  if (['service', 'repository', 'useCase'].includes(cls.kind) || cls.decorators.has('Module')) remember(cls.name, cls.info, cls.node.name, 'class');
}
for (const info of scanned) {
  if (info.unit?.kind === 'app') continue; // apps may each expose a use case with the same name
  for (const [name, token] of info.tokens) if (tokenKind(name)) remember(`token ${name}`, info, token.node, 'token');
}
for (const [name, list] of byName) {
  if (list.length < 2) continue;
  list.sort((a, b) => a.info.rel.localeCompare(b.info.rel));
  for (const entry of list.slice(1)) {
    report('hex/unique-names', entry.info, entry.node, name,
      `${name} is also declared in ${list[0].info.rel}. Each business domain is unique: reuse the existing one, or rename this one after its own domain.`);
  }
}

// hex/orm-imports, imports/layer-direction, imports/cross-lib-relative, imports/domain-internals
for (const info of scanned) {
  const unit = info.unit;
  for (const imp of info.imports) {
    if (imp.external) {
      const orm = cfg.ormPackages.find((p) => imp.spec === p || imp.spec.startsWith(`${p}/`));
      if (orm && !matchesAny(ormImportsAllowedFiles, info.prel ?? info.rel) && !ormAllowed(unit)) {
        const names = imp.names.map((n) => n.imported).filter((n) => n !== 'default' && n !== '*').join(', ');
        report('hex/orm-imports', info, imp.node, imp.spec,
          `${names ? `${names} from ` : ''}'${imp.spec}' outside a repository. Keep ORM types inside repositories and entities; service contracts, use cases and controllers use domain types.`);
      }
      continue;
    }
    if (!imp.resolved || !unit) continue;
    const target = getInfo(imp.resolved);
    const targetUnit = target?.unit;
    if (!targetUnit || targetUnit.key === unit.key) continue;

    const allowedKinds = cfg.allowedImports[unit.kind] ?? [];
    if (!allowedKinds.includes(targetUnit.kind)) {
      const why = targetUnit.kind === 'app'
        ? unit.kind === 'app'
          ? 'An app never imports another app; move what both need to a lib.'
          : 'Libs never import from apps; move what the lib needs into libs/common (shared types, helpers) or into the lib itself.'
        : `The ${unit.kind} libs may import only ${allowedKinds.join(', ') || 'nothing'} (shared libs must not depend on the layers above them).`;
      report('imports/layer-direction', info, imp.node, imp.spec, `'${imp.spec}' reaches into the ${unitLabel(targetUnit)}. ${why}`);
      continue;
    }
    if (imp.spec.startsWith('.')) {
      const alias = aliasFor(info.project, imp.resolved);
      report('imports/cross-lib-relative', info, imp.node, imp.spec,
        `'${imp.spec}' is a relative path into the ${unitLabel(targetUnit)}. Use its path alias${alias ? `: '${alias}'` : ' from tsconfig paths'}.`);
    }
    const names = imp.reexport ? [] : imp.names.filter((n) => n.imported !== '*' && n.imported !== 'default');
    const checkFile = (declFile, name) => {
      const declInfo = getInfo(declFile);
      if (!declInfo?.prel || declInfo.unit?.key === unit.key) return;
      if (!matchesAny(implementationFiles, declInfo.prel) || matchesAny(publicFiles, declInfo.prel)) return;
      const cls = declInfo.classes.find((c) => c.name === name);
      if (cls?.abstract) return; // base classes are meant to be extended
      if (name && cfg.allowConcrete.includes(name)) return; // injected by class on purpose
      const hint = cls?.kind
        ? `Import ${declInfo.unit ? `the ${declInfo.unit.name} module` : 'its module'} and inject I${name} by token.`
        : 'Import the module, its interface file or its types instead.';
      report('imports/domain-internals', info, imp.node, `${imp.spec}#${name ?? '*'}`,
        `${name ? `${name} comes from ` : ''}${declInfo.rel}, an implementation file of the ${unitLabel(declInfo.unit)}. ${hint}`);
    };
    if (names.length === 0) checkFile(imp.resolved, null);
    for (const n of names) {
      const decl = findDeclaration(imp.resolved, n.imported);
      if (decl?.file) checkFile(decl.file, decl.name);
    }
  }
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
    _readme: 'Violations accepted when the architecture check was introduced. Only humans regenerate it (--update-baseline); agents never edit it. Key: rule|file|subject, value: occurrences.',
    violations: sorted,
  }, null, 2)}\n`);
  console.log(`architecture: baseline written with ${violations.length} violation(s) in ${Object.keys(sorted).length} entries: ${repoRel(baselinePath)}`);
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
const inScope = (rule) => (!onlyRules || onlyRules.has(rule)) && !skipRules?.has(rule);
const reported = violations.filter((v) => inScope(v.rule));
const budget = Object.fromEntries(Object.entries(baseline).filter(([key]) => inScope(key.split('|')[0])));
for (const v of reported) {
  const key = fingerprint(v);
  const covered = (budget[key] ?? 0) > 0;
  if (covered) budget[key] -= 1;
  // A baselined violation in a file this branch changed counts as new for the touch-sensitive rules.
  v.touched = covered && TOUCH_SENSITIVE_RULES.has(v.rule) && touchedFiles.has(v.file);
  v.baselined = covered && !v.touched;
}
const fresh = reported.filter((v) => !v.baselined);
const newErrors = fresh.filter((v) => v.severity === 'error');
const newWarnings = fresh.filter((v) => v.severity === 'warn');
const stale = Object.values(budget).reduce((sum, n) => sum + n, 0);

if (hasFlag('--json')) {
  console.log(JSON.stringify({
    files: scanned.length,
    typescript: ts.version,
    newErrors: newErrors.length,
    newWarnings: newWarnings.length,
    baselined: reported.length - fresh.length,
    staleBaselineEntries: stale,
    violations: hasFlag('--all') ? reported : fresh,
  }, null, 2));
} else {
  const shown = hasFlag('--all') ? reported : fresh;
  for (const v of shown) {
    const note = v.baselined ? ' (baseline)' : v.touched ? ' (in the baseline, but this branch changed the file)' : '';
    console.log(`${v.file}:${v.line}:${v.column}  ${v.severity === 'error' ? 'error' : 'warn '}  ${v.rule}${note}\n    ${v.message}`);
  }
  const parts = [`${scanned.length} files (TypeScript ${ts.version})`, `${newErrors.length} new error(s)`, `${newWarnings.length} new warning(s)`];
  if (onlyRules) parts.push(`only ${[...onlyRules].join(', ')}`);
  if (skipRules) parts.push(`without ${[...skipRules].join(', ')}`);
  if (reported.length - fresh.length) parts.push(`${reported.length - fresh.length} known in the baseline`);
  if (stale) parts.push(`${stale} baseline entr${stale === 1 ? 'y' : 'ies'} now fixed (a human can shrink the baseline with --update-baseline)`);
  console.log(`${shown.length ? '\n' : ''}architecture: ${parts.join(', ')}`);
  if (newErrors.length) console.log('Fix the code to follow the rule; never edit the config or the baseline.');
}
// macOS cuts piped output at 64 KB when the process exits before it is written.
await new Promise((done) => process.stdout.write('', done));
process.exit(newErrors.length ? 1 : 0);
