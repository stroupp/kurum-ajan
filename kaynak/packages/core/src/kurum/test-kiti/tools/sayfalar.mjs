#!/usr/bin/env node
// Finds the pages of a React project from its code: which route opens which file. For each page it
// runs the test id audit and says how much work the page is.
//
//   node tools/sayfalar.mjs --ui <ui project root> [--json]
//
// Reads: <Route path element|component>, nested routes, route objects ({ path, element|component|lazy,
// children }), maps ('/x': () => import('./x')). Without any route it falls back to the page folders
// (src/pages, src/views, src/screens, src/mfe ...). It works by patterns, so a page can be missed or
// listed wrongly; the list is meant to be reviewed. Result: target/flow/sayfalar.json. Changes nothing.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config, ensureDir, flowDir, journal, kitRoot, loadEnv, parseArgs, startRun } from './lib.mjs';
import { loadAliases, resolveSpecifier } from './moduller.mjs';
import { slugTokens } from './naming.mjs';

loadEnv();
startRun('sayfalar');
const { options } = parseArgs();
const uiRoot = path.resolve(String(options.ui ?? process.env.HEAL_UI_ROOT ?? '.'));
const PAGE_LIMIT = 400;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'target', 'coverage', 'public', 'test', 'tests', '__tests__', '__mocks__', 'stories', 'e2e', 'cypress']);
const PAGE_DIRS = /^(pages|views|screens|mfe|containers|modules|features|apps)$/i;
// Components that wrap a page without being one.
const WRAPPER = /^(Suspense|Fragment|StrictMode|ErrorBoundary|Navigate|Redirect|Outlet|Routes?|Switch|.*(Provider|Guard|Layout|Boundary|Wrapper|Route)|Require\w*|Protected\w*|Private\w*|With[A-Z]\w*)$/;
const aliases = loadAliases(uiRoot, config().importAliases);
const cache = new Map();

if (!existsSync(uiRoot)) {
  console.error(`UI projesi bulunamadı: ${uiRoot}`);
  process.exit(2);
}

// ---------- source files ----------

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name.toLowerCase()) && !entry.name.startsWith('.')) walk(path.join(dir, entry.name), out);
    } else if (/\.(jsx?|tsx?|mjs)$/.test(entry.name) && !/\.(test|spec|stories|d)\.\w+$/.test(entry.name)) out.push(path.join(dir, entry.name));
  }
  return out;
}

