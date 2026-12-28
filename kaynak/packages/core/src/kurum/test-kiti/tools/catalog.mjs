// Component catalog: what the flow learned about every UI component it met.
//
// For each component (a design system component from a package, a local React component, or a custom
// element) it keeps, per page:
//   - how it is used in the source: the props passed and what kind of value each got
//   - the props the library declares (from its .d.ts or propTypes), when they can be found
//   - what it became in the DOM: tag, shadow root, inner interactive elements, whether the test id reached it
//   - which Selenide actions the Page Objects call on it
// tools/rapor.mjs --bilesenler shows it. The file (heal-bilesenler.json) holds names of components,
// props and types only: no prop values, no file paths, no code.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { catalogFile } from './lib.mjs';

export function loadCatalog() {
  try {
    return JSON.parse(readFileSync(catalogFile, 'utf8'));
  } catch {
    return { pages: {}, declared: {} };
  }
}

function saveCatalog(catalog) {
  try {
    writeFileSync(catalogFile, `${JSON.stringify(catalog, null, 1)}\n`, 'utf8');
  } catch {
    // The catalog must never break the tool that feeds it.
  }
}

/** From the audit: the component usages of one page, replacing what was known for that page. */
export function recordUsages(page, usages, declared) {
  const catalog = loadCatalog();
  const before = catalog.pages[page] ?? {};
  catalog.pages[page] = { ...before, usages };
  Object.assign(catalog.declared, declared);
  saveCatalog(catalog);
}

/** From the verify step: DOM shape by test id and Page Object actions by test id. */
export function recordRuntime(page, dom, actions) {
  const catalog = loadCatalog();
  catalog.pages[page] = { ...(catalog.pages[page] ?? {}), dom, actions };
  saveCatalog(catalog);
}

// ---------- props a library declares ----------

function packageDir(uiRoot, name) {
  for (let dir = uiRoot, i = 0; i < 6; i++, dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', name);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function listFiles(dir, keep, out = [], depth = 0) {
  if (out.length >= 1500 || depth > 8) return out;
  let names = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const name of names) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const entry = path.join(dir, name);
    let info;
    try { info = statSync(entry); } catch { continue; }
    if (info.isDirectory()) listFiles(entry, keep, out, depth + 1);
    else if (keep(entry) && info.size < 400 * 1024) out.push(entry);
  }
  return out;
}

function bodyAfter(source, from) {
  const open = source.indexOf('{', from);
  if (open < 0) return undefined;
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i);
  }
  return undefined;
}

