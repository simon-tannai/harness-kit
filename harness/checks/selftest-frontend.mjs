#!/usr/bin/env node
// Self-test of check-frontend.mjs: builds a small fixture of acme-web, admin and marketing-site in a
// temp folder, checks that the clean version passes, then applies one mutation per rule and checks
// that exactly the expected rules fire. Also checks the inventory and the baseline.
//
//   node checks/selftest-frontend.mjs [--typescript <path to a typescript package>] [--keep]

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECKER = path.join(HERE, 'check-frontend.mjs');
// The config the web fixture runs with: a full example of a project's frontend config.
const PROFILE_CONFIG = path.join(HERE, 'fixtures/frontend.config.json');
const argv = process.argv.slice(2);
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);

function findTypeScript() {
  if (opt('--typescript')) return path.resolve(opt('--typescript'));
  const config = JSON.parse(readFileSync(PROFILE_CONFIG, 'utf8'));
  const repoRoot = path.resolve(HERE, config.repoRoot ?? '../..');
  const dirs = [...(config.apps ?? []).map((a) => path.resolve(repoRoot, a.root)), repoRoot, ...(config.typescriptFrom ?? []).map((d) => path.join(repoRoot, d))];
  for (const dir of dirs) {
    for (const name of [config.typescript, 'typescript'].filter(Boolean)) {
      try {
        const req = createRequire(path.join(dir, 'noop.js'));
        if (typeof req(name).createSourceFile === 'function') return path.isAbsolute(name) ? name : path.dirname(req.resolve(`${name}/package.json`));
      } catch {
        // try the next one
      }
    }
    try {
      const cli = createRequire(path.join(createRequire(path.join(dir, 'noop.js')).resolve('@nestjs/cli/package.json')));
      if (typeof cli('typescript').createSourceFile === 'function') return path.dirname(cli.resolve('typescript/package.json'));
    } catch {
      // no @nestjs/cli here
    }
  }
  console.error('selftest-frontend: no TypeScript with the JavaScript API found; pass --typescript <path to the typescript package>');
  process.exit(2);
}
const TYPESCRIPT = findTypeScript();

// ------------------------------------------------------------------ fixture

const W = 'frontends/acme-web';
const ADMIN = 'frontends/admin';
const SITE = 'frontends/marketing-site';
const tsconfig = JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'esnext', moduleResolution: 'bundler', jsx: 'preserve', strict: true, baseUrl: '.', paths: { '@/*': ['./src/*'] } } }, null, 2);

const BUTTON = `import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva('inline-flex min-h-11 items-center justify-center rounded-md text-sm font-medium focus-visible:ring-2', {
  variants: {
    variant: { default: 'bg-primary text-primary-foreground', ghost: 'hover:bg-muted' },
    size: { default: 'h-11 px-4', sm: 'h-9 px-3' },
  },
  defaultVariants: { variant: 'default', size: 'default' },
});

function Button({ className, variant, size, asChild = false, ...props }: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  return <button className={cn(buttonVariants({ variant, size }), className)} data-as-child={asChild} {...props} />;
}

export { Button, buttonVariants };
`;
const INPUT = `import { cn } from '@/lib/utils';

export function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return <input type={type} className={cn('h-11 w-full rounded-md border border-input bg-background px-3 text-base', className)} {...props} />;
}
`;
const UTILS = "export function cn(...inputs: unknown[]): string { return inputs.filter(Boolean).join(' '); }\n";

