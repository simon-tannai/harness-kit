# Architecture check

`harness-check architecture` reads the TypeScript of a NestJS backend and checks its layering and dependency-injection rules. It needs Node and the project's own TypeScript, nothing else. Everything about one project is in its profile: `architecture.config.json` and `architecture.baseline.json` in `.claude/harness/`.

UI apps have their own check, `harness-check frontend`: rendering model, layers and reuse, design tokens, mobile first, storage. See [FRONTEND.md](FRONTEND.md).

It runs in three places:

- the backend lane's gate in the profile's `gates.json`;
- the engineers' stop hook;
- the maestro's gate after each engineer.

Severity follows one policy:

- **error**: a rule of the architecture. A new one fails the gate.
- **warn**: the target architecture, such as ORM-free ports. A warning informs; it never asks for a refactor the spec didn't ask for.

## Commands

| Command | What it does |
|---|---|
| `harness-check architecture` | Reports new violations. Exit 0 = no new error, 1 = new errors, 2 = the check could not run. |
| `... --all` | Also lists the violations already in the baseline. |
| `... --json` | Machine-readable report. |
| `... --no-baseline` | Ignores the baseline and reports everything. |
| `... --update-baseline` | Accepts every current violation. Humans only. |
| `... --only <rule,...>` | Reports only these rules: exact names, separated by commas. |
| `... --skip <rule,...>` | Reports every rule but these. The starter gates use it for `tests/core-unit-spec`, which has its own step. |
| `... --touched <file> ...` | The files this branch changed, always last. The baseline stops covering their `tests/core-unit-spec` violations, so a touched core file needs its spec. The backend gate passes them. |
| `node harness/checks/selftest.mjs` (in this repository) | Tests the checker on a built-in fixture, with the example config in [`fixtures/`](fixtures/). Run it after changing the script. |

## Adopting it (once)

1. Run `harness-check architecture --no-baseline` and read the whole report.
2. Fix false positives in `architecture.config.json`, not in the baseline. The likely ones:
   - **A class injected by class on purpose** (a logger wrapper, a config service from `libs/common`): add its name to `allowConcrete`.
   - **A domain that has no entity** (search or a third-party lookup) and doesn't extend your base class (see `baseClasses`): add its folder to `ignore["conv/base-class"]`.
   - **A common lib that uses TypeORM:** add `"common:<lib>"` to `ormAllowedIn`.
   - **A client lib named differently from `*-client`:** add its name to `clientLibs`.
   - **Data that only one app uses:** the default flags any repository inside an app. Move it to a domain lib. If your project keeps such repositories in the app, set `placement` with its four keys (`service`, `repository`, `useCase`, `controller`) and add `app` to `repository`.
3. Read two rules' findings before you accept them:
   - `tests/core-unit-spec` lists every core file without a unit spec. The baseline accepts them until someone touches the file; then the gate asks for its spec.
   - `sql/raw-interpolation` lists every value pasted into SQL text. Check each one: a request value there is an injection to fix, not to baseline.
4. Run `harness-check architecture --update-baseline`, then commit `architecture.baseline.json`. From now on only new errors fail. New warnings, `sql/raw-interpolation` included, never do: set a rule to `"error"` under `rules` to change that.
5. Commit the config and the baseline together, so every worktree gets them. The check reads both from the working tree.

## Baseline

`architecture.baseline.json` lists accepted violations as `rule|file|subject` with a count. The subject is a class, a token, a parameter or an import, never a line number, so unrelated edits don't move entries.

- A violation counts as new when its key is missing from the baseline, or appears more often than the count says.
- When someone fixes a baselined violation, the report shows it as a stale entry.
  - A human can then shrink the baseline with `--update-baseline`, in a commit that changes nothing else.
  - Until then, the stale entry would let the same violation come back unnoticed.

Agents never edit the baseline or the config. The profile is protected for every role, and the guard blocks `--update-baseline` for the role agents. The maestro is only told not to run it.

## How the code is classified

**Units.** Each file belongs to a unit, matched by the `units` patterns of the project's config, in order. The built-in kinds are `app`, `use-case`, `domain`, `entities` and `common`; a project may add its own. The example config in `checks/fixtures/architecture.config.json` adds `acme` and `admin`:

