# Frontend check

`harness-check frontend` reads the TypeScript of React apps (Next.js on the web, Expo and React Native on phones) and checks their rules. Everything about one project is in its profile: `frontend.config.json` and `frontend.baseline.json` in `.claude/harness/`. It checks:

- the rendering model of each app;
- the direction between layers, which is also the atomic-design direction;
- reuse of the shared primitives and of design tokens;
- mobile first;
- the cache, mutation, HTML and storage rules.

It needs Node and a TypeScript with the JavaScript compiler API. It looks in each app, then the repository root, then the `typescriptFrom` folders of the config (see [TypeScript](README.md#typescript)). It runs in three places:

- the UI lanes' gates in the profile's `gates.json`;
- the UI engineers' stop hook;
- the maestro's gate after each UI engineer.

Its `--inventory` is what the tech lead, the UI engineers and the code reviewer read before planning, building or judging reuse.

## Commands

| Command | What it does |
|---|---|
| `harness-check frontend` | Reports new violations. Exit 0 = no new error, 1 = new errors, 2 = the check could not run. |
| `... --inventory <app>` | Lists the shared components to reuse: shared UI, templates and the app shell, with their props, plus the feature folders. Run it before building UI. |
| `... --all`, `--json`, `--only <rule,...>`, `--no-baseline`, `--update-baseline` | As for the backend check. `--update-baseline` is for humans only and writes `frontend.baseline.json`. |
| `node harness/checks/selftest-frontend.mjs` (in this repository) | Tests the check on a built-in fixture (three web apps with the example config in [`fixtures/`](fixtures/), and one native app). Run it after changing the script. |

## Adopting it (once)

1. Check `frontend.config.json` against the apps:
   - the `layers` folders;
   - the query-keys and SafeHtml file names;
   - `serverDataAllowed`, for pages that may load data on the server;
   - `syncPages` and `forbiddenFiles`, taken from the apps' guide files;
   - for a native app, `platform`, its `layers` and the theme files in `rawColorsAllowedIn`.
2. Run `harness-check frontend --no-baseline` and read the report. Fix false positives in the config:
   - a route handler that is infrastructure (a health check) goes in `serverDataAllowed`;
   - so does a public layout that reads a cookie or a header on the server (for the locale or the theme), once you have checked it loads no API data;
   - a file that must draw raw colors (an email or an Open Graph image) goes in `rawColorsAllowedIn`.
3. Write the baseline with `--update-baseline`, then commit it.

## The model behind the rules

**Rendering.** Each app has one model:

- `static-shell` (the web default): the Next server sends only the shell, and all data loads in the browser from the API.
- `server`: the app renders on the server, so the rendering rules don't apply. By default, its pages and feature components may import services. If your config sets a shared `allowedImports`, give the app its own list.
- A `"platform": "native"` app (Expo, React Native) has no server at all. The rendering rules don't apply; the primitives and color rules switch to their native form.

**Layers.** Imports go one way: `app` → feature components → hooks → services → the API client. The atomic levels map onto the existing folders:

| Atomic level | Folder | Layer |
|---|---|---|
| Tokens | the Tailwind theme and `DESIGN.md` | none |
| Atoms, molecules and shared organisms | `src/components/ui` | `ui` |
| Templates and page chrome | `src/components/layout` | `template` |
| Gates | `src/components/app-shell` | `app-shell` |
| Feature organisms and pages | `src/components/<feature>` | `feature` |
| Routes | `src/app` | `route` |

A lower level never imports a higher one.

## Rules

| Rule | Default | Fires when | Fix |
|---|---|---|---|
| `fe/server-data` | error | In a static-shell app, a route file calls `fetch` or imports `next/headers`; a `route.ts` handler exists; or code declares a server action (`'use server'`). `serverDataAllowed` files are exempt, except for server actions. | Load data in the browser: a client component uses a hook, the hook calls a service. |
| `fe/page-shape` | error | A `syncPages` page is `async`, or a page of an app with `"pages": "use-client"` lacks `'use client'`. Pages in `serverDataAllowed` are exempt. | A synchronous wrapper returning one client component, or a `'use client'` page, as configured. |
| `fe/forbidden-files` | error | A file matches `forbiddenFiles`: for example a nested `layout.tsx` or a `loading.tsx` that would unmount the app shell. | Remove it. The persistent app shell keeps the previous page on screen. |
| `fe/layer-direction` | error | An import breaks `allowedImports`. Examples: a route imports a hook or service; a component calls a service; shared UI or a template imports a feature; a hook imports a component. | Go through the next layer down. Pass data to shared levels as props. |
| `fe/cross-feature` | warn | A feature folder imports another feature's file. | Move the shared piece to `src/components/ui`, or to `layout` for page chrome. |
| `fe/primitives` | error | `<button>`, `<input>`, `<select>`, `<textarea>` or `<dialog>` written by hand outside `src/components/ui`. In a native app: a component from `rawComponents` (`Pressable`, `TextInput`, `Text` ...) imported from `react-native` outside the shared components. | Use the primitive (`Button`, `Input` ...). Add a variant to it if one is missing. |
| `fe/design-tokens` | error | A hard-coded color:<ul><li>an arbitrary value such as `bg-[#0f172a]`;</li><li>a `style` value that starts with a hex or `rgb()` color;</li><li>a hex or `rgb()` in `fill`, `stroke` or `color`.</li><li>in a native app, a hex, `rgb()` or named color in any style property ending in `color`.</li></ul> | A semantic token, `currentColor`, or `var(--...)`. |
| `fe/palette-classes` | warn | A default Tailwind palette class such as `text-gray-500` or `bg-blue-600`. | The app's semantic tokens (`DESIGN.md`). |
| `fe/mobile-first` | error | A desktop-first override: a `max-sm:`, `max-md:`, `max-lg:`, `max-xl:`, `max-2xl:` or `max-[...]` variant. | Write the phone style without a prefix, and add `sm:`, `md:` or `lg:` for larger screens. |
| `fe/fixed-width` | warn | An unprefixed `w-[...]`, `min-w-[...]` or `basis-[...]` wider than a 320 px phone (`phoneWidth`). | `w-full` with a `max-w-...`, or the width from a breakpoint (`md:w-[640px]`). |
| `fe/query-keys` | error | `queryKey` or `mutationKey` written as an inline array, or an inline key in `setQueryData` or `getQueryData`, outside `src/lib/query-keys.ts`. | A key from `query-keys.ts`. |
| `fe/mutation-retry` | error | `retry` other than `false` or `0` in `useMutation`, in `mutationOptions`, or in the client's default mutation options. | No retry; the user acts again. |
| `fe/safe-html` | error | `dangerouslySetInnerHTML` outside the sanitizing component (`safeHtmlFiles`). | That component. |
| `fe/secure-storage` | error | `setItem` on `localStorage`, `sessionStorage` or `AsyncStorage` with a key or value named like a secret: token, JWT, secret, password, passcode, credential, OTP, API key or session (`secretNames`). | Web: the session stays in an HttpOnly cookie. Native: the secure store. |

Class strings are read from:

- `className`;
- calls to `cn`, `clsx`, `classnames`, `twMerge`, `twJoin`, `cva` and `tv`, including object keys.

Files listed in `rawElementsAllowedIn` and `rawColorsAllowedIn` are exempt, for example `global-error.tsx` and Open Graph images.

## Configuration

All paths are relative to each app's root unless said otherwise. Globs support `**`, `*`, `?` and `{a,b}`; brackets and parentheses are literal, so `[shopId]` and `(dashboard)` match folder names.

**Per app** (`apps[]`):

- `name`, `root` (relative to `repoRoot`) and `tsconfig` (default `tsconfig.json`, for the `@/` paths).
- `platform`: `web` (the default) or `native`.
- `rendering`: `static-shell` (the web default) or `server`.
- `pages`: `use-client` when every page must be a client component.
- `rawComponents`, for a native app: per module, the raw components features must not use, each mapped to the shared primitive.
- `serverDataAllowed`, `syncPages` and `forbiddenFiles`: see the rules above.
- Any of `include`, `exclude`, `layers`, `featureRoot` and `allowedImports`, to override the shared value for that app.

**Shared:**

- `layers`: `{ "layer", "path" }`, tried in order. The feature name is the folder right under `featureRoot`.
- `allowedImports`: for each layer, the layers it may import inside the same app.
- `queryKeysFiles`, `safeHtmlFiles`, `rawElements` (tag to primitive), `rawElementsAllowedIn`, `rawColorsAllowedIn`.
- `phoneWidth`: the phone width for `fe/fixed-width` (320).
- `typescript`: a module name or path, as for the backend check; `typescriptFrom`: extra folders to look in.
- `insecureStores` and `secretNames`: what `fe/secure-storage` watches.
- `repoRoot`: relative to the config file; leave it out to use the project root.
- `rules`: severity per rule ID (`error`, `warn` or `off`).
- `ignore`: `{ "<rule>": [repo-relative globs] }`.

## Limits

- It reads syntax, not rendered output. It can't see a layout that breaks on a phone, a missing touch target or a contrast problem. The screenshots at 320 px and the reviewers cover those.
- Class names built at runtime from variables are invisible to it.
- `fe/cross-feature` and `fe/palette-classes` start as warnings, because existing code may rely on them. Raise them to errors once the baseline is small.
