#!/usr/bin/env node
// Finds the pages of a React project from its code: which route opens which file. For each page it
// runs the test id audit and says how much work the page is.
//
//   node tools/sayfalar.mjs --ui <ui project root> [--json]
//
// Reads: <Route path element|component>, nested routes (also when they are in other files), route objects
// ({ path, element|component|lazy, children }), maps ('/x': () => import('./x')), router basename. Without any route it falls back to the page folders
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

/** `${path}` and `${match.url}`: React Router 5's own way to say "the address this component was opened at". */
const PARENT = /^(?:props\.)?(?:\w+\.)?(?:path|url|pathname|pathnameBase)$/;

/**
 * A route path written as text or as a constant (ROUTES.LIMITS, `${ROUTES.LIMITS}/detail`). A path that starts from the
 * address of the parent begins with "./".
 */
function pathText(file, raw, depth = 0) {
  const text = raw.trim();
  if (PARENT.test(text)) return './';
  const literal = /^(['"`])([\s\S]*)\1$/.exec(text);
  if (literal) return literal[1] === '`' ? templateText(file, literal[2], depth) : literal[2];
  const key = /(\w+)$/.exec(text)?.[1];
  const holder = /^(\w+)/.exec(text)?.[1];
  if (!key || !/^[\w.]+$/.test(text) || depth > 3) return undefined;
  const origin = originOf(file, holder);
  const places = [file, origin && follow(resolveSpecifier(path.dirname(file), origin.specifier, aliases).file, origin.name)].filter(Boolean);
  for (const place of places) {
    const value = new RegExp(`\\b${key}\\b['"]?\\s*[:=]\\s*(['"\`])([^'"\`]*)\\1`).exec(read(place));
    if (value) return value[1] === '`' ? templateText(place, value[2], depth + 1) : value[2];
  }
  return undefined;
}

function templateText(file, text, depth) {
  const parent = /^\$\{([^}]*)\}/.exec(text)?.[1];
  if (parent !== undefined && PARENT.test(parent.trim())) return `./${templateText(file, text.slice(parent.length + 3), depth).replace(/^\//, '')}`;
  return text.replace(/\$\{([^}]*)\}/g, (_, inner) => pathText(file, inner, depth + 1)?.replace(/^\.\//, '') ?? ':deger');
}

/** Paths inside one file; '' is the address the file itself is opened at. */
const join = (parent, child) => (child.startsWith('/') ? child : `${parent.replace(/\/\*?$/, '')}/${child.replace(/^\.\//, '')}`).replace(/\/\*$/, '').replace(/\/{2,}/g, '/').replace(/\/$/, '');

// ---------- routes ----------

// Routes are often spread over files: <Route path="/limits/*" element={<Limits/>}/> in one, the pages of Limits in
// another; or { path: '/limits', children: limitRoutes }. So routes are first collected with the group (file and list)
// they stand in, then every group gets the address it is mounted at.
const routes = []; // { group, path, absolute, target }
const mounts = []; // { child, parent, path }
const groupKey = (file, name = '') => `${file}#${name}`;
const fileOfGroup = key => key.slice(0, key.lastIndexOf('#'));
/** React Router 5 (<Switch>) writes nested addresses in full; 6 counts them from the parent route. */
const fullPaths = file => !/<Routes\b|\buseRoutes\s*\(|\bcreate\w*Router\s*\(|\bRouterProvider\b/.test(read(file));

function record(file, group, local, absolute, page) {
  if (/\*/.test(local) || /(^|\/)(404|not-?found|error|403|401)$/i.test(local)) return;
  const file2 = target(file, page);
  if (file2) routes.push({ group, path: local, absolute, target: file2 });
}

/** <Route path="..." element={...}> trees. */
function jsxRoutes(file) {
  const source = read(file);
  const stack = [];
  const full = fullPaths(file);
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
    const local = own === undefined ? parent : own === '*' ? '*' : join(parent, own);
    const nested = selfClosing ? '' : source.slice(i, source.indexOf(`</${match[2]}`, i));
    const page = [attributes.element, attributes.component, attributes.Component, attributes.render, attributes.lazy].find(Boolean)
      ?? (nested && !/<\w*Route\b/.test(nested) ? nested : undefined);
    // A route with nested routes is the frame around them, not a page.
    if (page && (own !== undefined || attributes.index) && !(nested && /<\w*Route\b/.test(nested))) record(file, groupKey(file), local, full && Boolean(own?.startsWith('/')), page);
    if (!selfClosing) stack.push(local);
    pattern.lastIndex = i;
  }
}

/** The list a position of a file stands in: `limitRoutes` for `export const limitRoutes = [ ... ]`. */
function listsOf(source) {
  return [...source.matchAll(/\b(?:const|let|var)\s+(\w+)\b[^=;\n]{0,200}=\s*(?:\w+(?:<[^>()]*>)?\(\s*)?(?=[[{])/g)].map(match => {
    const start = match.index + match[0].length;
    return { name: match[1], start, end: closing(source, start) };
  });
}
const listAt = (lists, at) => lists.filter(item => item.start <= at && item.end > at).sort((a, b) => a.start - b.start)[0]?.name ?? '';

/** Where a route list named in this file is written: its own group. */
function listGroup(file, name) {
  if (new RegExp(`\\b(?:const|let|var)\\s+${name}\\b`).test(read(file))) return groupKey(file, name);
  const origin = originOf(file, name);
  const written = origin && resolveSpecifier(path.dirname(file), origin.specifier, aliases).file;
  if (!written) return undefined;
  const place = origin.name === 'default' ? written : follow(written, origin.name);
  return groupKey(place, origin.name === 'default' ? /export\s+default\s+(\w+)\s*;?/.exec(read(place))?.[1] ?? '' : origin.name);
}

/** { path: '...', element: <X/>, children: [...] } objects. */
function objectRoutes(file) {
  const source = read(file);
  const lists = listsOf(source);
  const nodes = [];
  for (const match of source.matchAll(/(?<![\w.])(?:path\s*:\s*((['"`])[^'"`]*\2|[A-Za-z_][\w.]*)|index\s*:\s*true\b)/g)) {
    const start = enclosing(source, match.index);
    if (start < 0) continue;
    nodes.push({ start, end: closing(source, start), path: match[1] === undefined ? '' : pathText(file, match[1]) });
  }
  const around = (at, end = at + 1) => nodes.filter(other => other.start < at && other.end >= end).sort((a, b) => a.start - b.start);
  const address = (parents, own = '') => [...parents.map(item => item.path ?? ''), own].filter(Boolean).reduce((base, part) => join(base, part), '');
  for (const node of nodes) {
    if (node.path === undefined) continue;
    const parents = around(node.start, node.end).filter(other => other !== node);
    const local = node.path === '*' ? '*' : address(parents, node.path);
    let text = source.slice(node.start + 1, node.end - 1);
    const children = /\b(children|routes|childRoutes)\s*:\s*\[/.exec(text);
    const nested = children && /\b(?:path\s*:|index\s*:\s*true|\.\.\.\w)/.test(text.slice(children.index));
    if (children) {
      const open = children.index + children[0].length - 1;
      text = text.slice(0, children.index) + text.slice(closing(text, open));
    }
    const shared = /\b(?:children|routes|childRoutes)\s*:\s*([A-Za-z_]\w*)\s*(?=[,}\n]|$)/.exec(text)?.[1];
    if (shared) mounts.push({ child: listGroup(file, shared), parent: groupKey(file, listAt(lists, node.start)), path: local });
    const key = /\b(?:element|component|Component|lazy|loader|page|screen|render|main)\s*:\s*/.exec(text);
    if (!key || nested || shared) continue;
    const value = text.slice(key.index + key[0].length);
    let end = 0;
    for (; end < value.length && value[end] !== ','; end++) if ('({['.includes(value[end])) end = closing(value, end) - 1;
    record(file, groupKey(file, listAt(lists, node.start)), local, false, value.slice(0, end));
  }
  // [...limitRoutes, ...cardRoutes]
  for (const match of source.matchAll(/(?<=[[,]\s*)\.\.\.([A-Za-z_]\w*)\s*(?=[,\]])/g)) mounts.push({ child: listGroup(file, match[1]), parent: groupKey(file, listAt(lists, match.index)), path: address(around(match.index)) });
}

/** { '/limits': () => import('./limits') } and { '/limits': LimitsPage } maps. */
function mapRoutes(file) {
  const source = read(file);
  for (const match of source.matchAll(/(['"`])(\/[^'"`\s]*)\1\s*:\s*((?:lazy\(\s*)?\(\s*\)\s*=>\s*import\([^)]*\)|[A-Z]\w*(?=\s*[,}\n]))/g)) record(file, groupKey(file), join('', match[2]), false, match[3]);
}

const sources = walk(existsSync(path.join(uiRoot, 'src')) ? path.join(uiRoot, 'src') : uiRoot);
for (const file of sources) {
  const source = read(file);
  if (/<\w*Route\b/.test(source)) jsxRoutes(file);
  if (/(?<![\w.])(?:path|children)\s*:/.test(source) && /element|omponent|lazy|import\(|\.\.\.\w|children\s*:\s*\w/.test(source)) objectRoutes(file);
  if (/['"`]\/[^'"`\s]*['"`]\s*:/.test(source)) mapRoutes(file);
}

/** <BrowserRouter basename="/portal"> and createBrowserRouter(routes, { basename: '/portal' }). */
const bases = sources.flatMap(file => [...read(file).matchAll(/<\w*Router\b[^>]*?\bbasename\s*=\s*(?:\{([^}]*)\}|("[^"]*"|'[^']*'))|\bbasename\s*:\s*((['"`])[^'"`]*\4|[A-Za-z_][\w.]*)/g)].flatMap(match => {
  const text = pathText(file, match[1] ?? match[2] ?? match[3]);
  const value = text && !/^\.\/|:deger/.test(text) ? `/${text.replace(/^\/|\/$/g, '')}` : '/';
  return value === '/' ? [] : [{ file, value, depth: depths(file) }];
}));

/** How many imports away every file is from this one. */
function depths(start) {
  const seen = new Map([[start, 0]]);
  for (const [file, depth] of seen) {
    if (depth > 12 || !/\.(jsx?|tsx?|mjs)$/.test(file)) continue;
    for (const match of read(file).matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"`]([^'"`]+)['"`]/g)) {
      const next = resolveSpecifier(path.dirname(file), match[1], aliases).file;
      if (next && !seen.has(next)) seen.set(next, depth + 1);
    }
  }
  return seen;
}
function baseOf(file) {
  const near = bases.filter(item => item.depth.has(file)).sort((a, b) => a.depth.get(file) - b.depth.get(file))[0];
  return near?.value ?? (new Set(bases.map(item => item.value)).size === 1 ? bases[0].value : '');
}

/** The routes a component shows itself. When one of them has the component's own address, that one is the page. */
const inner = new Map();
function innerRoutes(file) {
  if (!inner.has(file)) inner.set(file, /<\w*Route\b|\buseRoutes\s*\(/.test(read(file)) ? routes.filter(item => fileOfGroup(item.group) === file) : []);
  return inner.get(file);
}
for (const item of routes) if (item.target !== fileOfGroup(item.group) && innerRoutes(item.target).length) mounts.push({ child: groupKey(item.target), parent: item.group, path: item.path, absolute: item.absolute });

const under = (prefix, item) => (item.absolute || (prefix && (item.path === prefix || item.path.startsWith(`${prefix}/`))) ? item.path : `${prefix}${item.path}`);

/** The addresses a group is opened at: { prefix, base }. */
function places(group, seen = []) {
  if (seen.includes(group)) return [];
  const named = mounts.filter(item => item.child === group);
  const own = named.length ? named : mounts.filter(item => item.child === groupKey(fileOfGroup(group)));
  if (!own.length) return [{ prefix: '', base: baseOf(fileOfGroup(group)) }];
  return own.flatMap(item => places(item.parent, [...seen, group]).map(place => ({ ...place, prefix: under(place.prefix, item) })));
}

const found = new Map(); // file -> { rota, taban, dosya, diger }
function add(rota, taban, file) {
  const old = found.get(file);
  if (!old) found.set(file, { rota, taban, dosya: file, diger: [] });
  // The same file under two addresses is one page; the shortest address without a parameter is kept.
  else if (old.rota !== rota && !old.diger.includes(rota)) {
    const better = Number(/:/.test(old.rota)) - Number(/:/.test(rota)) || old.rota.length - rota.length;
    if (better > 0) { old.diger.push(old.rota); old.rota = rota; } else old.diger.push(rota);
  }
}
for (const item of routes) {
  for (const place of places(item.group)) {
    const rota = under(place.prefix, item);
    if (item.target !== fileOfGroup(item.group) && innerRoutes(item.target).some(own => own.path === '' || (own.absolute && own.path === rota))) continue;
    add(rota || '/', place.base, item.target);
  }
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
      if (![...found.keys()].some(other => path.dirname(other) === path.dirname(target) && inner === 2)) add('', '', target);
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
  const out = { ad: name, modul: module, rota: page.rota && `${page.taban}${page.rota === '/' && page.taban ? '' : page.rota}`, dosya: entry, parametreli: /:/.test(page.rota), diger: page.diger.map(rota => `${page.taban}${rota}`) };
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