| Kind | Pattern | Examples |
|---|---|---|
| `app` | `apps/{name}/src` | acme-app, admin, jobs |
| `entities` | `libs/{name}/entities/src` | acme and admin entities |
| `domain` | `libs/acme/domains/{name}/src` | order, label-printer-client |
| `use-case` | `libs/acme/use-cases/{name}/src` | create-order |
| `acme` | `libs/acme/{name}/src` | guards, decorators, types |
| `admin` | `libs/admin/{name}/src` | |
| `common` | `libs/common/{name}/src` | core, unit-of-work, logger |

**Classes** are classified as follows:

- `@Controller`, `@Resolver` or `@WebSocketGateway`: controllers.
- A class in a `*.use-case.ts` file: a use case, whatever its name. `CreateOrderService` is one.
- Otherwise the name suffix decides:
  - `Service`: a service;
  - `Repository` or `Client`: a repository, meaning an outbound adapter;
  - `UseCase`: a use case.

**Contracts.**

- A contract is an `I` + PascalCase interface.
- A contract declared in a `*.use-case.ts` file is a use-case port, even if it is named `I...Service`.
- Generic base contracts such as `IBaseService<T, R>` don't count as a class's own port.

**App services** are services in an app, such as `apps/acme-app/src/modules/acme-order/acme-order.service.ts`. With `appServicesByClass` (the default), they are an exception:

- they need no interface;
- they may be provided as a bare class;
- they may be injected by class into a controller of their own feature module. The feature module is the nearest folder that holds a `*.module.ts`.

Any other consumer injects ports by token.

## Rules

### Dependency injection

| Rule | Default | Fires when | Fix |
|---|---|---|---|
| `di/interface-token-pair` | error | An exported `I...Service`, `I...Repository`, `I...Client` or `I...UseCase` interface has no `export const` with the same name, or the const is not `Symbol('<same name>')`. Also fires for a token without its interface. Generic interfaces are exempt. | `export const IX = Symbol('IX');` right after `export interface IX`. |
| `di/implements-interface` | error | An injectable service, repository, client or use case (app services aside) doesn't implement its own `I...` port, directly or through its base class. | `export class X implements IX` |
| `di/provider-token` | error | A module provides such a class (app services aside) as a bare class, under a class token, or under a string token. | `{ provide: IX, useClass: X }` |
| `di/provider-implements` | error | `{ provide: IX, useClass: Y }` where `Y` doesn't implement `IX`. | Bind each token to the class that implements it. |
| `di/inject-by-token` | error | A constructor (or `@Inject` property) depends on a concrete project class, on an interface without `@Inject`, or on `@Inject(IX)` typed `IY`. Exceptions: classes from packages (`ConfigService`), classes in `allowConcrete`, and an app service injected into its own controller. | `@Inject(IX) private readonly x: IX` |
| `di/export-concrete` | error | A module exports a service, repository, client or use case class. | `exports: [IX]` |
| `di/export-token` | warn | A module exports a provider object (`exports: [{ provide: IX, useClass: X }]`). Nest only reads `provide` there, so a repeated `useClass` can drift from the real provider. | `exports: [IX]` |

### Layers and modules

| Rule | Default | Fires when | Fix |
|---|---|---|---|
| `hex/layer-placement` | error | Code sits where its kind isn't allowed (see `placement`): a repository in an app; a use case in a domain lib; a controller, resolver or gateway in a lib. | Repositories go in their domain lib. Use cases go in the use-case lib, or in the app when only that app runs the flow. Controllers go in apps. |
| `hex/domain-module` | error | A domain or use-case lib has no `<name>.module.ts` with a `@Module` class at its root. | One module per lib. |
| `hex/module-exports` | error | A domain or use-case module exports a repository port. Client libs (`clientLibs`) export their client. | Export the service port only. |
| `conv/base-class` | error | A domain service or repository doesn't extend one of the classes listed in `baseClasses`. The list is empty by default, so the rule is off until you fill it. Client libs are exempt. | Extend the base class, directly or through another base. |
| `tests/controller-e2e-spec` | error | A controller in an app has no `<stem>*.e2e-spec.ts` in its folder. | The tester adds the e2e spec beside it. |

### Dependencies