function app(root, extra) {
  return {
    [`${root}/package.json`]: '{ "private": true }',
    [`${root}/tsconfig.json`]: tsconfig,
    [`${root}/src/lib/utils.ts`]: UTILS,
    [`${root}/src/lib/api-client.ts`]: "export const apiClient = { get: async <T,>(url: string): Promise<T> => ({ url } as T), post: async <T,>(url: string, body: unknown): Promise<T> => ({ url, body } as T) };\n",
    [`${root}/src/lib/errors.ts`]: 'export function isRetryableError(error: unknown): boolean { return Boolean(error); }\n',
    [`${root}/src/lib/query-keys.ts`]: `export const orderKeys = {
  all: ['orders'] as const,
  list: (shopId: string) => ['orders', 'list', shopId] as const,
};
export const sessionKeys = { me: ['session', 'me'] as const };
`,
    [`${root}/src/lib/query-client.ts`]: `import { QueryClient } from '@tanstack/react-query';
import { isRetryableError } from '@/lib/errors';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: (count: number, error: unknown) => count < 2 && isRetryableError(error) },
    mutations: { retry: false },
  },
});
`,
    [`${root}/src/components/ui/button.tsx`]: BUTTON,
    [`${root}/src/components/ui/input.tsx`]: INPUT,
    [`${root}/src/components/ui/loading-boundary.tsx`]: `import { Suspense } from 'react';
import { isRetryableError } from '@/lib/errors';

export function LoadingBoundary({ name, fallback, resetKey, children }: { name: string; fallback: React.ReactNode; resetKey?: string; children: React.ReactNode }) {
  return <Suspense fallback={fallback} key={resetKey ?? name}>{isRetryableError(null) ? null : children}</Suspense>;
}
`,
    [`${root}/src/components/ui/safe-html.tsx`]: `export function SafeHtml({ html }: { html: string }) {
  return <div className="prose max-w-none" dangerouslySetInnerHTML={{ __html: html }} />;
}
`,
    [`${root}/src/hooks/use-session.ts`]: `import { useQuery } from '@tanstack/react-query';
import { sessionKeys } from '@/lib/query-keys';
import { readMe } from '@/services/session';

export function useSession() {
  return useQuery({ queryKey: sessionKeys.me, queryFn: readMe });
}
`,
    [`${root}/src/services/session.ts`]: `import { apiClient } from '@/lib/api-client';

export function readMe(): Promise<{ id: string }> {
  return apiClient.get('/auth/me');
}
`,
    [`${root}/src/services/orders.ts`]: `import { apiClient } from '@/lib/api-client';

export type Order = { id: string; amount: number };
export function readOrders(shopId: string): Promise<Order[]> {
  return apiClient.get(\`/shops/\${shopId}/orders\`);
}
export function createOrder(shopId: string, amount: number): Promise<Order> {
  return apiClient.post(\`/shops/\${shopId}/orders\`, { amount });
}
`,
    [`${root}/src/hooks/use-orders.ts`]: `import { useSuspenseQuery } from '@tanstack/react-query';
import { orderKeys } from '@/lib/query-keys';
import { readOrders } from '@/services/orders';

export function useOrders(shopId: string) {
  return useSuspenseQuery({ queryKey: orderKeys.list(shopId), queryFn: () => readOrders(shopId) });
}
`,
    [`${root}/src/hooks/use-create-order.ts`]: `import { useMutation, useQueryClient } from '@tanstack/react-query';
import { orderKeys } from '@/lib/query-keys';
import { createOrder } from '@/services/orders';

export function useCreateOrder(shopId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (amount: number) => createOrder(shopId, amount),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: orderKeys.all }),
  });
}
`,
    [`${root}/src/components/orders/orders-table-section.tsx`]: `import { Button } from '@/components/ui/button';
import { useOrders } from '@/hooks/use-orders';

export function OrdersTableSection({ shopId }: { shopId: string }) {
  const { data } = useOrders(shopId);
  return (
    <section className="flex flex-col gap-4 md:flex-row md:w-[640px]">
      {data.map((d) => <p key={d.id} className="text-sm text-muted-foreground">{d.amount}</p>)}
      <Button variant="ghost">More</Button>
    </section>
  );
}
`,
    [`${root}/src/components/orders/order-form.tsx`]: `import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCreateOrder } from '@/hooks/use-create-order';

export function OrderForm({ shopId }: { shopId: string }) {
  const order = useCreateOrder(shopId);
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={() => order.mutate(100)}>
      <Input inputMode="decimal" aria-label="Amount" />
      <Button type="submit">Order</Button>
    </form>
  );
}
`,
    [`${root}/src/components/orders/orders-page.tsx`]: `import { LoadingBoundary } from '@/components/ui/loading-boundary';
import { OrderForm } from './order-form';
import { OrdersTableSection } from './orders-table-section';

export function OrdersPage({ shopId }: { shopId: string }) {
  return (
    <div className="space-y-6 px-4 md:px-8">
      <OrderForm shopId={shopId} />
      <LoadingBoundary name="orders.table" fallback={<p className="h-40 animate-pulse bg-muted" />}>
        <OrdersTableSection shopId={shopId} />
      </LoadingBoundary>
    </div>
  );
}
`,
    // A test breaking every rule: ignored.
    [`${root}/src/components/orders/orders-page.test.tsx`]: `import { apiClient } from '@/lib/api-client';
export const x = <button className="max-md:hidden bg-[#ff0000]" style={{ color: '#fff' }} dangerouslySetInnerHTML={{ __html: '' }} />;
export const y = { queryKey: ['inline'], retry: 3, apiClient };
`,
    ...extra,
  };
}

