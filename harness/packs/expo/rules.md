# Expo and React Native apps: layers, reuse, native UX

The app's guide and design files come first and win over this file. `harness-check frontend` enforces the rules marked with a rule ID. The app's folders and the names of its shared pieces are in the project facts that follow.

## How the app is built

- **Everything runs on the device.** There is no server rendering. Data comes from the API, through this path: screen or component, then a hook (one per resource), then a service (one function per endpoint), then the API client [`fe/layer-direction`].
  - Query keys come only from the query-keys file [`fe/query-keys`].
  - Mutations never retry [`fe/mutation-retry`].
- **Routes are thin.** With Expo Router, a file under `app/` only wires a screen: it returns one screen component from the features and holds no data logic.
- **Secrets go in the secure store.** A token, code or password is stored with `expo-secure-store` (or the keychain), never in `AsyncStorage` [`fe/secure-storage`]. Nothing secret goes in the bundle or in `app.json` either: every `EXPO_PUBLIC_` value is public.
- **Deep links are untrusted input.** Validate every parameter a link or a notification brings in, and never navigate to a route or open a URL taken from one without an allow-list.

## Native UX

- **Touch.** Targets are at least 44 × 44 pt (48 dp on Android), with 8 pt between them. Use `hitSlop` when the visual is smaller.
- **Safe areas and the keyboard.** Content stays inside the safe area, and the keyboard never covers the focused field or the submit button.
- **Both platforms.** Check iOS and Android: back gesture and button, status bar, fonts, shadows. Keep platform differences in one place (`Platform.select` or `.ios.tsx` and `.android.tsx` files), not scattered.
- **Sizes that adapt.** Use flex layouts, never fixed screen widths. Respect the user's font scale: long text wraps or truncates, and nothing breaks at the largest setting.
- **Accessibility.** Every control has an `accessibilityRole` and a label. State (selected, disabled, busy) is announced. Respect reduced motion.
- **States.** Every screen has its loading, empty, error and offline states, and a list can be refreshed.
- **Lists.** Long lists are virtualised (`FlatList`, `FlashList`), never a `map` inside a `ScrollView`.
- **Proof.** Screenshots on a small phone first (iPhone SE size), then a large one, on both platforms, in light and dark if the app has both, saved in `.context/screens/`. The full UI and UX rules are in `harness-facts design`.

## Atomic design: reuse first

The atomic levels map onto the app's existing folders; don't reorganise them.

| Level | Usual folder |
|---|---|
| Tokens | The theme (`src/theme`) and the design file |
| Atoms, molecules, shared organisms | `src/components/ui` |
| Screens and their sections | `src/components/<feature>` |
| Routes | `app` |

Before writing UI, list what exists: `harness-check frontend --inventory <app>`. Then stop at the first step of this ladder that works:

1. reuse a component as it is;
2. reuse it with an existing prop or variant;
3. add a variant or prop to the shared component, when the need is generic;
4. compose a new molecule or organism at the shared level, from existing atoms;
5. create a new atom, styled with theme tokens only.

Rules for the shared levels:

- **Imports go down only** [`fe/layer-direction`]. Shared components never import features. A piece two features share moves down to the shared level [`fe/cross-feature`].
- **Shared components are presentational:** props in, events out. The screen loads the data and passes it down.
- **Primitives are reused, not rebuilt.** Outside the shared components, don't use `Pressable`, the `Touchable*` family, `Button`, `TextInput`, `Text`, `Switch` or `Modal` straight from `react-native`: use the app's own primitives, which carry the touch size, the typography and the accessibility props [`fe/primitives`].
- **Colors come from the theme.** No hex, `rgb()` or named color in a style, in a `StyleSheet` or inline [`fe/design-tokens`]. A missing look becomes a variant of the primitive.

## The ui-ux-pro-max skill, if the project has it

If `.claude/skills/ui-ux-pro-max/SKILL.md` exists in the repository or in your home folder, read it for UX quality. Its pre-delivery checklist (`references/pro-rules.md`) is written for native apps, so run it before you finish. Search it by full path:

```sh
python3 "$(git rev-parse --show-toplevel)/.claude/skills/ui-ux-pro-max/scripts/search.py" "<query>" --domain ux|icons
python3 "$(git rev-parse --show-toplevel)/.claude/skills/ui-ux-pro-max/scripts/search.py" "<query>" --stack react-native
```

If the skill is in your home folder, use `$HOME/.claude/skills/ui-ux-pro-max/scripts/search.py` instead.

When the project has a design file, that file is the design system: skip the skill's Steps 2, 2b and 2c (generate, persist and tune a design system). When the skill and a guide or design file disagree, follow the file and say so in your report.
