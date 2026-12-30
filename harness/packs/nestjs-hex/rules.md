# NestJS, hexagonal: layers and injection

The repository's backend guide file comes first and wins over this file. `harness-check architecture` enforces the rules below; rule IDs are in brackets, and each message says how to fix it. Where each layer lives in this project is in the project facts that follow.

## Where code goes

| Layer | It calls |
|---|---|
| Controller, in an app | One method of its app service |
| App service, in an app | Use-case and domain-service ports. It opens the unit of work (the transaction). |
| Use case, in a use-case lib or in the one app that runs it | Domain-service ports, inside the caller's unit of work |
| Domain service, in its domain lib | Its own repository port, client libs, and at most one other domain's service port |
| Repository, in its domain lib | The ORM or data client, nothing else |

Placement [`hex/layer-placement`]:

- controllers live only in apps;
- repositories live only in domain libs, never in an app;
- a use case lives in a use-case lib when another app or a job may run it, and in the app when only that app does.

Use cases:

- A business case that needs two or more domain services is a use case [`hex/service-dependencies`].
- A case that needs one service calls it from the app service [`hex/thin-use-case`, a warning].

Repositories and the data layer:

- Use cases and controllers never inject a repository, a client or the ORM [`hex/use-case-dependencies`, `hex/controller-dependencies`].
- Only repositories touch the ORM or the data client [`hex/orm-in-repositories`].
- Each repository belongs to its domain. Other domains, use cases and app services go through its service port [`hex/repository-ownership`]. Client libs are shared.
- Each entity has one repository [`hex/unique-repository`].
- Values reach SQL, or any other query language, as bound parameters, never pasted into the text [`sql/raw-interpolation`, a warning].

Imports only go down [`imports/layer-direction`]: apps, then use cases, then domains, then entities and common libs. Libs never import apps. Across libs:

- use the path aliases [`imports/cross-lib-relative`];
- import another lib's module, ports and types, never its implementation files [`imports/domain-internals`].

Modules:

- Each domain and use-case lib is one module [`hex/domain-module`].
- It exports its service or use-case port, never a repository port [`hex/module-exports`].

## Injection through ports

Every domain service, repository, client and use case has a port: an interface and a Symbol with the same name, in `<name>.interface.<kind>.ts`.

```ts
export interface IOrderService { /* ... */ }
export const IOrderService = Symbol('IOrderService');

@Injectable()
export class OrderService implements IOrderService {
  public constructor(@Inject(IOrderRepository) private readonly orderRepository: IOrderRepository) {}
}

@Module({
  providers: [
    { provide: IOrderRepository, useClass: OrderRepository },
    { provide: IOrderService, useClass: OrderService },
  ],
  exports: [IOrderService],
})
export class OrderModule {}
```

- The token sits right after its interface: `export const IX = Symbol('IX')` [`di/interface-token-pair`].
- The class declares `implements IX` [`di/implements-interface`].
- The module binds `{ provide: IX, useClass: X }` [`di/provider-token`, `di/provider-implements`].
- The module exports the token, not the class [`di/export-concrete`]. Prefer `exports: [IX]` to repeating the provider object [`di/export-token`, a warning].
- Consumers inject `@Inject(IX) private readonly x: IX` [`di/inject-by-token`].
  - The one exception: an app service is provided as a class, and injected by class into the controller of its own feature module.
- Where the project names base classes, new domain services and repositories extend them [`conv/base-class`].
- Each controller has an e2e spec beside it [`tests/controller-e2e-spec`], and each core file a unit spec [`tests/core-unit-spec`]. The tester writes both.

## Errors, warnings and legacy

- Errors are the written conventions. Warnings describe a target or a lead; follow the current convention unless the spec asks for the target.
- Existing violations are in the baseline, and they don't fail.
  - Don't add new violations.
  - Don't copy a legacy pattern because a neighbouring file has it.
  - You may fix a baselined violation in a file you already change.
- Never edit the baseline or the config. If a rule blocks a design you believe is right, report the rule ID and why.