// A native app (Expo Router), configured the way the starter profile does.
const M = 'mobile';
const NATIVE_APP = {
  name: 'mobile',
  root: M,
  platform: 'native',
  include: ['app/**/*.{ts,tsx}', 'src/**/*.{ts,tsx}'],
  layers: [
    { layer: 'route', path: 'app/**' },
    { layer: 'ui', path: 'src/components/ui/**' },
    { layer: 'feature', path: 'src/components/*/**' },
    { layer: 'hook', path: 'src/hooks/**' },
    { layer: 'service', path: 'src/services/**' },
    { layer: 'lib', path: 'src/lib/**' },
    { layer: 'lib', path: 'src/theme/**' },
  ],
  rawElementsAllowedIn: ['src/components/ui/**'],
  rawColorsAllowedIn: ['src/theme/**'],
};
const NATIVE = {
  [`${M}/tsconfig.json`]: tsconfig,
  [`${M}/src/theme/colors.ts`]: "export const colors = { primary: '#1d4ed8', text: '#111827', surface: 'white' } as const;\n",
  [`${M}/src/components/ui/button.tsx`]: `import { Pressable, StyleSheet, Text } from 'react-native';
import { colors } from '@/theme/colors';

export function Button({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.button} hitSlop={8}>
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 44, justifyContent: 'center', backgroundColor: colors.primary },
  label: { color: colors.surface },
});
`,
  [`${M}/src/components/ui/text.tsx`]: `import { Text as NativeText } from 'react-native';
import { colors } from '@/theme/colors';

export function Text({ children }: { children: React.ReactNode }) {
  return <NativeText style={{ color: colors.text }}>{children}</NativeText>;
}
`,
  [`${M}/src/components/orders/order-screen.tsx`]: `import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { useOrders } from '@/hooks/use-orders';
import { colors } from '@/theme/colors';

export function OrderScreen() {
  const { data } = useOrders();
  return (
    <View style={styles.screen}>
      <Text>{data?.length ?? 0}</Text>
      <Button label="Order" onPress={() => undefined} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 16, backgroundColor: colors.surface },
});
`,
  [`${M}/src/hooks/use-orders.ts`]: `import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import { readOrders } from '@/services/orders';

export function useOrders() {
  return useQuery({ queryKey: queryKeys.orders(), queryFn: readOrders });
}
`,
  [`${M}/src/services/orders.ts`]: "export async function readOrders(): Promise<string[]> {\n  return [];\n}\n",
  [`${M}/src/lib/query-keys.ts`]: "export const queryKeys = { orders: () => ['orders'] as const };\n",
  [`${M}/src/lib/session.ts`]: `import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

export async function remember(refreshToken: string, theme: string): Promise<void> {
  await SecureStore.setItemAsync('refresh_token', refreshToken);
  await AsyncStorage.setItem('theme', theme);
}
`,
  [`${M}/app/index.tsx`]: "import { OrderScreen } from '@/components/orders/order-screen';\n\nexport default function Index() {\n  return <OrderScreen />;\n}\n",
};

