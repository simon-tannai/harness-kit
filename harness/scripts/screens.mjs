#!/usr/bin/env node
// harness-screens: renders pages at a set of widths, saves a screenshot of each and measures what
// "responsive" means, so nobody has to judge it by eye.
//
//   harness-screens [<name>=]<url> ... [options]
//     --widths 320,375,768,1024,1280,1440   CSS pixels (this list is the default)
//     --scheme light|dark|both              the color scheme the browser asks for (default light)
//     --out <dir>                           default: .context/screens in the project
//     --wait-for <selector>                 wait until this element is visible
//     --wait-ms <n>                         then wait this long (default 300)
//     --storage-state <file>                a Playwright storage state: the cookies of a signed-in session
//     --block <glob>                        make matching requests fail (repeatable), to show error states
//     --playwright <dir>                    a folder to load Playwright from
//     --no-shots                            measure only
//     --json                                print the report as JSON
//
// What it measures at each width (rule, level):
//   load            error  the page did not load, or answered 400 or more
//   redirected      warn   the page ended on another path (a sign-in page, usually)
//   viewport-meta   error  no <meta name="viewport" content="width=device-width, ...">
//   zoom-blocked    warn   the viewport meta forbids pinch zoom
//   overflow-x      error  the page scrolls sideways; names the elements that stick out
//   cut-off         warn   an element crosses the screen edge and is cut, outside any scroll container
//   tap-target      error  a control smaller than 24 x 24 px;  warn: smaller than 44 x 44 px (widths up to 1024)
//   input-zoom      warn   a field with text under 16 px: iOS zooms the page on focus (widths up to 480)
//   small-text      warn   text under 12 px
//   text-cut        warn   one-line text cut without an ellipsis
//   page-error      warn   an uncaught script error while the page rendered
//
// Exit 0: no error. Exit 1: at least one error. Exit 2: could not run (no Playwright, bad arguments).
// It needs a running app: it never starts one. It writes only under --out.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { findProfile, projectRoot } from './profile.mjs';

const args = process.argv.slice(2);
const die = (message) => {
  console.error(`harness-screens: ${message}`);
  process.exit(2);
};
const VALUE_OPTIONS = ['--widths', '--scheme', '--out', '--wait-for', '--wait-ms', '--storage-state', '--block', '--playwright'];
const options = { '--block': [] };
const targets = [];
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (VALUE_OPTIONS.includes(a)) {
    const value = args[i + 1];
    if (value === undefined) die(`${a} needs a value`);
    i += 1;
    if (a === '--block') options[a].push(value);
    else options[a] = value;
  } else if (a === '--json' || a === '--no-shots') options[a] = true;
  else if (a.startsWith('--')) die(`unknown option ${a}`);
  else targets.push(a);
}
if (!targets.length) die('usage: harness-screens [<name>=]<url> ... [--widths 320,375,768,1024,1280,1440] [--scheme light|dark|both] [--out <dir>] [--wait-for <selector>] [--storage-state <file>] [--block <glob>] [--json]');

const widths = (options['--widths'] ?? '320,375,768,1024,1280,1440').split(',').map((w) => Number(w.trim()));
if (!widths.length || widths.some((w) => !Number.isInteger(w) || w < 200 || w > 4000)) die('--widths takes whole numbers between 200 and 4000, separated by commas');
const schemes = { light: ['light'], dark: ['dark'], both: ['light', 'dark'] }[options['--scheme'] ?? 'light'];
if (!schemes) die('--scheme is light, dark or both');
const waitMs = Number(options['--wait-ms'] ?? 300);
if (!Number.isFinite(waitMs) || waitMs < 0) die('--wait-ms takes a number of milliseconds');

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const pages = targets.map((t) => {
  const named = /^([a-zA-Z0-9][\w-]*)=(https?:\/\/.+)$/.exec(t);
  const url = named ? named[2] : t;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    die(`"${t}" is not a URL. Give the full address, for example http://localhost:3000/account`);
  }
  if (!/^https?:$/.test(parsed.protocol)) die(`"${t}": only http and https pages`);
  return { name: named ? slug(named[1]) : slug(parsed.pathname + parsed.search) || 'home', url };
});
const names = new Set();
for (const p of pages) {
  if (names.has(p.name)) die(`two pages are named "${p.name}". Name them: <name>=<url>`);
  names.add(p.name);
}

