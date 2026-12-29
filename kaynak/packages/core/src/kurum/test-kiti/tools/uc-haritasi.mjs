#!/usr/bin/env node
// Endpoint map for business rules: follows a page's service calls from the UI code to the BFF
// endpoint and on to the BE endpoint, and points at the lines where rules usually live
// (validations, permission checks, thrown errors, SQL).
//
//   node tools/uc-haritasi.mjs --entry <page file> [--ui <root>] [--bff <root>] [--be <root>] [--json <file>]
//
// --json also writes the map as data (chains of code ranges), for tools/kural.mjs.
//
// Roots default to HEAL_UI_ROOT, HEAL_BFF_ROOT and HEAL_BE_ROOT (heal.env); without a BFF or BE folder the
// kit's own copy of the repository is used (HEAL_BFF_REPO, HEAL_BE_REPO; see kod.mjs). The map is found by
// patterns (Spring, JAX-RS, Express/Nest, Feign, fetch/axios), so it can miss things; whatever it
// cannot match is listed as such. It reads code only and changes nothing.
// The output names files and lines: it is for the editor session, not for a report that leaves.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { journal, layerRoot, loadEnv, parseArgs, startRun } from './lib.mjs';

loadEnv();
startRun('uc-haritasi');
const { options } = parseArgs();
const uiRoot = path.resolve(String(options.ui ?? process.env.HEAL_UI_ROOT ?? '.'));
// BFF and BE: a folder, or the kit's own copy of the repository (fetched here when missing or old).
const bffLayer = typeof options.bff === 'string' ? { root: options.bff } : layerRoot('bff');
const beLayer = typeof options.be === 'string' ? { root: options.be } : layerRoot('be');
const bffRoot = bffLayer.root;
const beRoot = beLayer.root;
const SKIP_DIRS = new Set(['node_modules', 'target', 'build', 'dist', '.git', '.idea', 'coverage', 'test', 'tests', '__tests__']);
const HTTP = '(get|post|put|delete|patch)';
const METHOD_AFTER = /\b(?!if\b|for\b|while\b|switch\b|catch\b)(\w+)\s*\((?:[^()]|\([^()]*\))*\)\s*(?:throws[^{;]*)?[{;]/;

if (typeof options.entry !== 'string') {
  console.error('Kullanım: node tools/uc-haritasi.mjs --entry <sayfa dosyası> [--ui <kök>] [--bff <kök>] [--be <kök>]');
  process.exit(2);
}
const entry = path.resolve(uiRoot, options.entry);
if (!existsSync(entry)) {
  console.error(`Sayfa dosyası bulunamadı: ${options.entry} (UI kökü: HEAL_UI_ROOT)`);
  process.exit(1);
}

const rel = (root, file) => path.relative(root, file).replaceAll('\\', '/');
const lineOf = (source, index) => source.slice(0, index).split('\n').length;
const segments = url => url.replace(/^https?:\/\/[^/]+/, '').split('?')[0].split('/').filter(Boolean)
  .map(part => (/^[:{$*]|\$\{/.test(part) ? '*' : part.toLowerCase()));

/** How many trailing path segments two URLs share (a wildcard matches anything). */
function sharedTail(a, b) {
  let count = 0;
  while (count < a.length && count < b.length) {
    const x = a[a.length - 1 - count];
    const y = b[b.length - 1 - count];
    if (x !== y && x !== '*' && y !== '*') break;
    count++;
  }
  return count;
}

function walk(dir, extensions) {
  if (!dir || !existsSync(dir)) return [];
  return readdirSync(dir).flatMap(name => {
    if (SKIP_DIRS.has(name)) return [];
    const file = path.join(dir, name);
    return statSync(file).isDirectory() ? walk(file, extensions) : extensions.test(name) ? [file] : [];
  });
}

// ---------- UI: the page's files and the URLs they call ----------

function uiFiles() {
  const seen = [entry];
  const tryFile = base => [base, ...['.tsx', '.ts', '.jsx', '.js'].flatMap(ext => [base + ext, path.join(base, `index${ext}`)])]
    .find(file => /\.(tsx?|jsx?)$/.test(file) && existsSync(file));
  for (let i = 0; i < seen.length && seen.length < 400; i++) {
    const source = readFileSync(seen[i], 'utf8');
    for (const match of source.matchAll(/(?:from\s+|import\(\s*|require\(\s*)['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      const bases = specifier.startsWith('.') ? [path.resolve(path.dirname(seen[i]), specifier)]
        : [path.join(uiRoot, 'src', specifier.replace(/^[@~]\//, '')), path.join(uiRoot, specifier.replace(/^[@~]\//, ''))];
      const file = bases.map(tryFile).find(Boolean);
      if (file && !file.includes('node_modules') && !seen.includes(file)) seen.push(file);
    }
  }
  return seen;
}

function uiCalls(files) {
  const calls = [];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/(['"`])((?:https?:\/\/[^'"`\s]+|\/?[\w.${}-]+)?\/[\w.${}:/-]+)\1/g)) {
      const url = match[2];
      const before = source.slice(Math.max(0, match.index - 60), match.index);
      if (/(?:from|import\(|require\()\s*$/.test(before) || /\.(png|svg|css|scss|json|jpe?g|woff2?|ico)$/.test(url)) continue;
      if (segments(url).length < 2 && !/api|service/i.test(url)) continue;
      const method = new RegExp(`\\b${HTTP}\\b`, 'i').exec(before + source.slice(match.index, match.index + 120))?.[1]?.toUpperCase();
      calls.push({ url, method, file, line: lineOf(source, match.index) });
    }
  }
  return calls;
}

// ---------- server side: endpoints and the calls they make ----------

function endpointsOf(root) {
  const endpoints = [];
  const outbound = [];
  for (const file of walk(root, /\.(java|kt|ts|js)$/)) {
    const source = readFileSync(file, 'utf8');
    const isClient = /@FeignClient|@RegisterRestClient|RestTemplate|WebClient|axios|fetch\(/.test(source) && !/@(Rest)?Controller\b|@Path\(/.test(source.split(/\bclass\b|\binterface\b/)[0] ?? '');
    const classHead = source.split(/\b(?:class|interface)\s+\w+/)[0] ?? '';
    const base = /@(?:RequestMapping|Path|Controller)\(\s*(?:(?:value|path)\s*=\s*)?["']([^"']*)["']/.exec(classHead)?.[1] ?? '';
    const add = (method, url, index) => {
      const item = { method: method.toUpperCase(), url: `${base}/${url}`.replace(/\/+/g, '/'), file, line: lineOf(source, index), name: METHOD_AFTER.exec(source.slice(index, index + 600))?.[1] };
      (isClient ? outbound : endpoints).push(item);
    };
    for (const match of source.matchAll(new RegExp(`@${HTTP}Mapping\\(\\s*(?:(?:value|path)\\s*=\\s*)?(?:["']([^"']*)["'])?`, 'gi'))) add(match[1], match[2] ?? '', match.index);
    for (const match of source.matchAll(/@RequestMapping\(([^)]*method\s*=\s*(?:RequestMethod\.)?(\w+)[^)]*)\)/g)) {
      add(match[2], /["']([^"']*)["']/.exec(match[1])?.[1] ?? '', match.index);
    }
    for (const match of source.matchAll(/@(GET|POST|PUT|DELETE|PATCH)\b[\s\S]{0,120}?@Path\(\s*["']([^"']*)["']/g)) add(match[1], match[2], match.index);
    for (const match of source.matchAll(new RegExp(`@(${HTTP.slice(1, -1).split('|').map(word => word[0].toUpperCase() + word.slice(1)).join('|')})\\(\\s*(?:["'\`]([^"'\`]*)["'\`])?\\s*\\)`, 'g'))) add(match[1], match[2] ?? '', match.index);
    for (const match of source.matchAll(new RegExp(`\\b(?:router|app|server)\\.${HTTP}\\(\\s*["'\`]([^"'\`]+)["'\`]`, 'gi'))) add(match[1], match[2], match.index);
    // Calls this file makes to the next layer (string URLs handed to an HTTP client).
    if (/RestTemplate|WebClient|axios|fetch\(|HttpClient|\.exchange\(|\.getForObject\(|\.postForObject\(/.test(source)) {
      for (const match of source.matchAll(/["'`]((?:https?:\/\/[^"'`\s]+)?\/[\w.${}:/-]+\/[\w.${}:/-]+)["'`]/g)) {
        if (!/@\w*Mapping\(|@Path\(|@Controller\(/.test(source.slice(Math.max(0, match.index - 40), match.index))) {
          outbound.push({ method: undefined, url: match[1], file, line: lineOf(source, match.index) });
        }
      }
    }
  }
  // An endpoint's method runs to the next endpoint in the same file.
  for (const list of [endpoints, outbound]) {
    for (const item of list) {
      const next = list.filter(other => other.file === item.file && other.line > item.line).map(other => other.line);
      item.end = next.length ? Math.min(...next) - 1 : Infinity;
    }
  }
  return { endpoints, outbound };
}

/** Body of a named method in a file, as { file, start, end, text }. */
function methodBody(file, name) {
  const source = readFileSync(file, 'utf8');
  const declaration = new RegExp(`\\b${name}\\s*\\((?:[^()]|\\([^()]*\\))*\\)\\s*(?:throws[^{;]*)?\\{`).exec(source);
  if (!declaration) return undefined;
  let depth = 0;
  let index = declaration.index + declaration[0].length - 1;
  const from = index;
  for (; index < source.length; index++) {
    if (source[index] === '{') depth++;
    else if (source[index] === '}' && --depth === 0) break;
  }
  return { file, start: lineOf(source, declaration.index), end: lineOf(source, index), text: source.slice(from, index) };
}

/**
 * Follows the calls a method makes inside its own project: the service methods it reaches (hops)
 * and the calls to the next layer (outbound) made by it or by those services.
 */
function follow(layer, root, file, start, end) {
  const byName = new Map(walk(root, /\.(java|kt|ts|js)$/).map(item => [path.basename(item).replace(/\.\w+$/, '').toLowerCase(), item]));
  const hops = [];
  const out = new Set();
  const visit = (current, from, to, text, depth) => {
    for (const item of layer.outbound) if (item.file === current && item.line >= from && item.line <= to) out.add(item);
    if (depth > 3) return;
    for (const call of text.matchAll(/\b(\w+)\s*\.\s*(\w+)\s*\(/g)) {
      const owner = call[1].toLowerCase();
      const method = call[2];
      for (const item of layer.outbound) {
        if (item.name === method && path.basename(item.file).toLowerCase().startsWith(owner)) out.add(item);
      }
      const target = byName.get(owner) ?? byName.get(`${owner}impl`);
      if (!target || target === current || hops.some(hop => hop.file === target && hop.name === method)) continue;
      const body = methodBody(target, method);
      if (!body) continue;
      hops.push({ ...body, name: method });
      visit(target, body.start, body.end, body.text, depth + 1);
    }
  };
  const lines = readFileSync(file, 'utf8').split('\n');
  visit(file, start, end, lines.slice(start - 1, end === Infinity ? undefined : end).join('\n'), 0);
  return { hops, outbound: [...out] };
}

/** Lines in an endpoint's file where business rules usually sit. */
function ruleHints(file, start = 1, end = Infinity) {
  const lines = readFileSync(file, 'utf8').split('\n');
  const kinds = [
    ['doğrulama', /@(Valid|Validated|NotNull|NotBlank|NotEmpty|Size|Min|Max|Pattern|Positive|Digits|Email)\b|\bvalidate\w*\(|Joi\.|yup\.|z\.object/],
    ['yetki', /@(PreAuthorize|Secured|RolesAllowed)\b|hasRole|hasAuthority|isAuthorized|checkPermission/i],
    ['hata', /throw\s+new\s+\w+|\bBusinessException|errorCode|ResponseStatusException/],
    ['koşul', /^\s*(if|else if|switch)\s*\(/],
    ['veri', /@Query\(|\bFROM\s+\w+|\bINTO\s+\w+|\bUPDATE\s+\w+|\bcall\s+[\w.]+|StoredProcedure|JdbcTemplate|EntityManager|Repository\b/i]
  ];
  return kinds.map(([kind, pattern]) => {
    const found = lines.map((text, index) => (index + 1 >= start && index + 1 <= end && pattern.test(text) ? index + 1 : 0)).filter(Boolean);
    return found.length ? `${kind}: ${found.length} satır (${found.slice(0, 8).join(', ')}${found.length > 8 ? ' ...' : ''})` : undefined;
  }).filter(Boolean);
}

function best(candidates, url, method) {
  const target = segments(url);
  let winner;
  for (const candidate of candidates) {
    const shared = sharedTail(target, segments(candidate.url));
    const need = Math.min(2, target.length, segments(candidate.url).length);
    if (shared < need || shared === 0) continue;
    const score = shared * 2 + (method && candidate.method === method ? 1 : 0);
    if (!winner || score > winner.score) winner = { ...candidate, score };
  }
  return winner;
}

// ---------- report ----------

const files = uiFiles();
const calls = uiCalls(files);
const bff = endpointsOf(bffRoot);
const be = endpointsOf(beRoot);
let matchedBff = 0;
let matchedBe = 0;

console.log(`UÇ HARİTASI: ${options.entry}`);
console.log(`UI: ${files.length} dosya, ${calls.length} çağrı adayı | BFF: ${bffRoot ? `${bff.endpoints.length} uç` : (bffLayer.note ?? 'klasör ya da depo adresi verilmedi')} | BE: ${beRoot ? `${be.endpoints.length} uç` : (beLayer.note ?? 'klasör ya da depo adresi verilmedi')}`);
if (calls.length === 0) console.log('UI kodunda adres bulunamadı: çağrılar bir sabitler dosyasından ya da üretilmiş bir istemciden geliyor olabilir; elle arayın.');

const seen = new Set();
// The same map as data: per call the code ranges along the chain (absolute files, 1-based lines).
const chains = [];
const fileEnd = file => readFileSync(file, 'utf8').split('\n').length;
for (const call of calls) {
  const key = `${call.method ?? ''} ${segments(call.url).join('/')}`;
  if (seen.has(key)) continue;
  seen.add(key);
  console.log(`\n${call.method ?? '?'} ${call.url}`);
  console.log(`  UI   ${rel(uiRoot, call.file)}:${call.line}`);
  const chain = { method: call.method ?? '?', url: call.url, parts: [{ layer: 'UI', root: uiRoot, file: call.file, start: Math.max(1, call.line - 25), end: call.line + 25 }] };
  chains.push(chain);
  // Without a BFF the UI may call the BE directly.
  const first = best(bff.endpoints, call.url, call.method) ?? (bffRoot ? undefined : best(be.endpoints, call.url, call.method));
  if (!first) {
    console.log(`  ${bffRoot ? 'BFF' : 'BE '}  eşleşen uç bulunamadı; adresin son bölümleriyle elle arayın`);
    continue;
  }
  const inBff = bff.endpoints.includes(bff.endpoints.find(item => item.file === first.file && item.line === first.line));
  const firstRoot = inBff ? bffRoot : beRoot;
  if (inBff) matchedBff++; else matchedBe++;
  console.log(`  ${inBff ? 'BFF' : 'BE '}  ${first.method} ${first.url}  ${rel(firstRoot, first.file)}:${first.line}`);
  // Rule lines of the endpoint's own method, then of the service methods it reaches.
  const describe = (layer, root, item) => {
    const tag = layer === bff ? 'BFF' : 'BE';
    chain.parts.push({ layer: tag, root, file: item.file, start: item.line, end: Math.min(item.end, item.line + 150, fileEnd(item.file)) });
    for (const hint of ruleHints(item.file, item.line, item.end)) console.log(`         ${hint}`);
    const trail = follow(layer, root, item.file, item.line, item.end);
    for (const hop of trail.hops) {
      console.log(`    -> ${hop.name}()  ${rel(root, hop.file)}:${hop.start}`);
      chain.parts.push({ layer: tag, root, file: hop.file, start: hop.start, end: hop.end });
      for (const hint of ruleHints(hop.file, hop.start, hop.end)) console.log(`         ${hint}`);
    }
    return trail;
  };
  const trail = describe(inBff ? bff : be, firstRoot, first);
  if (!inBff || !beRoot) continue;

  const targets = new Map();
  for (const item of trail.outbound) {
    const target = best(be.endpoints, item.url, item.method);
    if (target) targets.set(`${target.file}:${target.line}`, { target, via: item });
  }
  if (targets.size === 0) {
    console.log(trail.outbound.length
      ? `  BE   BFF çağrısı bulundu ama BE tarafında eşleşen uç yok; adresle elle arayın: ${trail.outbound.map(item => item.url).join(', ')}`
      : '  BE   bu ucun BE çağrısı bulunamadı; BFF yöntemindeki istemci ve servis adlarıyla elle arayın');
    continue;
  }
  for (const { target, via } of targets.values()) {
    matchedBe++;
    console.log(`  BE   ${target.method} ${target.url}  ${rel(beRoot, target.file)}:${target.line}  (BFF çağrısı: ${rel(bffRoot, via.file)}:${via.line})`);
    describe(be, beRoot, target);
  }
}

if (typeof options.json === 'string') writeFileSync(options.json, JSON.stringify({ uiRoot, uiFiles: files, chains, layers: { bff: { root: bffRoot, note: bffLayer.note, matched: matchedBff }, be: { root: beRoot, note: beLayer.note, matched: matchedBe } } }), 'utf8');
console.log('\nNot: eşleşmeler adres benzerliğine dayanır; kural yazmadan önce gösterilen satırları okuyup doğrulayın.');
journal({ tool: 'uc-haritasi', uiFiles: files.length, calls: seen.size, bffEndpoints: bff.endpoints.length, beEndpoints: be.endpoints.length, matchedBff, matchedBe });