/** Source without comments; strings keep their text ("http://x" is not a comment). */
function read(file) {
  if (!cache.has(file)) {
    cache.set(file, readFileSync(file, 'utf8').replace(/("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (_, text) => text ?? ''));
  }
  return cache.get(file);
}

/** Index just after the bracket that closes the one at `open`. */
function closing(source, open) {
  const pairs = { '{': '}', '(': ')', '[': ']' };
  const stack = [];
  for (let i = open; i < source.length; i++) {
    const char = source[i];
    if (char === '"' || char === "'" || char === '`') {
      for (i++; i < source.length && source[i] !== char; i++) if (source[i] === '\\') i++;
    } else if (pairs[char]) stack.push(pairs[char]);
    else if (char === stack.at(-1)) {
      stack.pop();
      if (stack.length === 0) return i + 1;
    }
  }
  return source.length;
}

/** Index of the "{" that encloses position `at`, or -1. */
function enclosing(source, at) {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    if (source[i] === '}') depth++;
    else if (source[i] === '{' && depth-- === 0) return i;
  }
  return -1;
}

// ---------- names to files ----------

/** Where a component name of a file comes from: { specifier, name }. */
function originOf(file, component) {
  const source = read(file);
  const lazy = new RegExp(`\\b(?:const|let|var)\\s+${component}\\b[^=\\n]*=\\s*[\\w.]*\\(?[\\s\\S]{0,120}?import\\(\\s*['"\`]([^'"\`]+)['"\`]\\s*\\)([^;\\n]{0,160})`).exec(source);
  if (lazy) return { specifier: lazy[1], name: /default\s*:\s*\w+\.(\w+)/.exec(lazy[2])?.[1] ?? 'default' };
  for (const match of source.matchAll(/import\s+(?:type\s+)?([^'"]*?)\s+from\s+['"]([^'"]+)['"]/g)) {
    const named = /\{([^}]*)\}/.exec(match[1])?.[1] ?? '';
    for (const part of named.split(',')) {
      const [from, local = from] = part.trim().split(/\s+as\s+/);
      if (local === component) return { specifier: match[2], name: from };
    }
    if (match[1].replace(/\{[^}]*\}/, '').split(',').map(part => part.trim()).includes(component)) return { specifier: match[2], name: 'default' };
  }
  return undefined;
}

/** Follows files that only pass a component on (index.ts with "export { X } from './X'"). */
function follow(file, name, depth = 0) {
  if (!file || depth > 3) return file;
  const source = read(file);
  for (const match of source.matchAll(/export\s+\{([^}]*)\}\s+from\s+['"]([^'"]+)['"]/g)) {
    for (const part of match[1].split(',')) {
      const [from, local = from] = part.trim().split(/\s+as\s+/);
      if (local !== name) continue;
      return follow(resolveSpecifier(path.dirname(file), match[2], aliases).file, from, depth + 1) ?? file;
    }
  }
  if (name !== 'default') {
    if (new RegExp(`export\\s+(?:default\\s+)?(?:const|let|function|class|async function)\\s+${name}\\b`).test(source)) return file;
    for (const match of source.matchAll(/export\s+\*\s+from\s+['"]([^'"]+)['"]/g)) {
      const next = resolveSpecifier(path.dirname(file), match[1], aliases).file;
      if (next && new RegExp(`\\b${name}\\b`).test(read(next))) return follow(next, name, depth + 1);
    }
  }
  // import X from './X'; export default X;
  const passed = /export\s+default\s+(\w+)\s*;?\s*$/.exec(source.trim())?.[1];
  if (passed && source.length < 600) {
    const origin = originOf(file, passed);
    const next = origin && resolveSpecifier(path.dirname(file), origin.specifier, aliases).file;
    if (next) return follow(next, origin.name, depth + 1);
  }
  return file;
}

function fileOf(file, component) {
  const origin = originOf(file, component);
  if (!origin) return new RegExp(`(?:function|const|class)\\s+${component}\\b`).test(read(file)) ? file : undefined;
  return follow(resolveSpecifier(path.dirname(file), origin.specifier, aliases).file, origin.name);
}

/** The page file an expression points at: <Page/>, Page, () => import('./Page'), lazy(() => import(...)). */
function target(file, expression) {
  const direct = /import\(\s*['"`]([^'"`]+)['"`]\s*\)/.exec(expression);
  if (direct) return follow(resolveSpecifier(path.dirname(file), direct[1], aliases).file, 'default');
  const tags = [...expression.matchAll(/<([A-Z]\w*)/g)].map(match => match[1]).filter(name => !WRAPPER.test(name));
  const names = tags.length ? tags.reverse() : [/^\s*\(?\s*([A-Z]\w*)\s*\)?\s*$/.exec(expression)?.[1]].filter(Boolean);
  for (const name of names) {
    const found = !WRAPPER.test(name) && fileOf(file, name);
    if (found) return found;
  }
  return undefined;
}

/** A route path written as text or as a constant (ROUTES.LIMITS). */
function pathText(file, raw) {
  const text = raw.trim();
  const literal = /^(['"`])([\s\S]*)\1$/.exec(text);
  if (literal) return literal[2].replace(/\$\{[^}]*\}/g, ':deger');
  const key = /(\w+)$/.exec(text)?.[1];
  const holder = /^(\w+)/.exec(text)?.[1];
  if (!key || !/^[\w.]+$/.test(text)) return undefined;
  const origin = originOf(file, holder);
  const places = [file, origin && follow(resolveSpecifier(path.dirname(file), origin.specifier, aliases).file, origin.name)].filter(Boolean);
  for (const place of places) {
    const value = new RegExp(`\\b${key}\\b['"]?\\s*[:=]\\s*(['"\`])([^'"\`]*)\\1`).exec(read(place))?.[2];
    if (value !== undefined) return value.replace(/\$\{[^}]*\}/g, ':deger');
  }
  return undefined;
}