| Rule | Default | Fires when | Fix |
|---|---|---|---|
| `hex/controller-dependencies` | error | A controller injects a repository, a client or the ORM. | Go through its app service. |
| `hex/use-case-dependencies` | error | A use case injects a repository, a client or the ORM. | Inject domain service ports, and pass the caller's unit of work. |
| `hex/thin-use-case` | warn | A use case orchestrates fewer than two domain services (or other use cases). Technical services don't count. | Call that service from the app service instead. |
| `hex/service-dependencies` | error | A domain service injects more than `maxOtherDomainServices` (1) services from other domains, or any use case. Common services and client libs don't count. | A use case orchestrates the domains. |
| `hex/repository-ownership` | error | A class injects a repository or client that belongs to another domain. App services count, and so do other domains. Client libs and common repositories are shared. | Use that domain's service port. |
| `hex/orm-in-repositories` | error | The ORM is injected outside a repository. For TypeORM: `@InjectRepository`, `@InjectDataSource`, `@InjectEntityManager`, or a `DataSource`, `EntityManager` or `Repository`. For Mongoose: `@InjectModel`, `@InjectConnection`, or a `Model` or `Connection`. Units in `ormAllowedIn` are exempt. | Move the query into the domain's repository. |
| `hex/unique-repository` | error | Two repositories inject the same entity. | One repository per entity, in its domain. |
| `hex/unique-names` | error | A service, repository, use case or module class, or a token, is declared twice in the libs. Apps may repeat names. | Reuse the existing one, or name the new one after its own domain. |
| `hex/orm-imports` | warn | A file other than a repository, entity, module, subscriber or migration imports `typeorm`, `@nestjs/typeorm`, `mongoose` or `@nestjs/mongoose`. This is a target, not a requirement: many projects use ORM types in their ports. | Information only, unless the spec asks for an ORM-free port. |

### Imports

| Rule | Default | Fires when | Fix |
|---|---|---|---|
| `imports/layer-direction` | error | An import breaks `allowedImports`. Examples: a lib importing an app, common importing domain code, entities importing a domain, a domain importing a use case, an app importing another app. | Move the shared code down, usually to `libs/common`. |
| `imports/cross-lib-relative` | error | A relative path reaches into another lib or app (`'../../label-printer-client/src'`). | The path alias; the message names it when tsconfig `paths` has one. |
| `imports/domain-internals` | error | Code imports another lib's implementation file (`*.service.ts`, `*.repository.ts`, `*.use-case.ts`, `*.client.ts`), directly or through its `index.ts`. Abstract base classes and `allowConcrete` classes are allowed. | Import the module and inject the port; import types from interface or `types/` files. |

### Tests and SQL

| Rule | Default | Fires when | Fix |
|---|---|---|---|
| `tests/core-unit-spec` | error | A core file has no unit spec beside it (`<stem>.spec.ts`, `<stem>.<topic>.spec.ts`, or the same in `__tests__/`). The core is `coreUnitSpecs`: by default domain services, and use cases in libs and apps. Add your security code under `files`, with paths from the repository root, for example `api/libs/common/{auth,crypto}/src/**/*.ts`. With `--touched`, a baselined file the branch changed fails too. | The tester writes the unit spec. Nothing else needs one: e2e specs prove the rest. |
| `sql/raw-interpolation` | warn | A value is pasted into SQL or SOQL text: a template or a `+` concatenation in `query()`, `where()`, `orderBy()`, `select()`, a join condition, a `Raw()` callback or a `sqlMethods` method; in any text that starts like a statement (`SELECT ...`, `FIND {...}`); or in a variable named `...sql`, `...soql` or `...sosl`. Accepted: aliases, table and schema names, `UPPER_CASE` constants, literals, the alias parameter of `Raw((alias) => ...)`, and any call whose name contains `escape` or `quote`. | Bind the value (`:name` with `setParameters`, or `$1` with `query(sql, [values])`). Take user-chosen columns and directions from a fixed map. |

## Configuration reference

All keys are optional except `projects`. Paths are relative to `repoRoot`, which is itself relative to the config file. The paths of `units`, `ormImportsAllowedFiles`, `implementationFiles` and `publicFiles` are relative to the project's `root` instead. Globs support `**`, `*`, `?` and `{a,b}`.