const root = projectRoot();
const outDir = path.resolve(root, options['--out'] ?? '.context/screens');
if (options['--storage-state'] && !existsSync(options['--storage-state'])) die(`--storage-state: ${options['--storage-state']} does not exist`);

// Playwright belongs to the project, not to the plugin: look where the project's apps are.
function loadPlaywright() {
  const dirs = [];
  if (options['--playwright']) dirs.push(path.resolve(options['--playwright']));
  dirs.push(process.cwd(), root);
  try {
    const profile = findProfile(root);
    const file = profile && path.join(profile.dir, 'frontend.config.json');
    if (file && existsSync(file)) {
      const cfg = JSON.parse(readFileSync(file, 'utf8'));
      const base = path.resolve(path.dirname(file), cfg.repoRoot ?? path.relative(path.dirname(file), root));
      for (const app of cfg.apps ?? []) if (app.root) dirs.push(path.resolve(base, app.root));
      for (const dir of cfg.playwrightFrom ?? []) dirs.push(path.resolve(base, dir));
    }
  } catch {
    // The profile is optional here.
  }
  const tried = [];
  for (const dir of [...new Set(dirs)]) {
    for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
      try {
        const mod = createRequire(path.join(dir, 'noop.js'))(name);
        if (mod.chromium) return mod;
      } catch {
        // Try the next one.
      }
    }
    tried.push(dir);
  }
  try {
    const mod = createRequire(import.meta.url)('playwright');
    if (mod.chromium) return mod;
  } catch {
    // Not installed globally either.
  }
  die(`Playwright not found. Looked in:\n  ${tried.join('\n  ')}\n  Add it to the app's dev dependencies, or pass --playwright <folder>, or set "playwrightFrom" in the profile's frontend.config.json.`);
}