const CLEAN = {
  ...NATIVE,
  ...app(W, {
    [`${W}/src/app/layout.tsx`]: `import { AppShell } from '@/components/app-shell/app-shell';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><AppShell>{children}</AppShell></body></html>;
}
`,
    [`${W}/src/app/[locale]/layout.tsx`]: `import { setRequestLocale } from 'next-intl/server';

export default async function LocaleLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return children;
}
`,
    [`${W}/src/app/[locale]/[shopId]/orders/page.tsx`]: `import { OrdersRoute } from '@/components/orders/orders-route';

export default function Page() {
  return <OrdersRoute />;
}
`,
    [`${W}/src/components/orders/orders-route.tsx`]: `'use client';
import { useParams } from 'next/navigation';
import { OrdersPage } from './orders-page';

export function OrdersRoute() {
  const { shopId } = useParams<{ shopId: string }>();
  return <OrdersPage shopId={shopId} />;
}
`,
    [`${W}/src/app/[locale]/shop/[slug]/page.tsx`]: `import { headers } from 'next/headers';
import { PublicShopPage } from '@/components/public-shop/public-shop-page';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const shop = await fetch(\`https://api.example.test/public/shops/\${slug}\`).then((r) => r.json());
  return { title: shop.name, other: { ua: (await headers()).get('user-agent') ?? '' } };
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <PublicShopPage slug={slug} />;
}
`,
    [`${W}/src/components/public-shop/public-shop-page.tsx`]: `import { SafeHtml } from '@/components/ui/safe-html';

export function PublicShopPage({ slug }: { slug: string }) {
  return <article className="mx-auto w-full max-w-3xl px-4"><SafeHtml html={slug} /></article>;
}
`,
    [`${W}/src/app/global-error.tsx`]: `'use client';
export default function GlobalError({ reset }: { reset: () => void }) {
  return <html><body><button onClick={reset} style={{ color: '#111111' }}>Try again</button></body></html>;
}
`,
    [`${W}/src/app/opengraph-image.tsx`]: `export default function Image() {
  return <div style={{ background: '#0b0b0b', color: '#ffffff' }}>Acme</div>;
}
`,
    [`${W}/src/components/layout/dashboard-layout.tsx`]: `import { Button } from '@/components/ui/button';
import { useSession } from '@/hooks/use-session';

export function DashboardLayout({ children, title }: { children: React.ReactNode; title?: string }) {
  const session = useSession();
  return (
    <div className="min-h-dvh bg-background">
      <header className="flex items-center justify-between px-4 py-3 md:px-8">{title}{session.data?.id}<Button size="sm">Menu</Button></header>
      <main className="pb-16 md:pb-0">{children}</main>
    </div>
  );
}
`,
    [`${W}/src/components/app-shell/app-shell.tsx`]: `'use client';
import { DashboardLayout } from '@/components/layout/dashboard-layout';
import { LoadingBoundary } from '@/components/ui/loading-boundary';
import { useSession } from '@/hooks/use-session';

export function AppShell({ children }: { children: React.ReactNode }) {
  const session = useSession();
  if (!session.data) return <p className="h-dvh animate-pulse bg-muted" />;
  return <DashboardLayout><LoadingBoundary name="page" fallback={null}>{children}</LoadingBoundary></DashboardLayout>;
}
`,
    [`${W}/src/contexts/shop-context.tsx`]: `import { createContext } from 'react';
export const ShopContext = createContext<string | null>(null);
`,
  }),
  ...app(ADMIN, {
    [`${ADMIN}/src/app/(dashboard)/layout.tsx`]: `'use client';
import { PageLayout } from '@/components/layout/page-layout';

export default function DashboardGroupLayout({ children }: { children: React.ReactNode }) {
  return <PageLayout title="Admin">{children}</PageLayout>;
}
`,
    [`${ADMIN}/src/app/(dashboard)/orders/page.tsx`]: `'use client';
import { OrdersPage } from '@/components/orders/orders-page';

export default function Page() {
  return <OrdersPage shopId="all" />;
}
`,
    [`${ADMIN}/src/components/layout/page-layout.tsx`]: `export function PageLayout({ title, actions, children }: { title: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return <section className="flex flex-col gap-4 p-4 lg:p-6"><h1 className="text-xl font-semibold">{title}</h1>{actions}{children}</section>;
}
`,
    [`${ADMIN}/src/components/ui/status-badge.tsx`]: `import { cn } from '@/lib/utils';

export function StatusBadge({ label, semantic }: { label: string; semantic: 'success' | 'warning' | 'danger' }) {
  return <span className={cn('rounded-full px-2 py-0.5 text-xs tabular-nums', semantic === 'success' && 'bg-success text-success-foreground')}>{label}</span>;
}
`,
  }),
  // The public website renders on the server: fetching there is fine.
  [`${SITE}/package.json`]: '{ "private": true }',
  [`${SITE}/tsconfig.json`]: tsconfig,
  [`${SITE}/src/app/page.tsx`]: `export default async function Home() {
  const posts = await fetch('https://cms.example.test/posts').then((r) => r.json());
  return <main className="px-4 md:px-12">{posts.length}</main>;
}
`,
  // ... and a page may load data through a service (its own allowedImports in the config).
  [`${SITE}/src/services/news.ts`]: `export async function readNews(): Promise<string[]> {
  return fetch('https://cms.example.test/news').then((r) => r.json());
}
`,
  [`${SITE}/src/app/news/page.tsx`]: `import { readNews } from '@/services/news';

export default async function News() {
  const news = await readNews();
  return <ul className="flex flex-col gap-4">{news.map((n) => <li key={n}>{n}</li>)}</ul>;
}
`,
};

// ------------------------------------------------------------------ helpers