**What to scan**

- `projects[]` describes each backend to scan:
  - `root`, and `tsconfig` relative to that root (default `tsconfig.json`);
  - `include` and `exclude` globs, relative to the root. Nothing is excluded by default; the starters exclude mocks, specs and migrations. The check stops with exit code 2 when `include` matches no file.
  - `units`: `{ "kind", "path" }` patterns with `{name}`, tried in order.
- `typescript`: a module name, or a path that starts with `./` or `../` (relative to the first project's `root`), for a TypeScript with the JavaScript API (see below).

**Layout**

- `allowedImports`: for each kind, the kinds it may import across units. Imports inside a unit are always allowed.
- `placement`: the unit kinds where services, repositories, use cases and controllers may live.
- `moduleRequiredIn`: the unit kinds that need `<name>.module.ts`.
- `exportOnlyServicesIn`: the unit kinds whose modules may not export repository ports.

**Dependencies**

- `countServicesFrom` and `maxOtherDomainServices`: how many other domains' services a domain service may inject.
- `sharedRepositoryKinds` and `clientLibs`: repositories and clients any domain may inject.
- `appServicesByClass`: the app-service exception (on by default).
- `allowConcrete`: class names that may be injected by class anywhere.

**Conventions**

- `baseClasses` and `baseClassUnits`: the base class required for services and repositories, and the unit kinds where that applies.
- `placementHints`: where each kind lives in this project, added to `hex/layer-placement` messages.
- `sqlMethods`: extra method names whose arguments are query text (a Salesforce client's `search`, for example).
- `coreUnitSpecs`: the core, where `tests/core-unit-spec` applies. A key you leave out keeps its default.
  - `classes` is `{ "kind", "units" }`: a class of that kind (`service`, `useCase`) in those unit kinds.
  - `files` holds repo-relative globs of extra core files. Each one counts if it declares a class or a function.
  - `exclude` holds the globs that never need a spec: index files, modules, interfaces, types, constants, decorators and DTOs.

**ORM**

- `ormAllowedIn`: units (`"kind:name"`) where the ORM may be injected and imported anywhere.
- `ormImportsAllowedFiles`, `ormPackages`, `ormInjectDecorators`, `ormTypes`: what counts as the ORM, and where it may be imported.

**Naming**

- `kinds`: class name suffixes.
- `controllerDecorators`: decorators that make a class a controller.
- `implementationFiles` and `publicFiles`: which files of a lib other libs may import.
- `ignoreInterfaces`: `I...` interfaces that are not DI contracts.

**Rules**

- `rules`: severity per rule ID.
- `ignore`: `{ "<rule>": [repo-relative globs] }`, files where a rule doesn't apply.

**Location**

- `repoRoot`: relative to the config file. Leave it out to use the project root, which a profile kept outside the repository needs.

## TypeScript

The check uses the TypeScript compiler's JavaScript API, which TypeScript 7 (the native port) no longer ships. It looks for a usable TypeScript in this order:

1. `"typescript"` in the config;
2. `typescript` resolved from the first project's `root`;
3. the TypeScript that `@nestjs/cli` depends on (6.x at the time of writing).

If none is found, add one for this tool, then set `"typescript": "typescript-js"` in the config:

```sh
pnpm add -D typescript-js@npm:typescript@6
```

## Limits

- It reads syntax, not types. It relies on the conventions:
  - `I` plus PascalCase ports;
  - the class name suffixes;
  - `.use-case.ts` files;
  - `@Inject(token)` with an identifier.
- Providers built by functions and tokens built at runtime are invisible to it.
- `sql/raw-interpolation` judges by names: a dynamic value whose name ends in `alias`, `table` or `schema` passes, and so does the result of any function whose name contains `escape` or `quote`, whatever it does. Outside query calls it only sees text that starts like a statement, or a variable named `...sql`, `...soql` or `...sosl`. The reviewers read the queries too.
- It can't judge these, so the reviewers check them:
  - logic in controllers;
  - where a transaction opens;
  - the project's logging rules;
  - internal database ids exposed in a URL, a response or a log;
  - a `null` or `undefined` value in a TypeORM `where`, which can match every row;
  - authorization.