const join = (parent, child) => (child.startsWith('/') ? child : `${parent.replace(/\/\*?$/, '')}/${child}`).replace(/\/\*$/, '').replace(/\/{2,}/g, '/') || '/';

// ---------- routes ----------

const found = new Map(); // file -> { rota, dosya }
function add(route, file, source) {
  if (!file || route === undefined || /\*/.test(route) || /(^|\/)(404|not-?found|error|403|401)$/i.test(route)) return;
  const rota = route.startsWith('/') ? route : `/${route}`;
  const old = found.get(file);
  if (!old) found.set(file, { rota, dosya: file, kaynak: source, diger: [] });
  // The same file under two addresses is one page; the shortest address without a parameter is kept.
  else if (old.rota !== rota) {
    const better = Number(/:/.test(old.rota)) - Number(/:/.test(rota)) || old.rota.length - rota.length;
    if (better > 0) { old.diger.push(old.rota); old.rota = rota; } else old.diger.push(rota);
  }
}

/** <Route path="..." element={...}> trees. */
function jsxRoutes(file) {
  const source = read(file);
  const stack = [];
  const pattern = /<(\/?)(\w*Route)\b/g;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    if (match[1]) { stack.pop(); continue; }
    const attributes = {};
    let i = pattern.lastIndex;
    let selfClosing = false;
    while (i < source.length) {
      const char = source[i];
      if (char === '>') { i++; break; }
      if (char === '/' && source[i + 1] === '>') { selfClosing = true; i += 2; break; }
      const name = /^[\w-]+/.exec(source.slice(i, i + 60))?.[0];
      if (!name) { i++; continue; }
      i += name.length;
      const equals = /^\s*=\s*/.exec(source.slice(i, i + 20))?.[0];
      if (!equals) { attributes[name] = 'true'; continue; }
      i += equals.length;
      const end = source[i] === '{' ? closing(source, i) : source.indexOf(source[i], i + 1) + 1;
      if (end <= i) break;
      attributes[name] = source[i] === '{' ? source.slice(i + 1, end - 1) : source.slice(i, end);
      i = end;
    }
    const parent = stack.at(-1) ?? '';
    const own = attributes.path === undefined ? undefined : pathText(file, attributes.path);
    const full = own === undefined ? parent : join(parent, own);
    const nested = selfClosing ? '' : source.slice(i, source.indexOf(`</${match[2]}`, i));
    const page = [attributes.element, attributes.component, attributes.Component, attributes.render, attributes.lazy].find(Boolean)
      ?? (nested && !/<\w*Route\b/.test(nested) ? nested : undefined);
    // A route with nested routes is the frame around them, not a page.
    if (page && (own !== undefined || attributes.index) && !(nested && /<\w*Route\b/.test(nested))) add(full || '/', target(file, page), file);
    if (!selfClosing) stack.push(full);
    pattern.lastIndex = i;
  }
}