const edit = (files, rel, from, to) => {
  if (!files[rel]?.includes(from)) throw new Error(`mutation setup: "${from}" not found in ${rel}`);
  files[rel] = files[rel].replace(from, to);
};
function writeFixture(dir, files, configPatch = {}) {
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
  config.apps.push(NATIVE_APP);
  Object.assign(config, configPatch);
  writeFileSync(path.join(configDir, 'frontend.config.json'), JSON.stringify(config, null, 2));
  return path.join(configDir, 'frontend.config.json');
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

const root = mkdtempSync(path.join(os.tmpdir(), 'fe-selftest-'));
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
  const errors = r.json.violations.filter((v) => v.severity === 'error').length;
  const ok = JSON.stringify(got) === JSON.stringify(want) && r.status === (errors ? 1 : 0) &&
    (!messageIncludes || r.json.violations.some((v) => v.message.includes(messageIncludes)));
  if (ok) {
    passes++;
    console.log(`ok   ${name}${got.length ? `  [${got.join(', ')}]` : ''}`);
  } else {
    failures++;
    console.log(`FAIL ${name}\n     want [${want.join(', ')}], got [${got.join(', ')}], exit ${r.status}`);
    for (const v of r.json.violations) console.log(`     - ${v.rule} ${v.file}:${v.line} ${v.message}`);
  }
}
const mutate = (fn) => {
  const files = { ...CLEAN };
  fn(files);
  return files;
};

// ------------------------------------------------------------------ scenarios

const wPage = `${W}/src/app/[locale]/[shopId]/orders/page.tsx`;
const wTable = `${W}/src/components/orders/orders-table-section.tsx`;
const wForm = `${W}/src/components/orders/order-form.tsx`;
const wHook = `${W}/src/hooks/use-orders.ts`;
const wMutation = `${W}/src/hooks/use-create-order.ts`;
const adminPage = `${ADMIN}/src/app/(dashboard)/orders/page.tsx`;
const adminTable = `${ADMIN}/src/components/orders/orders-table-section.tsx`;

expectRules('clean fixture passes', CLEAN, []);

// Rendering model
expectRules('signed-in page fetches on the server', mutate((f) => edit(f, wPage, 'export default function Page() {', "export default function Page() {\n  void fetch('/api/shops');")), ['fe/server-data']);
expectRules('layout reads cookies', mutate((f) => edit(f, `${W}/src/app/[locale]/layout.tsx`, "import { setRequestLocale } from 'next-intl/server';", "import { setRequestLocale } from 'next-intl/server';\nimport { cookies } from 'next/headers';\nexport const readCookies = cookies;")), ['fe/server-data']);
expectRules('route handler in a static-shell app', mutate((f) => {
  f[`${W}/src/app/api/shops/route.ts`] = "export async function GET() { return Response.json([]); }\n";
}), ['fe/server-data']);
expectRules('server action in a feature', mutate((f) => edit(f, wForm, 'export function OrderForm', "async function save() {\n  'use server';\n}\nexport const action = save;\n\nexport function OrderForm")), ['fe/server-data']);
expectRules('async page under [shopId]', mutate((f) => edit(f, wPage, 'export default function Page()', 'export default async function Page()')), ['fe/page-shape']);
expectRules('async page exported by name', mutate((f) => {
  edit(f, wPage, 'export default function Page()', 'const Page = async () =>');
  f[wPage] += '\nexport default Page;\n';
}), ['fe/page-shape']);
expectRules('admin page without "use client"', mutate((f) => edit(f, adminPage, "'use client';\n", '')), ['fe/page-shape']);
expectRules('layout under [shopId]', mutate((f) => {
  f[`${W}/src/app/[locale]/[shopId]/layout.tsx`] = 'export default function ShopLayout({ children }: { children: React.ReactNode }) { return children; }\n';
}), ['fe/forbidden-files']);
expectRules('loading.tsx under admin (dashboard)', mutate((f) => {
  f[`${ADMIN}/src/app/(dashboard)/orders/loading.tsx`] = 'export default function Loading() { return null; }\n';
}), ['fe/forbidden-files']);
expectRules('public website renders on the server: allowed', mutate((f) => {
  f[`${SITE}/src/app/blog/page.tsx`] = "import { headers } from 'next/headers';\nexport default async function Blog() { const h = await headers(); const r = await fetch('https://cms.example.test'); return <p>{h.get('x')}{r.status}</p>; }\n";
}), []);

