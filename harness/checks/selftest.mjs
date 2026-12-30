#!/usr/bin/env node
// Self-test of check-architecture.mjs: builds a small fixture of a NestJS monorepo (backends/acme-backends) in a
// temp folder (domains, a use-case lib, app services, repository mocks, e2e specs beside controllers),
// checks that the clean version passes, then applies one mutation per rule and checks that exactly the
// expected rules fire. Run it after changing the checker or its config:
//
//   node checks/selftest.mjs [--typescript <path to a typescript package>] [--keep]

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECKER = path.join(HERE, 'check-architecture.mjs');
// The config the fixture runs with: a full example of a project's architecture config.
const PROFILE_CONFIG = path.join(HERE, 'fixtures/architecture.config.json');
const argv = process.argv.slice(2);
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);

// Same search as the checker: --typescript, the config's "typescript", the project's typescript,
// then the one @nestjs/cli depends on. Returns the package folder, written into the fixture config.
function findTypeScript() {
  if (opt('--typescript')) return path.resolve(opt('--typescript'));
  const packageDir = (fromDir, name) => {
    try {
      const req = createRequire(path.join(fromDir, 'noop.js'));
      const ts = req(name);
      if (typeof ts.createSourceFile !== 'function') return null;
      return path.isAbsolute(name) ? name : path.dirname(req.resolve(`${name}/package.json`));
    } catch {
      return null;
    }
  };
  const config = JSON.parse(readFileSync(PROFILE_CONFIG, 'utf8'));
  const repoRoot = path.resolve(HERE, config.repoRoot ?? '../..');
  for (const project of config.projects ?? []) {
    const root = path.resolve(repoRoot, project.root);
    const found = (config.typescript && packageDir(root, config.typescript)) || packageDir(root, 'typescript');
    if (found) return found;
    try {
      const cli = path.dirname(createRequire(path.join(root, 'noop.js')).resolve('@nestjs/cli/package.json'));
      const viaCli = packageDir(cli, 'typescript');
      if (viaCli) return viaCli;
    } catch {
      // no @nestjs/cli
    }
  }
  console.error('selftest: no TypeScript with the JavaScript API found; pass --typescript <path to the typescript package>');
  process.exit(2);
}
const TYPESCRIPT = findTypeScript();

// ------------------------------------------------------------------ fixture

const B = 'backends/acme-backends';
const dom = (d, rel) => `${B}/libs/acme/domains/${d}/src/${rel}`;
const uc = (f, rel) => `${B}/libs/acme/use-cases/${f}/src/${rel}`;
const app = (a, rel) => `${B}/apps/${a}/src/${rel}`;
const common = (l, rel) => `${B}/libs/common/${l}/src/${rel}`;
const lib = (l, rel) => `${B}/libs/acme/${l}/src/${rel}`;

const perLib = (alias, dir) => ({ [alias]: [dir], [`${alias}/*`]: [`${dir}/*`] });
const tsconfig = {
  compilerOptions: {
    module: 'commonjs',
    target: 'ES2022',
    experimentalDecorators: true,
    emitDecoratorMetadata: true,
    baseUrl: './',
    paths: {
      ...perLib('@common/types', 'libs/common/types/src'),
      ...perLib('@common/core', 'libs/common/core/src'),
      ...perLib('@common/unit-of-work', 'libs/common/unit-of-work/src'),
      ...perLib('@common/logger', 'libs/common/logger/src'),
      ...perLib('@acme-lib/entities', 'libs/acme/entities/src'),
      ...perLib('@acme-lib/guards', 'libs/acme/guards/src'),
      ...perLib('@acme-lib/order', 'libs/acme/domains/order/src'),
      ...perLib('@acme-lib/wallet', 'libs/acme/domains/wallet/src'),
      ...perLib('@acme-lib/label-printer-client', 'libs/acme/domains/label-printer-client/src'),
      ...perLib('@acme-lib/invoice-matching', 'libs/acme/domains/invoice-matching/src'),
      ...perLib('@acme-lib/create-order', 'libs/acme/use-cases/create-order/src'),
      ...perLib('@admin-lib/entities', 'libs/admin/entities/src'),
    },
  },
};

const entity = (name, table, columns) => `import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('${table}')
export class ${name}Entity {
  @PrimaryGeneratedColumn() public id: number;
  @Column() public externalId: string;
${columns.map((c) => `  @Column() public ${c}: string;`).join('\n')}
}
export type ${name}Type = Pick<${name}Entity, 'id' | 'externalId'${columns.map((c) => ` | '${c}'`).join('')}>;
`;

// A standard domain: module, service and repository with their ports, BaseService / BaseRepository.
function domain(name, Pascal, { extraServiceDeps = '', extraServiceImports = '', moduleImports = '' } = {}) {
  const camel = Pascal[0].toLowerCase() + Pascal.slice(1);
  const table = name.replace(/-/g, '_');
  return {
    [dom(name, 'index.ts')]: `export * from './${name}.module';\nexport * from './services/${name}.interface.service';\nexport * from './types/${name}-orm.type';\n`,
    [dom(name, `types/${name}-orm.type.ts`)]: `export type ${Pascal}OrmRelation = { owner?: boolean };\n`,
    [dom(name, `${name}.module.ts`)]: `import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DATABASE_CONNECTIONS } from '@common/types/constants';
import { ${Pascal}Entity } from '@acme-lib/entities/${name}.entity';
${moduleImports}import { I${Pascal}Service } from './services/${name}.interface.service';
import { ${Pascal}Service } from './services/${name}.service';
import { I${Pascal}Repository } from './repositories/${name}.interface.repository';
import { ${Pascal}Repository } from './repositories/${name}.repository';

@Module({
  imports: [TypeOrmModule.forFeature([${Pascal}Entity], DATABASE_CONNECTIONS.ACME)],
  providers: [
    { provide: I${Pascal}Repository, useClass: ${Pascal}Repository },
    { provide: I${Pascal}Service, useClass: ${Pascal}Service },
  ],
  exports: [I${Pascal}Service],
})
export class ${Pascal}Module {}
`,
    [dom(name, `services/${name}.interface.service.ts`)]: `import { IBaseService } from '@common/core/services/base.service.interface';
import { ServiceResponse } from '@common/types/service-response.type';
import { IUnitOfWork } from '@common/unit-of-work';
import { ${Pascal}Type } from '@acme-lib/entities/${name}.entity';
import { ${Pascal}OrmRelation } from '../types/${name}-orm.type';

export interface I${Pascal}Service extends IBaseService<${Pascal}Type, ${Pascal}OrmRelation> {
  credit(id: ${Pascal}Type['id'], amount: number, unitOfWork?: IUnitOfWork): Promise<ServiceResponse<boolean>>;
}

export const I${Pascal}Service = Symbol('I${Pascal}Service');
`,
    [dom(name, `services/${name}.service.ts`)]: `import { Inject, Injectable } from '@nestjs/common';
import { BaseService } from '@common/core/services/base.service';
import { ServiceResponse } from '@common/types/service-response.type';
import { IUnitOfWork } from '@common/unit-of-work';
import { ${Pascal}Type } from '@acme-lib/entities/${name}.entity';
${extraServiceImports}import { ${Pascal}OrmRelation } from '../types/${name}-orm.type';
import { I${Pascal}Repository } from '../repositories/${name}.interface.repository';
import { I${Pascal}Service } from './${name}.interface.service';

@Injectable()
export class ${Pascal}Service extends BaseService<${Pascal}Type, ${Pascal}OrmRelation> implements I${Pascal}Service {
  public constructor(
    @Inject(I${Pascal}Repository) private readonly ${camel}Repository: I${Pascal}Repository,
${extraServiceDeps}  ) {
    super(${camel}Repository);
  }
  public async credit(id: number, amount: number, unitOfWork?: IUnitOfWork): Promise<ServiceResponse<boolean>> {
    const updated: number = await this.${camel}Repository.credit(id, amount, unitOfWork);
    return updated === 1 ? { data: true, error: null } : { data: null, error: { code: 409, message: 'conflict' } };
  }
}
`,
    [dom(name, `repositories/${name}.interface.repository.ts`)]: `import { IBaseRepository } from '@common/core/repositories/base.repository.interface';
import { IUnitOfWork } from '@common/unit-of-work';
import { ${Pascal}Type } from '@acme-lib/entities/${name}.entity';
import { ${Pascal}OrmRelation } from '../types/${name}-orm.type';

export interface I${Pascal}Repository extends IBaseRepository<${Pascal}Type, ${Pascal}OrmRelation> {
  credit(id: ${Pascal}Type['id'], amount: number, unitOfWork?: IUnitOfWork): Promise<number>;
}

export const I${Pascal}Repository = Symbol('I${Pascal}Repository');
`,
    [dom(name, `repositories/${name}.repository.ts`)]: `import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Raw, Repository } from 'typeorm';
import { BaseRepository } from '@common/core/repositories/base.repository';
import { DATABASE_CONNECTIONS } from '@common/types/constants';
import { IUnitOfWork } from '@common/unit-of-work';
import { ${Pascal}Entity, ${Pascal}Type } from '@acme-lib/entities/${name}.entity';
import { ${Pascal}OrmRelation } from '../types/${name}-orm.type';
import { I${Pascal}Repository } from './${name}.interface.repository';

@Injectable()
export class ${Pascal}Repository extends BaseRepository<${Pascal}Entity, ${Pascal}Type, ${Pascal}OrmRelation> implements I${Pascal}Repository {
  public constructor(@InjectRepository(${Pascal}Entity, DATABASE_CONNECTIONS.ACME) repository: Repository<${Pascal}Entity>) {
    super(repository);
  }
  public async credit(id: number, _amount: number, unitOfWork?: IUnitOfWork): Promise<number> {
    const result = await this.manager(unitOfWork).update(${Pascal}Entity, { id }, {});
    return result.affected ?? 0;
  }
  public async search(term: string, sort: 'createdAt' | 'externalId'): Promise<${Pascal}Entity[]> {
    const alias: string = '${camel}';
    const columns: Record<string, string> = { createdAt: \`\${alias}.createdAt\`, externalId: \`\${alias}.externalId\` };
    return this.repository
      .createQueryBuilder(alias)
      .where(\`\${alias}.externalId ILIKE :term\`, { term: \`%\${term}%\` })
      .andWhere(\`\${alias}.id > \${MIN_ID}\`)
      .orderBy(columns[sort], 'ASC')
      .getMany();
  }
  public async byExternalId(externalId: string): Promise<unknown> {
    return this.repository.query('SELECT * FROM ${table} WHERE external_id = $1', [externalId]);
  }
  public async above(min: number): Promise<${Pascal}Entity[]> {
    return this.repository.find({ where: { id: Raw((a) => \`\${a} > :min\`, { min }) } });
  }
  public async countBy(status: string): Promise<unknown> {
    const countSql: string = \`SELECT COUNT(*) FROM \${TABLE_NAME} WHERE status = $1\`;
    return this.repository.query(countSql, [status]);
  }
}

const MIN_ID: number = 0;
const TABLE_NAME: string = '${table}';
`,
  };
}

