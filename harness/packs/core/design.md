# UI and UX rules

These rules hold for every web and mobile lane. Each app's guide and design files come first and win over this file. The stack rules of the lane (`harness-facts <lane>`) say how the app is built; this file says what a screen must be.

## 1. The existing product comes first

A new screen must look and behave as if the same team had built it on the same day as its neighbours.

- **Find the two closest existing screens** before you design anything, and copy their patterns:
  - the page template, the heading levels and the spacing rhythm;
  - where the primary action sits, and the order of the buttons;
  - how forms, tables, lists and filters are laid out;
  - how the app shows loading, an empty list, an error and a success (inline, banner or toast);
  - the icon set, the tone of the wording, and the formats of dates, numbers and money.
- **Reuse before you create.** List the shared components with `harness-check frontend --inventory <app>` and climb the reuse ladder of the lane's stack rules.
- **Nothing new in the design system.** No new color, font, size, radius, shadow, spacing value or icon set. When the app has a design file, that file is the design system.
- **A new pattern needs a reason.** If nothing existing fits, say what you looked at and why it doesn't fit.

## 2. Responsive at every width

- **Start from the smallest phone,** 320 px wide, then let the layout grow. Larger layouts add; they never repair the phone layout.
- **Every width works, not only the breakpoints.** The layout is fluid between 320 and 1440 px and beyond, with no width at which something breaks, overlaps or hides.
- **The page never scrolls sideways.** A wide table or a code block scrolls inside its own container, or becomes cards on a phone.
- **Content decides, not the sample data.** Design for the longest name, the largest amount, a long email, zero, one and many items, and for strings 40% longer in another language.
- **Nothing essential disappears on a phone.** A feature may move (into a menu, a sheet, another step), never vanish.
- **Touch.** Targets are at least 44 × 44 px with 8 px between them, and never under 24 × 24 px. Nothing works on hover only.
- **Fields.** Text of at least 16 px, so phones don't zoom, with the right keyboard and autocomplete.
- **Dialogs** become full-height sheets on a phone, and their actions stay reachable with the keyboard open.
- **Fixed bars** respect the safe areas (the notch, the home indicator), and full-height layouts use the dynamic viewport height.
- **Wide screens.** Content has a maximum width, and a line of text stays between 45 and 75 characters.
- **Media.** Images and embeds keep their aspect ratio and reserve their space, so nothing jumps when they load.
- **Zoom.** The page stays usable at 200% zoom, and pinch zoom is never blocked.
- **Native apps.** Check a small phone, a large phone, and a tablet and landscape when the app supports them; the largest font scale; both platforms.

### Measure it

For a web app, `harness-screens` renders each page at 320, 375, 768, 1024, 1280 and 1440 px, saves a screenshot of each, and reports sideways overflow, cut content, small touch targets, field text that makes phones zoom, and small or cut text:

```sh
harness-screens account=http://localhost:3000/account settings=http://localhost:3000/settings
harness-screens account=http://localhost:3000/account --scheme both --storage-state .context/session.json
harness-screens account=http://localhost:3000/account --block "**/api/orders**"   # the error state
```

- It needs the app running. It never starts one.
- A signed-in page needs a session: `--storage-state` takes a Playwright storage state file.
- An error from it is a defect to fix. A warning needs a look.
- It can't judge contrast, spacing, alignment or wording: open every screenshot.
- It doesn't run native apps. There, check on devices or simulators and say what was not checked.

## 3. Every state is designed

For each section, decide what the user sees in every state. A state nobody designed is a blank screen in production.

| State | What it needs |
|---|---|
| Loading | A skeleton of the final size, so nothing jumps |
| Empty | What this area is for, and the action that fills it |
| Error | What happened in plain words, how to recover, a retry. What the user typed is kept |
| Refused | Why the user can't see or do this, and where to go instead |
| Partial | The data that loaded stays visible when another part fails |
| Success | A confirmation that says what changed |
| Busy | The control that was pressed shows progress and can't be pressed twice |
| Offline (native) | What still works, and what waits |

## 4. Flows and forms

- **One primary action per screen,** and the shortest path to it.
- **Never lose the user's work:** not on an error, not on a refresh, not on back.
- **Back, reload and a shared link** land on the same screen in the same state.
- **Actions that can't be undone** (money, deletion, a message sent) show a recap first and name exactly what will happen. Never optimistic there.
- **Forms:**
  - every field has a visible label; a placeholder is not a label;
  - validate when the user leaves a field, never while they type;
  - an error sits next to its field and says how to fix it;
  - ask only for what is needed, and keep what was already given.

## 5. Accessibility (WCAG 2.2 AA)

- **Contrast:** 4.5:1 for text, 3:1 for large text, icons and control borders, in every theme.
- **Keyboard:** everything works without a pointer, in a logical order, with a visible focus. Focus moves into a dialog when it opens and returns when it closes.
- **Names:** every control has an accessible name, every image a text alternative, and every page one main heading with levels in order.
- **Never color alone:** a status also has a word or an icon.
- **Announcements:** errors and results are announced to screen readers.
- **Motion:** respect the reduced-motion setting; nothing flashes.

## 6. Words

- Use the user's vocabulary, as the app already uses it. One word for one thing, everywhere.
- A button names what it does ("Send the receipt"), not "OK" or "Submit".
- An error says what to do next, never a code alone, and never blames the user.
- Every string exists in every language the app ships, with dates, numbers and money through the app's formatters. No text inside images.

## 7. The ui-ux-pro-max skill

When the project has it (`.claude/skills/ui-ux-pro-max/SKILL.md` in the repository, or under `~/.claude/skills/`), it is the reference for UX quality. Use it; don't work from habit.

1. Read its `SKILL.md` and its quick reference once.
2. Search it for each kind of screen and component you design or review, with the commands of the lane's stack rules (`harness-facts <lane>`).
3. Cite the rule you applied, so the next reader can find it.

Limits:

- **The project wins.** When the skill and a guide or design file disagree, follow the file and say so.
- **No new design system.** When the app has a design file, skip the skill's steps that generate, persist or tune a design system, even where it calls them required. When the app has none, don't generate one on your own: say so and ask.
- **If the skill is missing,** work from this file and say so in your report.