// Layers (atomic direction)
expectRules('page imports a hook', mutate((f) => edit(f, wPage, "import { OrdersRoute } from '@/components/orders/orders-route';", "import { OrdersRoute } from '@/components/orders/orders-route';\nimport { useSession } from '@/hooks/use-session';\nexport const s = useSession;")), ['fe/layer-direction']);
expectRules('static-shell page imports a service (the website may)', mutate((f) => edit(f, wPage, "import { OrdersRoute } from '@/components/orders/orders-route';", "import { OrdersRoute } from '@/components/orders/orders-route';\nimport { readOrders } from '@/services/orders';\nexport const r = readOrders;")), ['fe/layer-direction']);
expectRules('feature calls a service directly', mutate((f) => edit(f, wTable, "import { useOrders } from '@/hooks/use-orders';", "import { useOrders } from '@/hooks/use-orders';\nimport { readOrders } from '@/services/orders';\nexport const r = readOrders;")), ['fe/layer-direction']);
expectRules('shared ui imports a feature', mutate((f) => edit(f, `${W}/src/components/ui/loading-boundary.tsx`, "import { isRetryableError } from '@/lib/errors';", "import { isRetryableError } from '@/lib/errors';\nimport { OrderForm } from '@/components/orders/order-form';\nexport const d = OrderForm;")), ['fe/layer-direction']);
expectRules('template imports a feature', mutate((f) => edit(f, `${W}/src/components/layout/dashboard-layout.tsx`, "import { useSession } from '@/hooks/use-session';", "import { useSession } from '@/hooks/use-session';\nimport { OrderForm } from '@/components/orders/order-form';\nexport const d = OrderForm;")), ['fe/layer-direction']);
expectRules('hook imports a component', mutate((f) => edit(f, wHook, "import { readOrders } from '@/services/orders';", "import { readOrders } from '@/services/orders';\nimport { Button } from '@/components/ui/button';\nexport const b = Button;")), ['fe/layer-direction']);
expectRules('one feature imports another', mutate((f) => edit(f, wTable, "import { useOrders } from '@/hooks/use-orders';", "import { useOrders } from '@/hooks/use-orders';\nimport { PublicShopPage } from '@/components/public-shop/public-shop-page';\nexport const p = PublicShopPage;")), ['fe/cross-feature']);

// Reuse and design tokens
expectRules('raw <button> in a feature', mutate((f) => edit(f, wTable, '<Button variant="ghost">More</Button>', '<button className="rounded px-2">More</button>')), ['fe/primitives']);
expectRules('raw <input> in an admin feature', mutate((f) => edit(f, `${ADMIN}/src/components/orders/order-form.tsx`, '<Input inputMode="decimal" aria-label="Amount" />', '<input inputMode="decimal" aria-label="Amount" />')), ['fe/primitives']);
expectRules('arbitrary color class', mutate((f) => edit(f, wTable, 'className="text-sm text-muted-foreground"', 'className="text-sm text-[#6b7280]"')), ['fe/design-tokens']);
expectRules('inline style color', mutate((f) => edit(f, wTable, '<p key={d.id} className="text-sm text-muted-foreground">', "<p key={d.id} style={{ color: 'rgb(107, 114, 128)' }}>")), ['fe/design-tokens']);
expectRules('chart fill hex', mutate((f) => edit(f, wTable, '<Button variant="ghost">More</Button>', '<Button variant="ghost">More</Button><svg><rect fill="#8884d8" /></svg>')), ['fe/design-tokens']);
expectRules('chart fill from a theme variable: allowed', mutate((f) => edit(f, wTable, '<Button variant="ghost">More</Button>', '<Button variant="ghost">More</Button><svg><rect fill="var(--chart-1)" /></svg>')), []);
expectRules('default palette class', mutate((f) => edit(f, wTable, 'className="text-sm text-muted-foreground"', 'className="text-sm text-gray-500"')), ['fe/palette-classes']);
expectRules('raw colors in a rawColorsAllowedIn file: allowed', mutate((f) => {
  f[`${W}/src/app/global-error.tsx`] = "'use client';\nexport default function GlobalError() {\n  return <p className=\"bg-[#fff] text-gray-500\">Error</p>;\n}\n";
}), []);

// Mobile first
expectRules('desktop-first max-md: variant', mutate((f) => edit(f, wTable, 'className="flex flex-col gap-4 md:flex-row md:w-[640px]"', 'className="flex flex-row gap-4 max-md:flex-col"')), ['fe/mobile-first']);
expectRules('max-sm: inside cn()', mutate((f) => edit(f, `${ADMIN}/src/components/ui/status-badge.tsx`, "cn('rounded-full px-2 py-0.5 text-xs tabular-nums'", "cn('rounded-full px-2 py-0.5 text-xs tabular-nums max-sm:hidden'")), ['fe/mobile-first']);
expectRules('fixed width wider than a phone', mutate((f) => edit(f, wTable, 'md:w-[640px]', 'w-[640px]')), ['fe/fixed-width']);