const CLEAN = {
  [`${B}/tsconfig.json`]: JSON.stringify(tsconfig, null, 2),
  [`${B}/package.json`]: '{ "name": "acme-backends", "private": true }',

  // ---- common
  [common('auth', 'index.ts')]: "export * from './jwt-auth.guard';\nexport * from './request-origin';\nexport * from './public.decorator';\n",
  [common('auth', 'jwt-auth.guard.ts')]: `import { CanActivate, Injectable } from '@nestjs/common';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  public canActivate(): boolean {
    return true;
  }
}
`,
  [common('auth', 'jwt-auth.guard.spec.ts')]: "describe('JwtAuthGuard', () => { it('refuses a forged token', () => {}); });\n",
  [common('auth', 'request-origin.ts')]: "export const isForeignOrigin = (origin: string | undefined, allowed: string): boolean => Boolean(origin && origin !== allowed);\n",
  [common('auth', 'request-origin.spec.ts')]: "describe('isForeignOrigin', () => { it('flags another origin', () => {}); });\n",
  [common('auth', 'public.decorator.ts')]: "import { SetMetadata } from '@nestjs/common';\nexport const Public = (): MethodDecorator => SetMetadata('isPublic', true);\n",
  [common('auth', 'auth.types.ts')]: 'export type JwtPayload = { sub: string; exp: number };\n',
  [common('auth', 'auth.constants.ts')]: "export const ACCESS_COOKIE: string = 'access_token';\n",
  [common('types', 'index.ts')]: "export * from './constants';\nexport * from './service-response.type';\nexport * from './paginated-result';\n",
  [common('types', 'constants.ts')]: "export const DATABASE_CONNECTIONS = { ACME: 'acme', ADMIN: 'admin' } as const;\n",
  [common('types', 'service-response.type.ts')]: `type Success<T> = { data: T; error: null };
type Failure = { data: null; error: { code: number; message: string } };
export type ServiceResponse<T> = Success<T> | Failure;
`,
  [common('types', 'paginated-result.ts')]: 'export interface PaginatedResult<T> { items: T[]; total: number }\n',
  [common('types', 'acme.enum.ts')]: "export enum PaymentStatusEnum { PENDING = 'PENDING', PAID = 'PAID', CANCELED = 'CANCELED' }\n",
  [common('unit-of-work', 'index.ts')]: "export * from './unit-of-work.interface';\nexport * from './unit-of-work.factory';\nexport * from './unit-of-work.module';\n",
  [common('unit-of-work', 'unit-of-work.interface.ts')]: `import { QueryRunner } from 'typeorm';

export interface IUnitOfWork {
  readonly queryRunner: QueryRunner;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  complete(): Promise<void>;
}
export const IUnitOfWork = Symbol('IUnitOfWork');
`,
  [common('unit-of-work', 'unit-of-work.factory.ts')]: `import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { DATABASE_CONNECTIONS } from '@common/types/constants';
import { IUnitOfWork } from './unit-of-work.interface';

@Injectable()
export class UnitOfWorkFactory {
  public constructor(@InjectDataSource(DATABASE_CONNECTIONS.ACME) private readonly dataSource: DataSource) {}
  public async create(): Promise<IUnitOfWork> {
    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.startTransaction();
    return { queryRunner, commit: () => queryRunner.commitTransaction(), rollback: () => queryRunner.rollbackTransaction(), complete: () => queryRunner.release() };
  }
}
`,
  [common('unit-of-work', 'unit-of-work.module.ts')]: `import { Global, Module } from '@nestjs/common';
import { UnitOfWorkFactory } from './unit-of-work.factory';

@Global()
@Module({ providers: [UnitOfWorkFactory], exports: [UnitOfWorkFactory] })
export class UnitOfWorkModule {}
`,
  [common('logger', 'index.ts')]: "export * from './logger.interface.service';\nexport * from './logger.module';\n",
  [common('logger', 'logger.interface.service.ts')]: `export interface ILoggerService {
  debug(message: string): void;
}
export const ILoggerService = Symbol('ILoggerService');
`,
  [common('logger', 'logger.service.ts')]: `import { Injectable } from '@nestjs/common';
import { ILoggerService } from './logger.interface.service';

@Injectable()
export class LoggerService implements ILoggerService {
  public debug(_message: string): void {}
}
`,
  [common('logger', 'logger.module.ts')]: `import { Global, Module } from '@nestjs/common';
import { ILoggerService } from './logger.interface.service';
import { LoggerService } from './logger.service';

@Global()
@Module({ providers: [{ provide: ILoggerService, useClass: LoggerService }], exports: [ILoggerService] })
export class LoggerModule {}
`,
  [common('core', 'services/base.service.interface.ts')]: `import { ServiceResponse } from '@common/types/service-response.type';
import { IUnitOfWork } from '@common/unit-of-work';

export interface IBaseService<Type, OrmRelation> {
  readOne(id: number, relations?: OrmRelation, unitOfWork?: IUnitOfWork): Promise<ServiceResponse<Type>>;
}
`,
  [common('core', 'services/base.service.ts')]: `import { ServiceResponse } from '@common/types/service-response.type';
import { IUnitOfWork } from '@common/unit-of-work';
import { IBaseService } from './base.service.interface';
import { IBaseRepository } from '../repositories/base.repository.interface';

export abstract class BaseService<Type, OrmRelation> implements IBaseService<Type, OrmRelation> {
  protected constructor(protected readonly repository: IBaseRepository<Type, OrmRelation>) {}
  public async readOne(id: number, relations?: OrmRelation, unitOfWork?: IUnitOfWork): Promise<ServiceResponse<Type>> {
    const found: Type | null = await this.repository.readOne(id, relations, unitOfWork);
    return found ? { data: found, error: null } : { data: null, error: { code: 404, message: 'not found' } };
  }
}
`,
  [common('core', 'repositories/base.repository.interface.ts')]: `import { IUnitOfWork } from '@common/unit-of-work';

export interface IBaseRepository<Type, OrmRelation> {
  readOne(id: number, relations?: OrmRelation, unitOfWork?: IUnitOfWork): Promise<Type | null>;
}
`,
  [common('core', 'repositories/base.repository.ts')]: `import { EntityManager, Repository } from 'typeorm';
import { IUnitOfWork } from '@common/unit-of-work';
import { IBaseRepository } from './base.repository.interface';

export abstract class BaseRepository<Entity, Type, OrmRelation> implements IBaseRepository<Type, OrmRelation> {
  protected constructor(protected readonly repository: Repository<Entity>) {}
  protected manager(unitOfWork?: IUnitOfWork): EntityManager {
    return unitOfWork ? unitOfWork.queryRunner.manager : this.repository.manager;
  }
  public async readOne(id: number, _relations?: OrmRelation, _unitOfWork?: IUnitOfWork): Promise<Type | null> {
    return (await this.repository.findOneBy({ id } as never)) as unknown as Type;
  }
}
`,

  // ---- entities (acme and admin), an acme guard lib
  [lib('entities', 'order.entity.ts')]: entity('Order', 'order', ['status']),
  [lib('entities', 'wallet.entity.ts')]: entity('Wallet', 'wallet', ['name']),
  [lib('entities', 'invoice-matching.entity.ts')]: entity('InvoiceMatching', 'invoice_matching', ['reference']),
  [`${B}/libs/admin/entities/src/audit-log.entity.ts`]: entity('AuditLog', 'audit_log', ['action']),
  [lib('guards', 'order-access.guard.ts')]: `import { CanActivate, Inject, Injectable } from '@nestjs/common';
import { IOrderService } from '@acme-lib/order';

@Injectable()
export class OrderAccessGuard implements CanActivate {
  public constructor(@Inject(IOrderService) private readonly orderService: IOrderService) {}
  public async canActivate(): Promise<boolean> {
    return Boolean(await this.orderService.readOne(1));
  }
}
`,

  // ---- client lib (exports its client port; any domain may use it)
  [dom('label-printer-client', 'index.ts')]: "export * from './label-printer-client.module';\nexport * from './label-printer.interface.client';\n",
  [dom('label-printer-client', 'label-printer.interface.client.ts')]: `import { ServiceResponse } from '@common/types/service-response.type';

export interface ILabelPrinterClient {
  render(template: string, data: unknown): Promise<ServiceResponse<Buffer>>;
}
export const ILabelPrinterClient = Symbol('ILabelPrinterClient');
`,
  [dom('label-printer-client', 'label-printer.client.ts')]: `import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServiceResponse } from '@common/types/service-response.type';
import { ILabelPrinterClient } from './label-printer.interface.client';

@Injectable()
export class LabelPrinterClient implements ILabelPrinterClient {
  public constructor(private readonly config: ConfigService) {}
  public async render(template: string, data: unknown): Promise<ServiceResponse<Buffer>> {
    return { data: Buffer.from(String(this.config.get('PDF_URL')) + template + JSON.stringify(data)), error: null };
  }
}
`,
  [dom('label-printer-client', 'label-printer-client.module.ts')]: `import { Module } from '@nestjs/common';
import { ILabelPrinterClient } from './label-printer.interface.client';
import { LabelPrinterClient } from './label-printer.client';

@Module({ providers: [{ provide: ILabelPrinterClient, useClass: LabelPrinterClient }], exports: [ILabelPrinterClient] })
export class LabelPrinterClientModule {}
`,

  // ---- domains
  ...domain('order', 'Order', {
    moduleImports: "import { LabelPrinterClientModule } from '@acme-lib/label-printer-client';\n",
    extraServiceImports: "import { ILoggerService } from '@common/logger';\nimport { ILabelPrinterClient } from '@acme-lib/label-printer-client';\n",
    extraServiceDeps: '    @Inject(ILabelPrinterClient) private readonly labelPrinterClient: ILabelPrinterClient,\n    @Inject(ILoggerService) private readonly logger: ILoggerService,\n',
  }),
  ...domain('wallet', 'Wallet'),
  ...domain('invoice-matching', 'InvoiceMatching', {
    moduleImports: "import { OrderModule } from '@acme-lib/order';\n",
    extraServiceImports: "import { IOrderService } from '@acme-lib/order';\n",
    extraServiceDeps: '    @Inject(IOrderService) private readonly orderService: IOrderService,\n',
  }),
  [dom('order', 'types/read-paginated-order.payload.type.ts')]: 'export type ReadPaginatedOrderPayloadType = { page: number; size: number };\n',
  // A repository mock breaks the rules on purpose: *.mock.ts files are test doubles and are not scanned.
  [dom('order', 'repositories/order.repository.mock.ts')]: `import { OrderService } from '../services/order.service';
export class OrderRepositoryMock { public constructor(private readonly service: OrderService) {} }
`,
  // A test file breaking every rule: also ignored.
  [dom('order', 'services/order.service.spec.ts')]: `import { Repository } from 'typeorm';
import { OrderService } from './order.service';
export class FakeService { public constructor(private readonly s: OrderService, private readonly r: Repository<unknown>) {} }
`,

  // ---- shared use-case lib: port named ...Service, known as a use case by its file
  [uc('create-order', 'index.ts')]: "export * from './create-order.module';\nexport * from './use-case/create-order.interface.use-case';\nexport * from './types/create-order.input';\n",
  [uc('create-order', 'types/create-order.input.ts')]: 'export type CreateOrderInput = { walletId: number; amount: number };\n',
  [uc('create-order', 'create-order.module.ts')]: `import { Module } from '@nestjs/common';
import { OrderModule } from '@acme-lib/order';
import { WalletModule } from '@acme-lib/wallet';
import { ICreateOrderService } from './use-case/create-order.interface.use-case';
import { CreateOrderService } from './use-case/create-order.use-case';

@Module({
  imports: [OrderModule, WalletModule],
  providers: [{ provide: ICreateOrderService, useClass: CreateOrderService }],
  exports: [ICreateOrderService],
})
export class CreateOrderModule {}
`,
  [uc('create-order', 'use-case/create-order.interface.use-case.ts')]: `import { ServiceResponse } from '@common/types/service-response.type';
import { IUnitOfWork } from '@common/unit-of-work';
import { CreateOrderInput } from '../types/create-order.input';

export interface ICreateOrderService {
  execute(input: CreateOrderInput, unitOfWork: IUnitOfWork): Promise<ServiceResponse<boolean>>;
}
export const ICreateOrderService = Symbol('ICreateOrderService');
`,
  [uc('create-order', 'use-case/create-order.use-case.ts')]: `import { Inject, Injectable } from '@nestjs/common';
import { ILoggerService } from '@common/logger';
import { ServiceResponse } from '@common/types/service-response.type';
import { IUnitOfWork } from '@common/unit-of-work';
import { IOrderService } from '@acme-lib/order';
import { IWalletService } from '@acme-lib/wallet';
import { CreateOrderInput } from '../types/create-order.input';
import { ICreateOrderService } from './create-order.interface.use-case';

@Injectable()
export class CreateOrderService implements ICreateOrderService {
  public constructor(
    @Inject(IOrderService) private readonly orderService: IOrderService,
    @Inject(IWalletService) private readonly walletService: IWalletService,
    @Inject(ILoggerService) private readonly logger: ILoggerService,
  ) {}
  public async execute(input: CreateOrderInput, unitOfWork: IUnitOfWork): Promise<ServiceResponse<boolean>> {
    this.logger.debug('creating an order');
    const credited = await this.walletService.credit(input.walletId, input.amount, unitOfWork);
    if (credited.error) return { data: null, error: credited.error };
    return this.orderService.credit(1, input.amount, unitOfWork);
  }
}
`,

  // ---- app acme-app: feature module with its app service, an app-level use case
  [app('acme-app', 'app.module.ts')]: `import { Module } from '@nestjs/common';
import { LoggerModule } from '@common/logger';
import { UnitOfWorkModule } from '@common/unit-of-work';
import { AcmeOrderModule } from './modules/acme-order/acme-order.module';
import { OnboardingModule } from './modules/use-cases/onboarding/onboarding.module';

@Module({ imports: [LoggerModule, UnitOfWorkModule, AcmeOrderModule, OnboardingModule] })
export class AppModule {}
`,
  [app('acme-app', 'modules/acme-order/acme-order.module.ts')]: `import { Module } from '@nestjs/common';
import { OrderModule } from '@acme-lib/order';
import { CreateOrderModule } from '@acme-lib/create-order';
import { AcmeOrderController } from './acme-order.controller';
import { AcmeOrderService } from './acme-order.service';

@Module({ imports: [OrderModule, CreateOrderModule], controllers: [AcmeOrderController], providers: [AcmeOrderService] })
export class AcmeOrderModule {}
`,
  [app('acme-app', 'modules/acme-order/acme-order.controller.ts')]: `import { Body, Controller, HttpException, Post } from '@nestjs/common';
import { AcmeOrderService } from './acme-order.service';

@Controller('orders')
export class AcmeOrderController {
  public constructor(private readonly acmeOrderService: AcmeOrderService) {}
  @Post()
  public async create(@Body() payload: { walletId: number; amount: number }): Promise<boolean> {
    const result = await this.acmeOrderService.create(payload.walletId, payload.amount);
    if (result.error) throw new HttpException(result.error.message, result.error.code);
    return result.data;
  }
}
`,
  [app('acme-app', 'modules/acme-order/acme-order.service.ts')]: `import { Inject, Injectable } from '@nestjs/common';
import { ServiceResponse } from '@common/types/service-response.type';
import { UnitOfWorkFactory } from '@common/unit-of-work';
import { ICreateOrderService } from '@acme-lib/create-order';
import { IOrderService } from '@acme-lib/order';

@Injectable()
export class AcmeOrderService {
  public constructor(
    private readonly unitOfWorkFactory: UnitOfWorkFactory,
    @Inject(ICreateOrderService) private readonly createOrderService: ICreateOrderService,
    @Inject(IOrderService) private readonly orderService: IOrderService,
  ) {}
  public async create(walletId: number, amount: number): Promise<ServiceResponse<boolean>> {
    const unitOfWork = await this.unitOfWorkFactory.create();
    try {
      const result = await this.createOrderService.execute({ walletId, amount }, unitOfWork);
      if (result.error) await unitOfWork.rollback();
      else await unitOfWork.commit();
      return result;
    } finally {
      await unitOfWork.complete();
    }
  }
}
`,
  [app('acme-app', 'modules/acme-order/acme-order.e2e-spec.ts')]: "describe('POST /orders', () => { it('creates an order', () => {}); });\n",
  [app('acme-app', 'modules/use-cases/onboarding/onboarding.module.ts')]: `import { Module } from '@nestjs/common';
import { OrderModule } from '@acme-lib/order';
import { WalletModule } from '@acme-lib/wallet';
import { IOnboardingService } from './onboarding.interface.use-case';
import { OnboardingService } from './onboarding.use-case';

@Module({ imports: [OrderModule, WalletModule], providers: [{ provide: IOnboardingService, useClass: OnboardingService }], exports: [IOnboardingService] })
export class OnboardingModule {}
`,
  [app('acme-app', 'modules/use-cases/onboarding/onboarding.interface.use-case.ts')]: `import { ServiceResponse } from '@common/types/service-response.type';
import { IUnitOfWork } from '@common/unit-of-work';

export interface IOnboardingService {
  execute(userId: number, unitOfWork: IUnitOfWork): Promise<ServiceResponse<boolean>>;
}
export const IOnboardingService = Symbol('IOnboardingService');
`,
  [app('acme-app', 'modules/use-cases/onboarding/onboarding.use-case.ts')]: `import { Inject, Injectable } from '@nestjs/common';
import { ServiceResponse } from '@common/types/service-response.type';
import { IUnitOfWork } from '@common/unit-of-work';
import { IOrderService } from '@acme-lib/order';
import { IWalletService } from '@acme-lib/wallet';
import { IOnboardingService } from './onboarding.interface.use-case';

@Injectable()
export class OnboardingService implements IOnboardingService {
  public constructor(
    @Inject(IOrderService) private readonly orderService: IOrderService,
    @Inject(IWalletService) private readonly walletService: IWalletService,
  ) {}
  public async execute(userId: number, unitOfWork: IUnitOfWork): Promise<ServiceResponse<boolean>> {
    await this.walletService.credit(userId, 0, unitOfWork);
    return this.orderService.credit(userId, 0, unitOfWork);
  }
}
`,

  // ---- app admin
  [app('admin', 'common/index.ts')]: "export const ADMIN_ROLES = ['owner', 'viewer'] as const;\n",
  [app('admin', 'app.module.ts')]: `import { Module } from '@nestjs/common';
import { AdminOrdersModule } from './modules/admin-orders/admin-orders.module';

@Module({ imports: [AdminOrdersModule] })
export class AppModule {}
`,
  [app('admin', 'modules/admin-orders/admin-orders.module.ts')]: `import { Module } from '@nestjs/common';
import { OrderModule } from '@acme-lib/order';
import { AdminOrdersController } from './admin-orders.controller';
import { AdminOrdersService } from './admin-orders.service';

@Module({ imports: [OrderModule], controllers: [AdminOrdersController], providers: [AdminOrdersService] })
export class AdminOrdersModule {}
`,
  [app('admin', 'modules/admin-orders/admin-orders.controller.ts')]: `import { Controller, Get, HttpException, Param } from '@nestjs/common';
import { AdminOrdersService } from './admin-orders.service';

@Controller('orders')
export class AdminOrdersController {
  public constructor(private readonly adminOrdersService: AdminOrdersService) {}
  @Get(':id')
  public async readOne(@Param('id') id: string): Promise<unknown> {
    const result = await this.adminOrdersService.readOne(id);
    if (result.error) throw new HttpException(result.error.message, result.error.code);
    return result.data;
  }
}
`,
  [app('admin', 'modules/admin-orders/admin-orders.service.ts')]: `import { Inject, Injectable } from '@nestjs/common';
import { ServiceResponse } from '@common/types/service-response.type';
import { OrderType } from '@acme-lib/entities/order.entity';
import { IOrderService } from '@acme-lib/order';

@Injectable()
export class AdminOrdersService {
  public constructor(@Inject(IOrderService) private readonly orderService: IOrderService) {}
  public readOne(externalId: string): Promise<ServiceResponse<OrderType>> {
    return this.orderService.readOne(Number(externalId.split('_')[1]));
  }
}
`,
  [app('admin', 'modules/admin-orders/admin-orders.e2e-spec.ts')]: "describe('GET /orders/:id', () => { it('reads an order', () => {}); });\n",
};