// Runs in the page. Returns the measurements for one width.
function measure({ touch, phone }) {
  const doc = document.documentElement;
  // The layout width. A phone browser zooms out to fit a page that is too wide, so innerWidth would hide the overflow.
  const vw = doc.clientWidth || window.innerWidth;
  const findings = [];
  const describe = (el) => {
    const id = el.id ? `#${el.id}` : '';
    const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 3).join('.')}` : '';
    const text = (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    return `<${el.tagName.toLowerCase()}${id}${cls}>${text ? ` "${text}"` : ''}`;
  };
  const styles = new WeakMap();
  const style = (el) => {
    if (!styles.has(el)) styles.set(el, getComputedStyle(el));
    return styles.get(el);
  };
  const shown = (el, r) => {
    if (r.width <= 0 || r.height <= 0) return false;
    for (let p = el; p && p.nodeType === 1; p = p.parentElement) {
      const cs = style(p);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
    }
    return true;
  };
  // Inside something that scrolls or clips sideways on purpose (a table wrapper, a carousel).
  const inScroller = (el) => {
    for (let p = el.parentElement; p && p !== document.body && p !== doc; p = p.parentElement) {
      if (style(p).overflowX !== 'visible') return true;
    }
    return false;
  };
  const push = (rule, level, list, note) => {
    if (!list.length) return;
    findings.push({ rule, level, count: list.length, note, elements: list.slice(0, 6) });
  };

  // The viewport meta.
  const meta = document.querySelector('meta[name="viewport" i]')?.getAttribute('content') ?? null;
  if (!meta || !/width\s*=\s*device-width/i.test(meta)) {
    findings.push({ rule: 'viewport-meta', level: 'error', count: 1, note: meta ? `content="${meta}"` : 'the tag is missing', elements: [] });
  } else if (/user-scalable\s*=\s*(no|0)/i.test(meta) || /maximum-scale\s*=\s*1(\.0*)?(\D|$)/i.test(meta)) {
    findings.push({ rule: 'zoom-blocked', level: 'warn', count: 1, note: `content="${meta}"`, elements: [] });
  }

  // Sideways overflow.
  const scrolls = doc.scrollWidth > vw + 1;
  const sticking = [];
  const all = document.body ? document.body.querySelectorAll('*') : [];
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.right <= vw + 1) continue;
    if (!scrolls && r.left >= vw) continue; // parked off screen (a closed drawer)
    if (!shown(el, r) || inScroller(el)) continue;
    sticking.push(el);
  }
  // Keep the innermost culprits: a wide child explains its wide parents.
  const culprits = sticking.filter((el) => !sticking.some((other) => other !== el && el.contains(other)));
  const outBy = (el) => Math.round(el.getBoundingClientRect().right - vw);
  const overflowList = culprits.sort((a, b) => outBy(b) - outBy(a)).map((el) => `${describe(el)} sticks out by ${outBy(el)} px`);
  if (scrolls) {
    findings.push({ rule: 'overflow-x', level: 'error', count: Math.max(1, overflowList.length), note: `the page is ${doc.scrollWidth} px wide on a ${vw} px screen`, elements: overflowList.slice(0, 6) });
  } else push('cut-off', 'warn', overflowList, 'crosses the right edge and is cut');

  // Controls: size of the touch target.
  if (touch) {
    const tooSmall = [];
    const small = [];
    const controls = document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [onclick]');
    for (const el of controls) {
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      const cs = style(el);
      if (cs.pointerEvents === 'none') continue;
      let r = el.getBoundingClientRect();
      if (!shown(el, r)) continue;
      if (r.width <= 1 || r.height <= 1) continue; // visually hidden until focused
      if (r.left >= vw || r.right <= 0) continue;
      // A link inside a sentence is exempt (WCAG 2.5.8).
      if (el.tagName === 'A' && cs.display === 'inline' && el.parentElement && el.parentElement.innerText.trim().length > el.innerText.trim().length) continue;
      // A checkbox or radio is as large as its label.
      if (el.labels && el.labels.length) {
        const lr = el.labels[0].getBoundingClientRect();
        if (lr.width * lr.height > r.width * r.height) r = lr;
      }
      const side = Math.min(r.width, r.height);
      const line = `${describe(el)} is ${Math.round(r.width)} x ${Math.round(r.height)} px`;
      if (side < 24) tooSmall.push(line);
      else if (side < 44) small.push(line);
    }
    push('tap-target', 'error', tooSmall, 'smaller than 24 x 24 px');
    push('tap-target', 'warn', small, 'smaller than 44 x 44 px');
  }

  // Text.
  const zoom = [];
  if (phone) {
    for (const el of document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="button"]):not([type="submit"]), select, textarea')) {
      const r = el.getBoundingClientRect();
      if (!shown(el, r)) continue;
      const size = parseFloat(style(el).fontSize);
      if (size < 16) zoom.push(`${describe(el)} has ${size} px text`);
    }
  }
  push('input-zoom', 'warn', zoom, 'under 16 px: iOS zooms the page on focus');
  const tiny = [];
  const cut = [];
  for (const el of all) {
    let ownText = false;
    for (const node of el.childNodes) {
      if (node.nodeType === 3 && node.nodeValue.trim()) {
        ownText = true;
        break;
      }
    }
    if (!ownText) continue;
    const r = el.getBoundingClientRect();
    if (!shown(el, r) || r.width <= 1 || r.height <= 1) continue;
    const cs = style(el);
    const size = parseFloat(cs.fontSize);
    if (size < 12) tiny.push(`${describe(el)} is ${size} px`);
    if (cs.whiteSpace === 'nowrap' && (cs.overflowX === 'hidden' || cs.overflowX === 'clip') && cs.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 1) {
      cut.push(`${describe(el)} loses ${el.scrollWidth - el.clientWidth} px of text`);
    }
  }
  push('small-text', 'warn', tiny, 'under 12 px');
  push('text-cut', 'warn', cut, 'cut without an ellipsis');
  return { innerWidth: vw, pageWidth: doc.scrollWidth, findings };
}

const { chromium } = loadPlaywright();
let browser;
try {
  browser = await chromium.launch();
} catch (error) {
  die(`could not start Chromium: ${String(error.message).split('\n')[0]}\n  Install the browser with the project's Playwright (its "install chromium" command).`);
}