// Cache, mutations, HTML
expectRules('inline query key', mutate((f) => edit(f, wHook, 'queryKey: orderKeys.list(shopId)', "queryKey: ['orders', shopId]")), ['fe/query-keys']);
expectRules('inline key in invalidateQueries', mutate((f) => edit(f, wMutation, 'queryKey: orderKeys.all', "queryKey: ['orders']")), ['fe/query-keys']);
expectRules('inline key in setQueryData', mutate((f) => edit(f, wMutation, "onSuccess: () => queryClient.invalidateQueries({ queryKey: orderKeys.all }),", "onSuccess: (d) => queryClient.setQueryData(['orders', shopId], d),")), ['fe/query-keys']);
expectRules('mutation with retry', mutate((f) => edit(f, wMutation, 'mutationFn: (amount: number) => createOrder(shopId, amount),', 'mutationFn: (amount: number) => createOrder(shopId, amount),\n    retry: 2,')), ['fe/mutation-retry']);
expectRules('mutations retry by default', mutate((f) => edit(f, `${W}/src/lib/query-client.ts`, 'mutations: { retry: false }', 'mutations: { retry: 3 }')), ['fe/mutation-retry']);
expectRules('queries may retry', mutate((f) => edit(f, wHook, 'queryFn: () => readOrders(shopId) })', 'queryFn: () => readOrders(shopId), retry: 2 })')), []);
expectRules('dangerouslySetInnerHTML outside SafeHtml', mutate((f) => edit(f, `${W}/src/components/public-shop/public-shop-page.tsx`, '<SafeHtml html={slug} />', '<div dangerouslySetInnerHTML={{ __html: slug }} />')), ['fe/safe-html']);

// Inventory
{
  const dir = path.join(root, 'inventory');
  const config = writeFixture(dir, CLEAN);
  const r = spawnSync(process.execPath, [CHECKER, '--config', config, '--inventory', 'admin'], { encoding: 'utf8' });
  const ok = r.status === 0 && /- Button {2}src\/components\/ui\/button\.tsx {2}props: className, variant, size, asChild/.test(r.stdout) &&
    /- StatusBadge .*props: label, semantic/.test(r.stdout) && /- PageLayout .*props: title, actions, children/.test(r.stdout) &&
    /orders: \d+/.test(r.stdout) && !/acme-web/.test(r.stdout);
  if (ok) {
    passes++;
    console.log('ok   inventory lists shared components with their props');
  } else {
    failures++;
    console.log(`FAIL inventory (exit ${r.status})\n${r.stdout}${r.stderr}`);
  }
}

// Baseline
{
  const dir = path.join(root, 'baseline');
  const files = mutate((f) => edit(f, wTable, 'className="text-sm text-muted-foreground"', 'className="text-sm text-[#6b7280]"'));
  const config = writeFixture(dir, files);
  const update = spawnSync(process.execPath, [CHECKER, '--config', config, '--update-baseline'], { encoding: 'utf8' });
  const known = run(config);
  writeFileSync(path.join(dir, wForm), files[wForm].replace('<Input inputMode="decimal" aria-label="Amount" />', '<input aria-label="Amount" />'));
  const fresh = run(config);
  const ok = update.status === 0 && existsSync(path.join(dir, 'tools/architecture/frontend.baseline.json')) &&
    known.status === 0 && known.json.baselined === 1 && fresh.status === 1 && fresh.json.violations.length === 1 && fresh.json.violations[0].rule === 'fe/primitives';
  if (ok) {
    passes++;
    console.log('ok   baseline: known violations pass, a new one fails');
  } else {
    failures++;
    console.log(`FAIL baseline: ${update.status} ${update.stderr} / ${known.status} ${JSON.stringify(known.json?.baselined)} / ${fresh.status} ${JSON.stringify(fresh.json?.violations)}`);
  }
}