// ------------------------------------------------------------------ helpers

const edit = (files, rel, from, to) => {
  if (!files[rel]?.includes(from)) throw new Error(`mutation setup: "${from}" not found in ${rel}`);
  files[rel] = files[rel].replace(from, to);
};

// Domain services and use cases get a stub unit spec unless the scenario names that spec (null removes it).
const CORE_IMPLEMENTATION = /(?:\/libs\/acme\/domains\/[^/]+\/src\/.+(?<!\.interface)\.service|(?<!\.interface)\.use-case)\.ts$/;
const UNIT_SPEC_STUB = "describe('unit', () => { it('covers a behavior', () => {}); });\n";
function withUnitSpecs(files) {
  const out = { ...files };
  for (const [rel, content] of Object.entries(files)) {
    const spec = rel.replace(/\.ts$/, '.spec.ts');
    if (content !== null && CORE_IMPLEMENTATION.test(rel) && !(spec in files)) out[spec] = UNIT_SPEC_STUB;
  }
  return out;
}

function writeFixture(dir, rawFiles, configPatch = {}) {
  const files = withUnitSpecs(rawFiles);
  rmSync(dir, { recursive: true, force: true });
  for (const [rel, content] of Object.entries(files)) {
    if (content === null) continue;
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  const configDir = path.join(dir, 'tools/architecture');
  mkdirSync(configDir, { recursive: true });
  const config = JSON.parse(readFileSync(PROFILE_CONFIG, 'utf8'));
  config.typescript = TYPESCRIPT;
  config.projects = [{ ...config.projects[0], root: B }];
  Object.assign(config, configPatch);
  writeFileSync(path.join(configDir, 'architecture.config.json'), JSON.stringify(config, null, 2));
  return path.join(configDir, 'architecture.config.json');
}

function run(configPath, extra = []) {
  const r = spawnSync(process.execPath, [CHECKER, '--config', configPath, '--json', ...extra], { encoding: 'utf8' });
  let json = null;
  try {
    json = JSON.parse(r.stdout);
  } catch {
    // not JSON
  }
  return { status: r.status, json, stdout: r.stdout, stderr: r.stderr };
}

const root = mkdtempSync(path.join(os.tmpdir(), 'arch-selftest-'));
let failures = 0;
let passes = 0;
function expectRules(name, files, expected, { messageIncludes, configPatch } = {}) {
  const dir = path.join(root, name.replace(/[^a-z0-9]+/gi, '-'));
  const config = writeFixture(dir, files, configPatch);
  const r = run(config, ['--no-baseline']);
  if (!r.json) {
    failures++;
    console.log(`FAIL ${name}: no JSON (exit ${r.status})\n${r.stderr}${r.stdout}`);
    return;
  }
  const got = [...new Set(r.json.violations.map((v) => v.rule))].sort();
  const want = [...expected].sort();
  const sameRules = JSON.stringify(got) === JSON.stringify(want);
  const errors = r.json.violations.filter((v) => v.severity === 'error').length;
  const statusOk = r.status === (errors ? 1 : 0);
  const textOk = !messageIncludes || r.json.violations.some((v) => v.message.includes(messageIncludes));
  if (sameRules && statusOk && textOk) {
    passes++;
    console.log(`ok   ${name}${got.length ? `  [${got.join(', ')}]` : ''}`);
  } else {
    failures++;
    console.log(`FAIL ${name}\n     want [${want.join(', ')}], got [${got.join(', ')}], exit ${r.status}${textOk ? '' : `, no message containing "${messageIncludes}"`}`);
    for (const v of r.json.violations) console.log(`     - ${v.rule} ${v.file}:${v.line} ${v.message}`);
  }
}
const mutate = (fn) => {
  const files = { ...CLEAN };
  fn(files);
  return files;
};

// ------------------------------------------------------------------ scenarios

const walletModule = dom('wallet', 'wallet.module.ts');
const walletIface = dom('wallet', 'services/wallet.interface.service.ts');
const walletService = dom('wallet', 'services/wallet.service.ts');
const orderModule = dom('order', 'order.module.ts');
const invoiceService = dom('invoice-matching', 'services/invoice-matching.service.ts');
const invoiceRepository = dom('invoice-matching', 'repositories/invoice-matching.repository.ts');
const useCase = uc('create-order', 'use-case/create-order.use-case.ts');
const appService = app('acme-app', 'modules/acme-order/acme-order.service.ts');
const appController = app('acme-app', 'modules/acme-order/acme-order.controller.ts');
const adminController = app('admin', 'modules/admin-orders/admin-orders.controller.ts');
const walletCtor = '    @Inject(IWalletRepository) private readonly walletRepository: IWalletRepository,\n';
const useCaseWalletDep = '    @Inject(IWalletService) private readonly walletService: IWalletService,\n';

// Several old violations in one domain, as an existing project has them before its first baseline.
const LEGACY_EXAMPLE = mutate((f) => {
  edit(f, orderModule, "from '@acme-lib/label-printer-client'", "from '../../label-printer-client/src'");
  edit(f, orderModule, 'exports: [IOrderService]', 'exports: [{ provide: IOrderService, useClass: OrderService }]');
  edit(f, walletIface, "import { IUnitOfWork } from '@common/unit-of-work';", "import { IUnitOfWork } from '@common/unit-of-work';\nimport { DeepPartial } from 'typeorm';\nimport { ADMIN_ROLES } from '../../../../../../apps/admin/src/common';\nexport type Patch = DeepPartial<{ role: (typeof ADMIN_ROLES)[number] }>;");
});

expectRules('clean fixture passes', CLEAN, []);
expectRules('several old violations in one domain', LEGACY_EXAMPLE,
  ['imports/layer-direction', 'imports/cross-lib-relative', 'di/export-token', 'hex/orm-imports'],
  { messageIncludes: "'@acme-lib/label-printer-client'" });

// Dependency injection
expectRules('token missing', mutate((f) => edit(f, walletIface, "export const IWalletService = Symbol('IWalletService');", '')), ['di/interface-token-pair']);
expectRules('token uses Symbol.for', mutate((f) => edit(f, walletIface, "Symbol('IWalletService')", "Symbol.for('IWalletService')")), ['di/interface-token-pair']);
expectRules('token description differs', mutate((f) => edit(f, walletIface, "Symbol('IWalletService')", "Symbol('WalletService')")), ['di/interface-token-pair']);
expectRules('token without interface', mutate((f) => {
  f[dom('wallet', 'services/extra.ts')] = "export const IExtraService = Symbol('IExtraService');\n";
}), ['di/interface-token-pair']);
expectRules('class without implements', mutate((f) => edit(f, walletService, ' implements IWalletService', '')), ['di/implements-interface', 'di/provider-implements']);
expectRules('bare provider', mutate((f) => edit(f, walletModule, '{ provide: IWalletService, useClass: WalletService }', 'WalletService')), ['di/provider-token']);
expectRules('class used as token', mutate((f) => edit(f, walletModule, '{ provide: IWalletService, useClass: WalletService }', '{ provide: WalletService, useClass: WalletService }')), ['di/provider-token']);
expectRules('string token', mutate((f) => edit(f, walletModule, '{ provide: IWalletService, useClass: WalletService }', "{ provide: 'WALLET_SERVICE', useClass: WalletService }")), ['di/provider-token']);
expectRules('providers from a local array', mutate((f) => {
  edit(f, walletModule, '@Module({', 'const PROVIDERS = [WalletService];\n\n@Module({');
  edit(f, walletModule, '{ provide: IWalletService, useClass: WalletService },', '...PROVIDERS,');
}), ['di/provider-token']);
expectRules('token bound to the wrong class', mutate((f) => edit(f, orderModule, '{ provide: IOrderService, useClass: OrderService }', '{ provide: IOrderService, useClass: OrderRepository }')), ['di/provider-implements']);
expectRules('missing @Inject on an interface', mutate((f) => edit(f, useCase, '@Inject(IWalletService) private', 'private')), ['di/inject-by-token']);
expectRules('concrete class injected', mutate((f) => {
  edit(f, useCase, "import { IWalletService } from '@acme-lib/wallet';", "import { WalletService } from '@acme-lib/wallet/services/wallet.service';");
  edit(f, useCase, '@Inject(IWalletService) private readonly walletService: IWalletService', 'private readonly walletService: WalletService');
}), ['di/inject-by-token', 'imports/domain-internals']);
expectRules('token and type differ', mutate((f) => edit(f, useCase, 'private readonly walletService: IWalletService', 'private readonly walletService: IOrderService')), ['di/inject-by-token']);
expectRules('@Inject(forwardRef(() => IX)) is accepted', mutate((f) => {
  edit(f, useCase, "import { Inject, Injectable } from '@nestjs/common';", "import { forwardRef, Inject, Injectable } from '@nestjs/common';");
  edit(f, useCase, '@Inject(IWalletService)', '@Inject(forwardRef(() => IWalletService))');
}), []);
expectRules('exports the concrete class', mutate((f) => edit(f, walletModule, 'exports: [IWalletService]', 'exports: [WalletService]')), ['di/export-concrete']);
expectRules('exports a provider object', mutate((f) => edit(f, walletModule, 'exports: [IWalletService]', 'exports: [{ provide: IWalletService, useClass: WalletService }]')), ['di/export-token']);
expectRules('a common class allowed by allowConcrete', mutate((f) => {
  edit(f, walletService, "import { Inject, Injectable } from '@nestjs/common';", "import { Inject, Injectable } from '@nestjs/common';\nimport { LoggerService } from '@common/logger/logger.service';");
  edit(f, walletService, walletCtor, `${walletCtor}    private readonly logger: LoggerService,\n`);
}), [], { configPatch: { allowConcrete: ['LoggerService'] } });
expectRules('the same class without allowConcrete', mutate((f) => {
  edit(f, walletService, "import { Inject, Injectable } from '@nestjs/common';", "import { Inject, Injectable } from '@nestjs/common';\nimport { LoggerService } from '@common/logger/logger.service';");
  edit(f, walletService, walletCtor, `${walletCtor}    private readonly logger: LoggerService,\n`);
}), ['di/inject-by-token', 'imports/domain-internals']);

// App services
expectRules('app service injected by another app service', mutate((f) => {
  f[app('acme-app', 'modules/acme-order/acme-order-stats.service.ts')] = `import { Injectable } from '@nestjs/common';
import { AcmeOrderService } from './acme-order.service';

@Injectable()
export class AcmeOrderStatsService {
  public constructor(private readonly acmeOrderService: AcmeOrderService) {}
}
`;
}), ['di/inject-by-token']);
expectRules("controller injects another feature's app service", mutate((f) => {
  f[app('acme-app', 'modules/acme-stats/acme-stats.module.ts')] = "import { Module } from '@nestjs/common';\nimport { AcmeStatsController } from './acme-stats.controller';\n\n@Module({ controllers: [AcmeStatsController] })\nexport class AcmeStatsModule {}\n";
  f[app('acme-app', 'modules/acme-stats/acme-stats.e2e-spec.ts')] = "describe('stats', () => { it('works', () => {}); });\n";
  f[app('acme-app', 'modules/acme-stats/acme-stats.controller.ts')] = `import { Controller } from '@nestjs/common';
import { AcmeOrderService } from '../acme-order/acme-order.service';

@Controller('stats')
export class AcmeStatsController {
  public constructor(private readonly acmeOrderService: AcmeOrderService) {}
}
`;
}), ['di/inject-by-token']);
expectRules('app services by class turned off', CLEAN, ['di/implements-interface', 'di/inject-by-token', 'di/provider-token'], { configPatch: { appServicesByClass: false } });
expectRules('app service injects a domain repository', mutate((f) => {
  edit(f, appService, "import { IOrderService } from '@acme-lib/order';", "import { IOrderService } from '@acme-lib/order';\nimport { IOrderRepository } from '@acme-lib/order/repositories/order.interface.repository';");
  edit(f, appService, '@Inject(IOrderService) private readonly orderService: IOrderService,', '@Inject(IOrderService) private readonly orderService: IOrderService,\n    @Inject(IOrderRepository) private readonly orderRepository: IOrderRepository,');
}), ['hex/repository-ownership']);

// Placement and modules
expectRules('repository in an app', mutate((f) => {
  f[app('admin', 'modules/admin-orders/admin-audit.interface.repository.ts')] = "export interface IAdminAuditRepository { log(): void }\nexport const IAdminAuditRepository = Symbol('IAdminAuditRepository');\n";
  f[app('admin', 'modules/admin-orders/admin-audit.repository.ts')] = `import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditLogEntity } from '@admin-lib/entities/audit-log.entity';
import { IAdminAuditRepository } from './admin-audit.interface.repository';

@Injectable()
export class AdminAuditRepository implements IAdminAuditRepository {
  public constructor(@InjectRepository(AuditLogEntity) private readonly repository: Repository<AuditLogEntity>) {}
  public log(): void {}
}
`;
}), ['hex/layer-placement', 'hex/orm-in-repositories']);
expectRules('use case in a domain lib', mutate((f) => {
  f[dom('order', 'use-cases/refund.interface.use-case.ts')] = "export interface IRefundService { execute(): void }\nexport const IRefundService = Symbol('IRefundService');\n";
  f[dom('order', 'use-cases/refund.use-case.ts')] = `import { Inject, Injectable } from '@nestjs/common';
import { IWalletService } from '@acme-lib/wallet';
import { IOrderService } from '../services/order.interface.service';
import { IRefundService } from './refund.interface.use-case';

@Injectable()
export class RefundService implements IRefundService {
  public constructor(
    @Inject(IOrderService) private readonly orderService: IOrderService,
    @Inject(IWalletService) private readonly walletService: IWalletService,
  ) {}
  public execute(): void {}
}
`;
}), ['hex/layer-placement']);
expectRules('controller in a lib', mutate((f) => {
  f[dom('order', 'order-lib.controller.ts')] = "import { Controller, Inject } from '@nestjs/common';\nimport { IOrderService } from './services/order.interface.service';\n\n@Controller('x')\nexport class OrderLibController {\n  public constructor(@Inject(IOrderService) private readonly orderService: IOrderService) {}\n}\n";
}), ['hex/layer-placement']);
expectRules('domain without module', mutate((f) => {
  f[walletModule] = null;
  edit(f, dom('wallet', 'index.ts'), "export * from './wallet.module';\n", '');
}), ['hex/domain-module']);
expectRules('use-case lib without module', mutate((f) => {
  f[uc('create-order', 'create-order.module.ts')] = null;
  edit(f, uc('create-order', 'index.ts'), "export * from './create-order.module';\n", '');
}), ['hex/domain-module']);
expectRules('domain module exports its repository', mutate((f) => edit(f, orderModule, 'exports: [IOrderService]', 'exports: [IOrderService, IOrderRepository]')), ['hex/module-exports']);
expectRules('domain service without BaseService', mutate((f) => {
  edit(f, walletService, 'extends BaseService<WalletType, WalletOrmRelation> ', '');
  edit(f, walletService, '    super(walletRepository);\n', '');
}), ['conv/base-class']);
expectRules('repository without BaseRepository', mutate((f) => {
  edit(f, invoiceRepository, 'extends BaseRepository<InvoiceMatchingEntity, InvoiceMatchingType, InvoiceMatchingOrmRelation> ', '');
  edit(f, invoiceRepository, '    super(repository);\n', '');
}), ['conv/base-class']);
expectRules('controller without e2e spec', mutate((f) => {
  f[app('acme-app', 'modules/acme-order/acme-order.e2e-spec.ts')] = null;
}), ['tests/controller-e2e-spec']);

// Unit specs: mandatory for the core only (domain services, use cases, libs/common security code)
const walletSpec = dom('wallet', 'services/wallet.service.spec.ts');
expectRules('domain service without a unit spec', mutate((f) => { f[walletSpec] = null; }), ['tests/core-unit-spec'], { messageIncludes: 'wallet.service.spec.ts' });
expectRules('use case without a unit spec', mutate((f) => { f[uc('create-order', 'use-case/create-order.use-case.spec.ts')] = null; }), ['tests/core-unit-spec']);
expectRules('use case in an app without a unit spec', mutate((f) => { f[app('acme-app', 'modules/use-cases/onboarding/onboarding.use-case.spec.ts')] = null; }), ['tests/core-unit-spec']);
expectRules('security code in libs/common without a unit spec', mutate((f) => { f[common('auth', 'request-origin.spec.ts')] = null; }), ['tests/core-unit-spec'],
  { messageIncludes: 'request-origin.spec.ts' });
expectRules('guard in libs/common without a unit spec', mutate((f) => { f[common('auth', 'jwt-auth.guard.spec.ts')] = null; }), ['tests/core-unit-spec']);
expectRules('a unit spec in __tests__ counts', mutate((f) => {
  f[walletSpec] = null;
  f[dom('wallet', 'services/__tests__/wallet.service.spec.ts')] = UNIT_SPEC_STUB;
}), []);
expectRules('a unit spec per topic counts', mutate((f) => {
  f[walletSpec] = null;
  f[dom('wallet', 'services/wallet.service.credit.spec.ts')] = UNIT_SPEC_STUB;
}), []);
expectRules('an e2e spec is not a unit spec', mutate((f) => {
  f[walletSpec] = null;
  f[dom('wallet', 'services/wallet.service.e2e-spec.ts')] = UNIT_SPEC_STUB;
}), ['tests/core-unit-spec']);

// SQL text built from values
const invoiceRepositoryFile = dom('invoice-matching', 'repositories/invoice-matching.repository.ts');
expectRules('a value pasted into SQL text', mutate((f) => edit(f, invoiceRepositoryFile,
  ".where(`${alias}.externalId ILIKE :term`, { term: `%${term}%` })", ".where(`${alias}.externalId ILIKE '%${term}%'`)")),
['sql/raw-interpolation'], { messageIncludes: '`term` is pasted into the SQL text of .where()' });
expectRules('a raw query built by concatenation', mutate((f) => edit(f, invoiceRepositoryFile,
  "this.repository.query('SELECT * FROM invoice_matching WHERE external_id = $1', [externalId])",
  "this.repository.query('SELECT * FROM invoice_matching WHERE external_id = ' + externalId)")), ['sql/raw-interpolation']);
expectRules('a sort column taken from the request', mutate((f) => edit(f, invoiceRepositoryFile, ".orderBy(columns[sort], 'ASC')", ".orderBy(`${alias}.${sort}`, 'ASC')")),
  ['sql/raw-interpolation']);
expectRules('SQL built in a variable before the call', mutate((f) => edit(f, invoiceRepositoryFile,
  'const countSql: string = `SELECT COUNT(*) FROM ${TABLE_NAME} WHERE status = $1`;', "const countSql: string = `SELECT COUNT(*) FROM ${TABLE_NAME} WHERE status = '${status}'`;")),
['sql/raw-interpolation'], { messageIncludes: '`status` is pasted into the SQL text of countSql' });
expectRules('a SOQL statement built outside a query call', mutate((f) => edit(f, invoiceRepositoryFile,
  'const countSql: string =', "const text: string = `SELECT Id FROM Account WHERE Name = '${status}'`;\n    void text;\n    const countSql: string =")),
['sql/raw-interpolation'], { messageIncludes: 'a statement' });
expectRules('a Raw condition with an outside value', mutate((f) => edit(f, invoiceRepositoryFile, 'Raw((a) => `${a} > :min`, { min })', 'Raw((a) => `${a} > ${min}`)')),
  ['sql/raw-interpolation']);

// Dependencies between layers
expectRules('controller injects a repository', mutate((f) => {
  edit(f, adminController, "import { AdminOrdersService } from './admin-orders.service';", "import { AdminOrdersService } from './admin-orders.service';\nimport { IOrderRepository } from '@acme-lib/order/repositories/order.interface.repository';");
  edit(f, adminController, 'public constructor(private readonly adminOrdersService: AdminOrdersService) {}', 'public constructor(\n    private readonly adminOrdersService: AdminOrdersService,\n    @Inject(IOrderRepository) private readonly orderRepository: IOrderRepository,\n  ) {}');
  edit(f, adminController, "import { Controller, Get, HttpException, Param } from '@nestjs/common';", "import { Controller, Get, HttpException, Inject, Param } from '@nestjs/common';");
}), ['hex/controller-dependencies']);
expectRules('controller injects the ORM', mutate((f) => {
  edit(f, adminController, "import { AdminOrdersService } from './admin-orders.service';", "import { AdminOrdersService } from './admin-orders.service';\nimport { InjectRepository } from '@nestjs/typeorm';\nimport { Repository } from 'typeorm';\nimport { OrderEntity } from '@acme-lib/entities/order.entity';");
  edit(f, adminController, 'public constructor(private readonly adminOrdersService: AdminOrdersService) {}', 'public constructor(\n    private readonly adminOrdersService: AdminOrdersService,\n    @InjectRepository(OrderEntity) private readonly repository: Repository<OrderEntity>,\n  ) {}');
}), ['hex/controller-dependencies', 'hex/orm-imports']);
expectRules('use case named ...Service injects a repository', mutate((f) => {
  edit(f, useCase, "import { IOrderService } from '@acme-lib/order';", "import { IOrderService } from '@acme-lib/order';\nimport { IOrderRepository } from '@acme-lib/order/repositories/order.interface.repository';");
  edit(f, useCase, useCaseWalletDep, `${useCaseWalletDep}    @Inject(IOrderRepository) private readonly orderRepository: IOrderRepository,\n`);
}), ['hex/use-case-dependencies']);
expectRules('use case with one domain service', mutate((f) => edit(f, useCase, useCaseWalletDep, '')), ['hex/thin-use-case']);
expectRules('a package class is not a service', mutate((f) => {
  edit(f, useCase, "import { Inject, Injectable } from '@nestjs/common';", "import { Inject, Injectable } from '@nestjs/common';\nimport { ConfigService } from '@nestjs/config';");
  edit(f, useCase, useCaseWalletDep, '    private readonly configService: ConfigService,\n');
}), ['hex/thin-use-case']);
expectRules('service uses two other domains', mutate((f) => {
  edit(f, invoiceService, "import { IOrderService } from '@acme-lib/order';", "import { IOrderService } from '@acme-lib/order';\nimport { IWalletService } from '@acme-lib/wallet';");
  edit(f, invoiceService, '    @Inject(IOrderService) private readonly orderService: IOrderService,\n', '    @Inject(IOrderService) private readonly orderService: IOrderService,\n    @Inject(IWalletService) private readonly walletService: IWalletService,\n');
}), ['hex/service-dependencies']);
expectRules('service uses a client lib and a common service: allowed', mutate((f) => {
  edit(f, invoiceService, "import { IOrderService } from '@acme-lib/order';", "import { IOrderService } from '@acme-lib/order';\nimport { ILabelPrinterClient } from '@acme-lib/label-printer-client';\nimport { ILoggerService } from '@common/logger';");
  edit(f, invoiceService, '    @Inject(IOrderService) private readonly orderService: IOrderService,\n', '    @Inject(IOrderService) private readonly orderService: IOrderService,\n    @Inject(ILabelPrinterClient) private readonly pdf: ILabelPrinterClient,\n    @Inject(ILoggerService) private readonly logger: ILoggerService,\n');
}), []);
expectRules("a client lib's port named ...Service is still a client: allowed", mutate((f) => {
  f[dom('label-printer-client', 'printer-status.interface.service.ts')] = "export interface IPrinterStatusService {\n  ready(): Promise<boolean>;\n}\nexport const IPrinterStatusService = Symbol('IPrinterStatusService');\n";
  edit(f, invoiceService, "import { IOrderService } from '@acme-lib/order';", "import { IOrderService } from '@acme-lib/order';\nimport { IPrinterStatusService } from '@acme-lib/label-printer-client/printer-status.interface.service';");
  edit(f, invoiceService, '    @Inject(IOrderService) private readonly orderService: IOrderService,\n', '    @Inject(IOrderService) private readonly orderService: IOrderService,\n    @Inject(IPrinterStatusService) private readonly printer: IPrinterStatusService,\n');
}), []);
expectRules('domain service depends on a use-case port named ...Service', mutate((f) => {
  edit(f, walletService, "import { Inject, Injectable } from '@nestjs/common';", "import { Inject, Injectable } from '@nestjs/common';\nimport { ICreateOrderService } from '@acme-lib/create-order';");
  edit(f, walletService, walletCtor, `${walletCtor}    @Inject(ICreateOrderService) private readonly createOrder: ICreateOrderService,\n`);
}), ['hex/service-dependencies', 'imports/layer-direction']);
expectRules("another domain's repository", mutate((f) => {
  edit(f, invoiceService, "import { IOrderService } from '@acme-lib/order';", "import { IOrderService } from '@acme-lib/order';\nimport { IOrderRepository } from '@acme-lib/order/repositories/order.interface.repository';");
  edit(f, invoiceService, '    @Inject(IOrderService) private readonly orderService: IOrderService,\n', '    @Inject(IOrderService) private readonly orderService: IOrderService,\n    @Inject(IOrderRepository) private readonly orderRepository: IOrderRepository,\n');
}), ['hex/repository-ownership']);
expectRules('ORM in a service', mutate((f) => {
  edit(f, walletService, "import { Inject, Injectable } from '@nestjs/common';", "import { Inject, Injectable } from '@nestjs/common';\nimport { InjectRepository } from '@nestjs/typeorm';\nimport { Repository } from 'typeorm';\nimport { WalletEntity } from '@acme-lib/entities/wallet.entity';");
  edit(f, walletService, walletCtor, `${walletCtor}    @InjectRepository(WalletEntity) private readonly repository: Repository<WalletEntity>,\n`);
}), ['hex/orm-in-repositories', 'hex/orm-imports']);
expectRules('DataSource in a service', mutate((f) => {
  edit(f, walletService, "import { Inject, Injectable } from '@nestjs/common';", "import { Inject, Injectable } from '@nestjs/common';\nimport { DataSource } from 'typeorm';");
  edit(f, walletService, walletCtor, `${walletCtor}    private readonly dataSource: DataSource,\n`);
}), ['hex/orm-in-repositories', 'hex/orm-imports']);
expectRules('second repository for one entity', mutate((f) => {
  f[dom('invoice-matching', 'repositories/order-match.interface.repository.ts')] = "export interface IOrderMatchRepository { find(): void }\nexport const IOrderMatchRepository = Symbol('IOrderMatchRepository');\n";
  f[dom('invoice-matching', 'repositories/order-match.repository.ts')] = `import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BaseRepository } from '@common/core/repositories/base.repository';
import { OrderEntity, OrderType } from '@acme-lib/entities/order.entity';
import { IOrderMatchRepository } from './order-match.interface.repository';

@Injectable()
export class OrderMatchRepository extends BaseRepository<OrderEntity, OrderType, object> implements IOrderMatchRepository {
  public constructor(@InjectRepository(OrderEntity) repository: Repository<OrderEntity>) {
    super(repository);
  }
  public find(): void {}
}
`;
}), ['hex/unique-repository']);
expectRules('two Mongoose repositories, each with its own model: allowed', mutate((f) => {
  for (const [name, Pascal] of [['wallet', 'Wallet'], ['invoice-matching', 'InvoiceMatching']]) {
    const file = dom(name, `repositories/${name}.repository.ts`);
    edit(f, file, "import { InjectRepository } from '@nestjs/typeorm';", "import { InjectModel } from '@nestjs/mongoose';");
    edit(f, file, `@InjectRepository(${Pascal}Entity`, `@InjectModel(${Pascal}Entity.name`);
  }
}), []);
expectRules('token declared twice', mutate((f) => {
  f[dom('invoice-matching', 'services/order.interface.service.ts')] = "export interface IOrderService { x(): void }\nexport const IOrderService = Symbol('IOrderService');\n";
}), ['hex/unique-names']);
expectRules('two apps each define a use case with the same name: allowed', mutate((f) => {
  f[app('admin', 'modules/use-cases/onboarding/onboarding.interface.use-case.ts')] = CLEAN[app('acme-app', 'modules/use-cases/onboarding/onboarding.interface.use-case.ts')];
  f[app('admin', 'modules/use-cases/onboarding/onboarding.use-case.ts')] = CLEAN[app('acme-app', 'modules/use-cases/onboarding/onboarding.use-case.ts')];
  f[app('admin', 'modules/use-cases/onboarding/onboarding.module.ts')] = CLEAN[app('acme-app', 'modules/use-cases/onboarding/onboarding.module.ts')];
}), []);
expectRules('ORM type in a service contract', mutate((f) => {
  edit(f, walletIface, "import { ServiceResponse } from '@common/types/service-response.type';", "import { ServiceResponse } from '@common/types/service-response.type';\nimport { DeepPartial } from 'typeorm';");
}), ['hex/orm-imports']);

// Imports
expectRules('lib imports an app', mutate((f) => {
  edit(f, app('admin', 'common/index.ts'), "export const ADMIN_ROLES = ['owner', 'viewer'] as const;", "export const ADMIN_ROLES = ['owner', 'viewer'] as const;\nexport interface PaginatedResult<T> { items: T[]; total: number }");
  edit(f, walletIface, "import { ServiceResponse } from '@common/types/service-response.type';", "import { ServiceResponse } from '@common/types/service-response.type';\nimport { PaginatedResult } from '../../../../../../apps/admin/src/common';\nexport type Page = PaginatedResult<number>;");
}), ['imports/layer-direction']);
expectRules('common imports acme', mutate((f) => {
  f[common('types', 'order-view.ts')] = "import { OrderType } from '@acme-lib/entities/order.entity';\nexport type OrderView = OrderType;\n";
}), ['imports/layer-direction']);
expectRules('entities import a domain', mutate((f) => {
  f[lib('entities', 'order-view.ts')] = "import { IOrderService } from '@acme-lib/order';\nexport type OrderPort = IOrderService;\n";
}), ['imports/layer-direction']);
expectRules('use-case lib imports an app', mutate((f) => {
  edit(f, uc('create-order', 'types/create-order.input.ts'), 'export type', "import { ADMIN_ROLES } from '../../../../../../apps/admin/src/common';\nexport const ROLES = ADMIN_ROLES;\nexport type");
}), ['imports/layer-direction']);
expectRules('app imports another app', mutate((f) => {
  edit(f, appService, "import { IOrderService } from '@acme-lib/order';", "import { IOrderService } from '@acme-lib/order';\nimport { ADMIN_ROLES } from '../../../../admin/src/common';\nexport const ROLES = ADMIN_ROLES;");
}), ['imports/layer-direction']);
expectRules('relative import across libs', mutate((f) => edit(f, orderModule, "from '@acme-lib/label-printer-client'", "from '../../label-printer-client/src'")),
  ['imports/cross-lib-relative'], { messageIncludes: "'@acme-lib/label-printer-client'" });
expectRules("another lib's implementation file", mutate((f) => {
  edit(f, appService, "import { IOrderService } from '@acme-lib/order';", "import { IOrderService } from '@acme-lib/order';\nimport { OrderService } from '@acme-lib/order/services/order.service';\nexport const KEEP = OrderService;");
}), ['imports/domain-internals']);
expectRules('implementation reached through a barrel', mutate((f) => {
  edit(f, dom('order', 'index.ts'), "export * from './order.module';", "export * from './order.module';\nexport * from './services/order.service';");
  edit(f, appService, "import { IOrderService } from '@acme-lib/order';", "import { OrderService, IOrderService } from '@acme-lib/order';\nexport const KEEP = OrderService;");
}), ['imports/domain-internals']);

// Baseline: known violations pass, new ones fail, counts matter.
{
  const dir = path.join(root, 'baseline');
  const config = writeFixture(dir, { ...LEGACY_EXAMPLE });
  const update = spawnSync(process.execPath, [CHECKER, '--config', config, '--update-baseline'], { encoding: 'utf8' });
  const afterUpdate = run(config);
  const files = { ...LEGACY_EXAMPLE };
  edit(files, walletModule, '{ provide: IWalletService, useClass: WalletService }', 'WalletService');
  writeFileSync(path.join(dir, walletModule), files[walletModule]);
  const afterNew = run(config);
  const ok = update.status === 0 && existsSync(path.join(dir, 'tools/architecture/architecture.baseline.json')) &&
    afterUpdate.status === 0 && afterUpdate.json.newErrors === 0 && afterUpdate.json.baselined === 4 &&
    afterNew.status === 1 && afterNew.json.newErrors === 1 && afterNew.json.violations[0].rule === 'di/provider-token';
  writeFileSync(path.join(dir, orderModule), CLEAN[orderModule]);
  writeFileSync(path.join(dir, walletModule), CLEAN[walletModule]);
  const afterFix = run(config);
  const okFix = afterFix.status === 0 && afterFix.json.staleBaselineEntries === 2;
  if (ok && okFix) {
    passes++;
    console.log('ok   baseline: known violations pass, a new one fails, fixed ones show as stale');
  } else {
    failures++;
    console.log(`FAIL baseline\n     update ${update.status} ${update.stderr}\n     after update: ${afterUpdate.status} ${JSON.stringify(afterUpdate.json && { e: afterUpdate.json.newErrors, b: afterUpdate.json.baselined })}\n     after new: ${afterNew.status} ${JSON.stringify(afterNew.json?.violations?.map((v) => v.rule))}\n     after fix: ${afterFix.status} ${JSON.stringify(afterFix.json && { e: afterFix.json.newErrors, stale: afterFix.json.staleBaselineEntries })}`);
  }
}

// A core file in the baseline: accepted until the branch touches it (--touched); --only narrows the report.
{
  const dir = path.join(root, 'touched');
  const files = mutate((f) => { f[walletSpec] = null; });
  const config = writeFixture(dir, files);
  spawnSync(process.execPath, [CHECKER, '--config', config, '--update-baseline'], { encoding: 'utf8' });
  const quiet = run(config);
  const touched = run(config, ['--only', 'tests/core-unit-spec', '--touched', path.join(dir, walletService), path.join(dir, appService)]);
  const other = run(config, ['--only', 'tests/core-unit-spec', '--touched', path.join(dir, appService)]);
  const bad = spawnSync(process.execPath, [CHECKER, '--config', config, '--only', 'tests/core-unit-spec', '--update-baseline'], { encoding: 'utf8' });
  const ok = quiet.status === 0 && quiet.json.newErrors === 0 && quiet.json.baselined === 1 &&
    touched.status === 1 && touched.json.newErrors === 1 && touched.json.violations[0].rule === 'tests/core-unit-spec' && touched.json.violations[0].touched === true &&
    other.status === 0 && other.json.newErrors === 0 && other.json.staleBaselineEntries === 0 && other.json.violations.length === 0 &&
    bad.status === 2;
  if (ok) {
    passes++;
    console.log('ok   baselined core file: accepted until the branch touches it; --only narrows the report');
  } else {
    failures++;
    console.log(`FAIL touched\n     quiet ${quiet.status} ${JSON.stringify(quiet.json && { e: quiet.json.newErrors, b: quiet.json.baselined })}\n     touched ${touched.status} ${JSON.stringify(touched.json?.violations)}\n     other ${other.status} ${JSON.stringify(other.json && { e: other.json.newErrors, stale: other.json.staleBaselineEntries })}\n     bad ${bad.status}`);
  }
}

// Options and configs that would hide findings.
function check(name, ok, detail) {
  if (ok) {
    passes++;
    console.log(`ok   ${name}`);
  } else {
    failures++;
    console.log(`FAIL ${name}: ${JSON.stringify(detail)}`);
  }
}

{
  const config = writeFixture(path.join(root, 'skip'), mutate((f) => { f[walletSpec] = null; }));
  const all = run(config, ['--no-baseline']);
  const skipped = run(config, ['--no-baseline', '--skip', 'tests/core-unit-spec']);
  const unknown = run(config, ['--skip', 'no/such-rule']);
  check('--skip leaves a rule out and refuses an unknown one', all.status === 1 && skipped.status === 0 && skipped.json.violations.length === 0 && unknown.status === 2,
    [all.status, skipped.status, unknown.status]);

  const json = JSON.parse(readFileSync(config, 'utf8'));
  json.coreUnitSpecs = { files: ['libs/common/auth/src/**/*.ts'] };
  writeFileSync(config, JSON.stringify(json));
  const partial = run(config);
  check('a "coreUnitSpecs" with only "files" keeps the default classes', partial.status === 1 && partial.json.violations.some((v) => v.file.endsWith('wallet.service.ts')),
    [partial.status, partial.json?.violations]);
  json.projects[0].include = ['no-such-folder/**/*.ts'];
  writeFileSync(config, JSON.stringify(json));
  const nothing = run(config);
  check('an "include" that matches no file exits 2', nothing.status === 2 && /matches its "include"/.test(nothing.stderr), [nothing.status, nothing.stderr]);
}

// Configuration errors exit 2.
{
  const dir = path.join(root, 'bad-config');
  const config = writeFixture(dir, CLEAN);
  const json = JSON.parse(readFileSync(config, 'utf8'));
  json.rules = { 'di/no-such-rule': 'error' };
  writeFileSync(config, JSON.stringify(json));
  const r = run(config);
  unlinkSync(config);
  const missing = run(config);
  if (r.status === 2 && /unknown rule/.test(r.stderr) && missing.status === 2) {
    passes++;
    console.log('ok   configuration errors exit 2');
  } else {
    failures++;
    console.log(`FAIL configuration errors: ${r.status} ${r.stderr} / ${missing.status}`);
  }
}

if (!argv.includes('--keep')) rmSync(root, { recursive: true, force: true });
else console.log(`fixtures kept in ${root}`);
console.log(`\nselftest: ${passes} passed, ${failures} failed (TypeScript from ${TYPESCRIPT})`);
process.exit(failures ? 1 : 0);