/** { path: '...', element: <X/>, children: [...] } objects. */
function objectRoutes(file) {
  const source = read(file);
  const nodes = [];
  for (const match of source.matchAll(/(?<![\w.])path\s*:\s*((['"`])[^'"`]*\2|[A-Za-z_][\w.]*)/g)) {
    const start = enclosing(source, match.index);
    if (start < 0) continue;
    const end = closing(source, start);
    nodes.push({ start, end, path: pathText(file, match[1]) });
  }
  for (const node of nodes) {
    if (node.path === undefined) continue;
    let text = source.slice(node.start + 1, node.end - 1);
    const children = /\b(children|routes|childRoutes)\s*:\s*\[/.exec(text);
    const nested = children && /\bpath\s*:/.test(text.slice(children.index));
    if (children) {
      const open = children.index + children[0].length - 1;
      text = text.slice(0, children.index) + text.slice(closing(text, open));
    }
    const key = /\b(?:element|component|Component|lazy|loader|page|screen|render|main)\s*:\s*/.exec(text);
    if (!key || nested) continue;
    const value = text.slice(key.index + key[0].length);
    let end = 0;
    for (; end < value.length && value[end] !== ','; end++) if ('({['.includes(value[end])) end = closing(value, end) - 1;
    const parents = nodes.filter(other => other !== node && other.start < node.start && other.end >= node.end).sort((a, b) => a.start - b.start);
    const full = [...parents.map(item => item.path ?? ''), node.path].reduce((base, part) => join(base, part), '');
    add(full, target(file, value.slice(0, end)), file);
  }
  // { index: true, element: <Home/> } is left out: its address is the parent's, which the frame shows.
}

/** { '/limits': () => import('./limits') } and { '/limits': LimitsPage } maps. */
function mapRoutes(file) {
  const source = read(file);
  for (const match of source.matchAll(/(['"`])(\/[^'"`\s]*)\1\s*:\s*((?:lazy\(\s*)?\(\s*\)\s*=>\s*import\([^)]*\)|[A-Z]\w*(?=\s*[,}\n]))/g)) add(match[2], target(file, match[3]), file);
}

const sources = walk(existsSync(path.join(uiRoot, 'src')) ? path.join(uiRoot, 'src') : uiRoot);
for (const file of sources) {
  const source = read(file);
  if (/<\w*Route\b/.test(source)) jsxRoutes(file);
  if (/(?<![\w.])path\s*:/.test(source) && /element|omponent|lazy|import\(/.test(source)) objectRoutes(file);
  if (/['"`]\/[^'"`\s]*['"`]\s*:/.test(source)) mapRoutes(file);
}

let method = 'rota';
if (found.size === 0) {
  method = 'klasör';
  for (const file of sources) {
    const parts = path.relative(uiRoot, file).split(path.sep);
    const at = parts.findIndex(part => PAGE_DIRS.test(part));
    if (at < 0 || !/\.(jsx|tsx)$/.test(file) || !/export\s+default|export\s+(const|function)\s+[A-Z]/.test(read(file))) continue;
    const base = parts.at(-1).replace(/\.\w+$/, '');
    const inner = parts.length - at - 1;
    const folder = parts.at(-2);
    if (inner === 1 ? /^index$/i.test(base) === false : inner === 2 && (/^index$/i.test(base) || new RegExp(`^${folder}(Page|View|Screen)?$`, 'i').test(base))) {
      const target = follow(file, 'default');
      if (![...found.keys()].some(other => path.dirname(other) === path.dirname(target) && inner === 2)) add('', target, file);
    }
  }
  for (const page of found.values()) page.rota = '';
}

// ---------- names, modules, size ----------

function nameOf(file) {
  const base = path.basename(file).replace(/\.\w+$/, '');
  const name = /^index$/i.test(base) ? path.basename(path.dirname(file)) : base;
  return slugTokens(name.replace(/(Page|Screen|View|Container)$/, '') || name).join('-') || 'sayfa';
}

function moduleOf(page) {
  const parts = path.relative(uiRoot, page.dosya).split(path.sep);
  const at = parts.findIndex(part => PAGE_DIRS.test(part));
  const folders = at < 0 ? [] : parts.slice(at + 1, -1);
  const own = folders.length > 1 ? folders[0] : page.rota.split('/').filter(part => part && !part.startsWith(':')).length > 1 ? page.rota.split('/').filter(Boolean)[0] : folders[0];
  return slugTokens(own ?? 'genel').join('-') || 'genel';
}

const pages = [];
const taken = new Set(['giris']); // the opening test of the project owns this name
for (const page of [...found.values()].slice(0, PAGE_LIMIT)) {
  const module = moduleOf(page);
  let name = nameOf(page.dosya);
  if (taken.has(name)) name = `${module}-${name}`;
  for (let i = 2; taken.has(name); i++) name = `${name.replace(/-\d+$/, '')}-${i}`;
  taken.add(name);
  const entry = path.relative(uiRoot, page.dosya).replaceAll('\\', '/');
  const plan = path.join(ensureDir(flowDir), `${name}-plan.json`);
  const audit = spawnSync(process.execPath, [path.join(kitRoot, 'tools', 'audit-testids.mjs'), '--ui', uiRoot, '--entry', entry, '--page', name, '--plan', plan], { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  const out = { ad: name, modul: module, rota: page.rota, dosya: entry, parametreli: /:/.test(page.rota), diger: page.diger };
  if (audit.status !== 0) {
    pages.push({ ...out, hata: (audit.stderr || audit.stdout || 'denetim çalışmadı').trim().split('\n').at(-1).slice(0, 200) });
    continue;
  }
  const { items, files } = JSON.parse(readFileSync(plan, 'utf8'));
  const open = items.filter(item => !item.existing);
  const kinds = kind => items.filter(item => kind.includes(item.kind)).length;
  const inputs = kinds(['input', 'select', 'checkbox', 'radio', 'upload']);
  const active = inputs + kinds(['button', 'link', 'tab', 'menu']);
  pages.push({
    ...out,
    tur: /(^|-)(login|giris|signin|oturum)(-|$)/.test(name) ? 'giriş' : inputs >= 2 ? 'form' : kinds(['table', 'row', 'list', 'item']) ? 'liste' : 'görüntüleme',
    zorluk: active <= 12 && files.length <= 6 ? 'kolay' : active > 35 || files.length > 25 ? 'zor' : 'orta',
    dosyaSayisi: files.length,
    id: { toplam: items.length, var: items.length - open.length, eklenebilir: open.filter(item => item.apply).length, elle: open.filter(item => !item.apply).length }
  });
}
const RANK = { kolay: 0, orta: 1, zor: 2 };
pages.sort((a, b) => Number(Boolean(a.hata)) - Number(Boolean(b.hata)) || Number((a.id?.eklenebilir ?? 0) > 0) - Number((b.id?.eklenebilir ?? 0) > 0)
  || (RANK[a.zorluk] ?? 3) - (RANK[b.zorluk] ?? 3) || a.modul.localeCompare(b.modul, 'tr') || a.ad.localeCompare(b.ad, 'tr'));

// "#/limits" addresses: a test that opens a page directly needs to know.
const hash = sources.some(file => /\b(HashRouter|createHashRouter|createWebHashHistory|createHashHistory)\b|location\.hash\b/.test(read(file)));
const result = { yontem: method, yonlendirme: hash ? 'hash' : 'yol', toplam: found.size, sayfalar: pages };
writeFileSync(path.join(ensureDir(flowDir), 'sayfalar.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
journal({ tool: 'sayfalar', method, pages: pages.length, ready: pages.filter(page => page.id && page.id.eklenebilir === 0).length });
if (options.json) console.log(JSON.stringify(result));
else {
  console.log(`${pages.length} sayfa bulundu (${method === 'rota' ? 'adres tanımlarından' : 'klasör adlarından'}).\n`);
  console.log('| Sayfa | Modül | Adres | Tür | Zorluk | Test-id | Dosya |\n|---|---|---|---|---|---|---|');
  for (const page of pages) console.log(`| ${page.ad} | ${page.modul} | ${page.rota || '-'} | ${page.tur ?? '-'} | ${page.zorluk ?? page.hata} | ${page.id ? `${page.id.var}/${page.id.toplam}` : '-'} | ${page.dosya} |`);
}