/** Top-level members of an interface or object body as "name?: type". */
function members(body) {
  const out = [];
  let depth = 0;
  let current = '';
  let previous = '';
  for (const char of body.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')) {
    if ('{(<['.includes(char)) depth++;
    if ('})]'.includes(char) || (char === '>' && previous !== '=')) depth--; // "=>" is an arrow, not a closing bracket
    previous = char;
    if ((char === ';' || char === '\n' || char === ',') && depth === 0) {
      out.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  out.push(current);
  return out
    .map(line => /^\s*(?:readonly\s+)?['"]?([\w-]+)['"]?(\??)\s*:\s*([\s\S]+)$/.exec(line))
    .filter(Boolean)
    .map(match => `${match[1]}${match[2]}: ${match[3].replace(/\s+/g, ' ').trim().slice(0, 70)}`)
    .slice(0, 40);
}

/**
 * The props a package declares for a component: from `interface <Name>Props` / `type <Name>Props`
 * in its .d.ts files, or from `<Name>.propTypes = {...}` in its JavaScript. Best effort; [] if not found.
 */
export function declaredProps(uiRoot, packageName, component) {
  const dir = packageDir(uiRoot, packageName);
  if (!dir) return { found: false, why: 'paket node_modules altında yok' };
  const short = component.split('.').pop();
  const types = listFiles(dir, file => file.endsWith('.d.ts'));
  for (const file of types.sort((a, b) => Number(b.includes(short)) - Number(a.includes(short)))) {
    const source = readFileSync(file, 'utf8');
    const match = new RegExp(`(?:interface|type)\\s+${short}Props\\b[^{=]*=?\\s*`).exec(source);
    if (!match) continue;
    const body = bodyAfter(source, match.index);
    if (body) {
      const extended = /extends\s+([^{]+)\{/.exec(source.slice(match.index, match.index + 300))?.[1]?.replace(/\s+/g, ' ').trim();
      return { found: true, from: 'd.ts', props: members(body), extends: extended?.slice(0, 120) };
    }
  }
  const scripts = listFiles(dir, file => /\.(js|jsx|mjs|cjs)$/.test(file) && !file.endsWith('.min.js'));
  for (const file of scripts.sort((a, b) => Number(b.includes(short)) - Number(a.includes(short))).slice(0, 400)) {
    const source = readFileSync(file, 'utf8');
    const at = source.indexOf(`${short}.propTypes`);
    if (at < 0) continue;
    const body = bodyAfter(source, at);
    if (body) return { found: true, from: 'propTypes', props: members(body.replace(/PropTypes\./g, '')) };
  }
  return { found: false, why: types.length ? `${short}Props tanımı bulunamadı` : 'pakette .d.ts yok' };
}

// ---------- reading the catalog ----------

const NATIVE = ['input', 'select', 'textarea', 'button', 'a'];

/** What the DOM shape of one usage means for the test that touches it. */
export function shapeAdvice(dom, actions = []) {
  if (!dom) return 'id DOM\'a ulaşmadı: bileşen prop\'u aktarmıyor ya da hiçbir senaryo elemanı göstermedi';
  if (NATIVE.includes(dom.tag)) return `id doğrudan <${dom.tag}> üzerinde: eylemler doğrudan çalışır`;
  const inner = dom.inner ?? [];
  const typing = actions.some(action => /^(setValue|val|append|type|sendKeys|selectOption\w*|setSelected|uploadFile)$/.test(action));
  const descends = actions.some(action => /^(\$|\$\$|find|findAll)$/.test(action));
  if (inner.length === 0) {
    return dom.shadow ? `id <${dom.tag}> üzerinde, shadow root var ama içinde etkileşimli eleman görülmedi` : `id <${dom.tag}> sarmalayıcısında, içinde etkileşimli eleman yok: yalnızca tıklama ve doğrulama`;
  }
  const deep = inner.some(item => item.includes('@shadow'));
  return `id <${dom.tag}> sarmalayıcısında; iç eleman: ${inner.slice(0, 3).join(', ')}`
    + (descends ? ' -> test iç elemana iniyor ($), doğru kullanım'
      : typing ? ` -> yazma/seçme eylemi iç elemana yapılmalı${deep ? ' (iç eleman shadow root içinde)' : ''}`
      : deep ? ' (shadow root içinde)' : ' -> yazma/seçme gerekirse iç elemana inilmeli');
}

/** One entry per component, merged over all pages. */
export function summarize(catalog = loadCatalog()) {
  const components = new Map();
  for (const [page, data] of Object.entries(catalog.pages)) {
    for (const usage of data.usages ?? []) {
      const key = `${usage.source}/${usage.name}`;
      const entry = components.get(key) ?? {
        key, name: usage.name, source: usage.source, kinds: new Set(), pages: new Set(), usages: 0, withId: 0, reached: 0,
        props: new Map(), shapes: new Map(), actions: new Map(), advice: new Map(), children: 0, spread: 0
      };
      entry.usages++;
      entry.pages.add(page);
      if (usage.kind) entry.kinds.add(usage.kind);
      if (usage.children) entry.children++;
      for (const prop of usage.props ?? []) {
        if (prop.n === '...') { entry.spread++; continue; }
        const known = entry.props.get(prop.n) ?? { count: 0, kinds: new Set() };
        known.count++;
        known.kinds.add(prop.k);
        entry.props.set(prop.n, known);
      }
      if (usage.id) {
        entry.withId++;
        const dom = data.dom?.[usage.id];
        const actions = data.actions?.[usage.id] ?? [];
        if (data.dom) {
          if (dom) entry.reached++;
          const shape = dom ? `<${dom.tag}${dom.type ? ` type=${dom.type}` : ''}>${dom.shadow ? ' +shadow' : ''}${dom.inner?.length ? ` ic: ${dom.inner.join(',')}` : ''}` : 'DOM\'da yok';
          entry.shapes.set(shape, (entry.shapes.get(shape) ?? 0) + 1);
          const advice = shapeAdvice(dom, actions);
          entry.advice.set(advice, (entry.advice.get(advice) ?? 0) + 1);
        }
        for (const action of actions) entry.actions.set(action, (entry.actions.get(action) ?? 0) + 1);
        entry.verified = entry.verified || Boolean(data.dom);
      }
      components.set(key, entry);
    }
  }
  return [...components.values()].sort((a, b) => a.source.localeCompare(b.source) || a.name.localeCompare(b.name));
}
