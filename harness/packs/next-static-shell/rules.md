# Next.js apps: rendering, mobile first, reuse

Each app's guide and design files come first and win over this file. `harness-check frontend` enforces the rules marked with a rule ID. Which app uses which rendering model, and the names of its shared pieces, are in the project facts that follow.

## Rendering models

The project's frontend config gives each app one model.

**Static shell, data in the browser.** The app runs on a Node server, yet behaves like a single-page app served by a thin server.

- **What the server renders: only the shell.** Routes, the persistent layout, and a skeleton during server render and hydration.
- **No server data.** No `fetch`, `cookies()` or `headers()` in signed-in pages and layouts, and no server action or route handler that loads data [`fe/server-data`]. The config lists the exceptions.
- **Page shape** [`fe/page-shape`]. A page is thin: a synchronous wrapper that returns one client component, or a `'use client'` component, as the config says for the app.
- **Persistent shell.** The files the config forbids (a nested `layout.tsx` or a `loading.tsx` in the wrong place) would unmount the shell during navigation [`fe/forbidden-files`].
- **Data path.** Data flows from a component to a hook (one per resource), to a service (one function per endpoint), to the API client [`fe/layer-direction`].
  - Query keys come only from the query-keys file [`fe/query-keys`].
  - Mutations never retry [`fe/mutation-retry`].
- **Session.** It lives in the browser, as a query behind the app shell. Tokens never go in `localStorage` or `sessionStorage` [`fe/secure-storage`].
- **HTML from the API** renders only through the sanitizing component [`fe/safe-html`].

**Server rendering.** Pages and server components may load data on the server. The rendering rules above don't apply; the layer, reuse and mobile rules below do.

## Mobile first

- **The phone layout is the base.** Unprefixed classes are the phone layout, down to 320 px; `sm:`, `md:` and `lg:` add the larger layouts.
  - Never undo a desktop style with `max-*:` [`fe/mobile-first`].
  - Never set an unprefixed width wider than the phone [`fe/fixed-width`].
- **Nothing overflows, from 320 px up.** Use fluid widths (`w-full max-w-...`). Long amounts, names and ids wrap or truncate. Tables scroll inside their own container, unless the design file asks for another layout.
- **Touch.** Targets are at least 44 × 44 px with 8 px between them. Nothing works on hover only. Full-height layouts use `dvh`.
- **Inputs.** Give each the right `type`, `inputMode` and `autoComplete`, and at least 16 px text, so phones don't zoom.
- **Proof.** `harness-screens` captures each page from 320 to 1440 px and measures overflow, touch targets and text sizes; add the modes the design file asks for. The full UI and UX rules are in `harness-facts design`.

## Atomic design: reuse first

The atomic levels map onto the app's existing folders; don't reorganise them.

| Level | Usual folder |
|---|---|
| Tokens | The Tailwind theme and the design file |
| Atoms, molecules, shared organisms | `src/components/ui` |
| Templates and page chrome | `src/components/layout` |
| Pages and their sections | `src/components/<feature>` |
| Routes | `src/app` |

Before writing UI, list what exists: `harness-check frontend --inventory <app>`. Then stop at the first step of this ladder that works:

1. reuse a component as it is;
2. reuse it with an existing prop or variant;
3. add a variant or prop to the shared component, when the need is generic;
4. compose a new molecule or organism at the shared level, from existing atoms;
5. create a new atom, from the component library when it has one, styled with tokens only.

Rules for the shared levels:

- **Imports go down only** [`fe/layer-direction`]. Shared levels never import features. A piece two features share moves down to the shared level instead of being imported sideways [`fe/cross-feature`].
- **Shared components are presentational:** props in, events out. The feature's section loads the data and passes it down.
- **Primitives are reused, not rebuilt.**
  - No hand-written `<button>`, `<input>`, `<select>`, `<textarea>` or `<dialog>` outside the shared components [`fe/primitives`].
  - No colors outside the tokens [`fe/design-tokens`, `fe/palette-classes`].
  - A missing look becomes a variant of the primitive.

## The ui-ux-pro-max skill, if the project has it

If `.claude/skills/ui-ux-pro-max/SKILL.md` exists in the repository or in your home folder, read it for UX quality: accessibility, touch, performance, layout, forms, navigation and charts, in that order. Its full rule text is in its `references/quick-reference.md`. Search it by full path:

```sh
python3 "$(git rev-parse --show-toplevel)/.claude/skills/ui-ux-pro-max/scripts/search.py" "<query>" --domain ux|web|chart|icons
python3 "$(git rev-parse --show-toplevel)/.claude/skills/ui-ux-pro-max/scripts/search.py" "<query>" --stack nextjs|react|shadcn
```

If the skill is in your home folder, use `$HOME/.claude/skills/ui-ux-pro-max/scripts/search.py` instead.

When the project has a design file, that file is the design system: skip the skill's Steps 2, 2b and 2c (generate, persist and tune a design system), even though it calls Step 2 required. When the skill and a guide or design file disagree, follow the file and say so in your report.