// Native apps (Expo, React Native)
const mScreen = `${M}/src/components/orders/order-screen.tsx`;
const mSession = `${M}/src/lib/session.ts`;
expectRules('native: a raw Pressable in a feature', mutate((f) => {
  edit(f, mScreen, "import { StyleSheet, View } from 'react-native';", "import { Pressable, StyleSheet, View } from 'react-native';");
  edit(f, mScreen, '<Button label="Order" onPress={() => undefined} />', '<Pressable onPress={() => undefined} />');
}), ['fe/primitives'], { messageIncludes: 'comes straight from react-native' });
expectRules('native: an aliased raw Text in a feature', mutate((f) => {
  edit(f, mScreen, "import { StyleSheet, View } from 'react-native';", "import { StyleSheet, Text as T, View } from 'react-native';");
  edit(f, mScreen, '<Text>{data?.length ?? 0}</Text>', '<T>{data?.length ?? 0}</T>');
}), ['fe/primitives']);
expectRules('native: a hex color in a StyleSheet', mutate((f) => edit(f, mScreen, 'backgroundColor: colors.surface', "backgroundColor: '#ffffff'")), ['fe/design-tokens']);
expectRules('native: a named color in an inline style', mutate((f) => edit(f, mScreen, '<View style={styles.screen}>', "<View style={{ borderColor: 'red' }}>")), ['fe/design-tokens']);
expectRules('native: a token in AsyncStorage', mutate((f) => edit(f, mSession, "await SecureStore.setItemAsync('refresh_token', refreshToken);", "await AsyncStorage.setItem('refresh_token', refreshToken);")),
  ['fe/secure-storage'], { messageIncludes: 'secure store' });
expectRules('native: a feature calls a service', mutate((f) => edit(f, mScreen, "import { useOrders } from '@/hooks/use-orders';",
  "import { useOrders } from '@/hooks/use-orders';\nimport { readOrders } from '@/services/orders';\nexport const direct = readOrders;")), ['fe/layer-direction']);
expectRules('web: a token in localStorage', mutate((f) => edit(f, wHook, "import {", "localStorage.setItem('access_token', 'x');\nimport {")), ['fe/secure-storage'], { messageIncludes: 'HttpOnly cookie' });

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
  const files = mutate((f) => {
    edit(f, wForm, '<Input inputMode="decimal" aria-label="Amount" />', '<input aria-label="Amount" />');
    edit(f, wTable, 'className="text-sm text-muted-foreground"', 'className="text-sm text-[#6b7280]"');
  });
  const config = writeFixture(path.join(root, 'only'), files);
  const only = run(config, ['--no-baseline', '--only', 'fe/primitives']);
  const unknown = run(config, ['--only', 'fe/no-such-rule']);
  const update = run(config, ['--only', 'fe/primitives', '--update-baseline']);
  check('--only narrows the report, and refuses an unknown rule or --update-baseline',
    only.status === 1 && only.json.violations.length === 1 && only.json.violations[0].rule === 'fe/primitives' && unknown.status === 2 && update.status === 2,
    [only.status, only.json?.violations, unknown.status, update.status]);

  const json = JSON.parse(readFileSync(config, 'utf8'));
  json.apps[0].include = ['no-such-folder/**/*.tsx'];
  writeFileSync(config, JSON.stringify(json));
  const nothing = run(config);
  check('an "include" that matches no file exits 2', nothing.status === 2 && /matches its "include"/.test(nothing.stderr), [nothing.status, nothing.stderr]);
}
{
  const app = (rendering) => ({ allowedImports: undefined, apps: [{ name: 'site', root: SITE, rendering }] });
  const server = run(writeFixture(path.join(root, 'server'), CLEAN, app('server')), ['--no-baseline', '--only', 'fe/layer-direction']);
  const shell = run(writeFixture(path.join(root, 'shell'), CLEAN, app('static-shell')), ['--no-baseline', '--only', 'fe/layer-direction']);
  check('by default, a page may load data through a service only when the app renders on the server', server.status === 0 && shell.status === 1, [server.status, shell.status, server.stderr]);
}
{
  const rows = Array.from({ length: 600 }, (_, n) => `<button key="${n}" />`).join('\n');
  const config = writeFixture(path.join(root, 'long'), mutate((f) => { f[`${W}/src/components/orders/long.tsx`] = `export const Long = () => <div>${rows}</div>;\n`; }));
  const long = run(config, ['--no-baseline']);
  check('a report longer than 64 KB reaches a pipe complete', long.json?.violations.length === 600 && long.stdout.length > 65536, [long.status, long.stdout.length]);
}

// Configuration errors exit 2.
{
  const dir = path.join(root, 'bad-config');
  const config = writeFixture(dir, CLEAN);
  const json = JSON.parse(readFileSync(config, 'utf8'));
  json.rules = { 'fe/no-such-rule': 'error' };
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
console.log(`\nselftest-frontend: ${passes} passed, ${failures} failed (TypeScript from ${TYPESCRIPT})`);
process.exit(failures ? 1 : 0);