const results = [];
try {
  if (!options['--no-shots']) mkdirSync(outDir, { recursive: true });
  for (const scheme of schemes) {
    for (const width of widths) {
      const phone = width <= 480;
      const touch = width <= 1024;
      const context = await browser.newContext({
        viewport: { width, height: phone ? 740 : width <= 1024 ? 1024 : 900 },
        deviceScaleFactor: 1,
        isMobile: phone,
        hasTouch: touch,
        colorScheme: scheme,
        ...(options['--storage-state'] ? { storageState: options['--storage-state'] } : {}),
      });
      for (const glob of options['--block']) await context.route(glob, (route) => route.abort());
      for (const p of pages) {
        const page = await context.newPage();
        const scriptErrors = [];
        page.on('pageerror', (error) => scriptErrors.push(String(error.message).split('\n')[0].slice(0, 160)));
        const entry = { name: p.name, url: p.url, width, scheme, findings: [], shot: null };
        try {
          const response = await page.goto(p.url, { waitUntil: 'load', timeout: 30000 });
          await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
          if (options['--wait-for']) await page.waitForSelector(options['--wait-for'], { state: 'visible', timeout: 15000 });
          if (waitMs) await page.waitForTimeout(waitMs);
          const status = response ? response.status() : 0;
          if (status >= 400) entry.findings.push({ rule: 'load', level: 'error', count: 1, note: `the page answered ${status}`, elements: [] });
          const landed = new URL(page.url());
          const asked = new URL(p.url);
          if (landed.origin + landed.pathname !== asked.origin + asked.pathname) {
            entry.findings.push({ rule: 'redirected', level: 'warn', count: 1, note: `ended on ${landed.pathname}: this is not the page you asked for`, elements: [] });
          }
          if (status < 400) {
            const measured = await page.evaluate(measure, { touch, phone });
            entry.pageWidth = measured.pageWidth;
            entry.findings.push(...measured.findings);
          }
          if (scriptErrors.length) entry.findings.push({ rule: 'page-error', level: 'warn', count: scriptErrors.length, note: 'uncaught script error', elements: [...new Set(scriptErrors)].slice(0, 3) });
          if (!options['--no-shots']) {
            const file = path.join(outDir, `${p.name}-${width}${schemes.length > 1 || scheme === 'dark' ? `-${scheme}` : ''}.png`);
            await page.screenshot({ path: file, fullPage: true });
            entry.shot = path.relative(root, file).split(path.sep).join('/');
          }
        } catch (error) {
          entry.findings.push({ rule: 'load', level: 'error', count: 1, note: String(error.message).split('\n')[0].slice(0, 200), elements: [] });
        }
        results.push(entry);
        await page.close();
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
}

const count = (level) => results.reduce((n, r) => n + r.findings.filter((f) => f.level === level).length, 0);
const errors = count('error');
const warnings = count('warn');
const report = { widths, schemes, errors, warnings, results };
if (!options['--no-shots']) writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);

if (options['--json']) console.log(JSON.stringify(report, null, 2));
else {
  for (const p of pages) {
    console.log(`\n${p.name}  ${p.url}`);
    for (const r of results.filter((x) => x.name === p.name)) {
      const bad = r.findings.filter((f) => f.level === 'error').length;
      const warn = r.findings.filter((f) => f.level === 'warn').length;
      const state = bad ? `${bad} error(s)` : warn ? `${warn} warning(s)` : 'ok';
      console.log(`  ${String(r.width).padStart(4)} px${schemes.length > 1 ? ` ${r.scheme}` : ''}: ${state}${r.shot ? `  ${r.shot}` : ''}`);
      for (const f of r.findings) {
        console.log(`      ${f.level === 'error' ? 'ERROR' : 'warn '} ${f.rule}: ${f.count > 1 ? `${f.count} elements, ` : ''}${f.note}`);
        for (const el of f.elements) console.log(`            ${el}`);
        if (f.count > f.elements.length && f.elements.length) console.log(`            ... and ${f.count - f.elements.length} more`);
      }
    }
  }
  console.log(`\nharness-screens: ${pages.length} page(s) at ${widths.length} width(s)${schemes.length > 1 ? ', light and dark' : ''}: ${errors} error(s), ${warnings} warning(s).${options['--no-shots'] ? '' : ` Screenshots and report.json: ${path.relative(root, outDir).split(path.sep).join('/') || '.'}`}`);
  console.log('Measured: sideways overflow, touch targets, field text size, small or cut text. Not measured: contrast, spacing, the look, states you did not open. Open the screenshots.');
}
// macOS cuts piped output at 64 KB when the process exits before it is written.
await new Promise((done) => process.stdout.write('', done));
process.exit(errors ? 1 : 0);
