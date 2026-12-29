#!/usr/bin/env node
// Draft business rules of a page, read from the code by the LOCAL model.
//
//   node tools/kural.mjs --entry <page file> [--uc <address part>] [--ui <root>] [--bff <root>] [--be <root>] [--butce <characters>] [--json <file>]
//
// --json also writes the rules as data, each with the code lines it rests on.
//
// The kit does the walking and the local model does the reading: the endpoint map (uc-haritasi.mjs)
// gives, for each service call of the page, the code ranges along the chain UI -> BFF -> BE. Each
// chain is sent to the local model with line numbers, and the model answers with rules that each
// name the line they come from. A rule whose source is not a line the model was shown is dropped.
// The page's own files are read the same way for rules that live in the UI.
//
// The result is a draft for the editor session to check line by line; nothing is written to disk.
// Code goes to the local model only (HEAL_LLM_ENDPOINT); it is not written to the run log.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { config, journal, loadEnv, parseArgs, startRun, testsRoot } from './lib.mjs';
import { chat, llmConfigured, parseAnswer } from './llm.mjs';

loadEnv();
startRun('kural');
const settings = config();
const { options } = parseArgs();
const budget = Math.max(4000, Number(options.butce) || Number(settings.llmCodeChars) || 24000);
/** Requests sent at the same time; the caller's own queue may hold them back further. */
const PARALLEL = 3;

if (typeof options.entry !== 'string') {
  console.error('Kullanım: node tools/kural.mjs --entry <sayfa dosyası> [--uc <adres parçası>]');
  process.exit(2);
}
if (!llmConfigured()) {
  console.error('Yerel LLM adresi tanımlı değil (panel: Yerel LLM adresi). Taslak kuralları yerel model çıkarır; onsuz /is-kurallari-cikar adımlarını elle izleyin.');
  process.exit(2);
}

// ---------- a draft made a short while ago is reused ----------
// The panel's "Sayfa için başlat" makes the draft before the assistant asks for it; the local model
// should not read the same code twice. --taze makes a new one.

const draftFile = path.join(os.tmpdir(), `heal-kit-${createHash('sha1').update(testsRoot).digest('hex').slice(0, 10)}`,
  `taslak-${createHash('sha1').update(`${options.entry}|${typeof options.uc === 'string' ? options.uc : ''}`).digest('hex').slice(0, 12)}.txt`);
const DRAFT_HOURS = 3;
if (!options.taze && !options.json && existsSync(draftFile)) {
  const minutes = Math.round((Date.now() - statSync(draftFile).mtimeMs) / 60000);
  if (minutes < DRAFT_HOURS * 60) {
    console.log(`(${minutes} dakika önce çıkarılan taslak; kod o zamandan beri değiştiyse yeniden çıkarın: --taze)`);
    console.log(readFileSync(draftFile, 'utf8').trimEnd());
    journal({ tool: 'kural', reused: true });
    process.exit(0);
  }
}
const printed = [];
const plainLog = console.log;
console.log = (...parts) => {
  printed.push(parts.join(' '));
  plainLog(...parts);
};

// ---------- the map ----------

const scratch = mkdtempSync(path.join(os.tmpdir(), 'heal-kural-'));
const mapFile = path.join(scratch, 'harita.json');
const passed = ['ui', 'bff', 'be'].flatMap(name => (typeof options[name] === 'string' ? [`--${name}`, options[name]] : []));
const mapRun = spawnSync(process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'uc-haritasi.mjs'), '--entry', options.entry, ...passed, '--json', mapFile], { windowsHide: true, encoding: 'utf8' });
if (mapRun.status !== 0 || !existsSync(mapFile)) {
  console.error((mapRun.stderr || mapRun.stdout || 'Uç haritası çıkarılamadı.').trim());
  rmSync(scratch, { recursive: true, force: true });
  process.exit(1);
}
const map = JSON.parse(readFileSync(mapFile, 'utf8'));
rmSync(scratch, { recursive: true, force: true });
const wanted = typeof options.uc === 'string' ? options.uc.toLowerCase() : undefined;
const chains = map.chains.filter(chain => !wanted || chain.url.toLowerCase().includes(wanted));

// ---------- code, numbered ----------

const sources = new Map();
const linesOf = file => {
  if (!sources.has(file)) sources.set(file, readFileSync(file, 'utf8').split(/\r?\n/));
  return sources.get(file);
};
const relative = (root, file) => path.relative(root, file).replaceAll('\\', '/');

/** One range of a file as text with line numbers, and the lines it covers. */
function slice(part) {
  const lines = linesOf(part.file);
  const end = Math.min(part.end, lines.length);
  const name = `${part.layer}:${relative(part.root, part.file)}`;
  const text = lines.slice(part.start - 1, end).map((line, index) => `${part.start + index}| ${line}`).join('\n');
  return { name, layer: part.layer, start: part.start, end, text: `### ${name} (satır ${part.start}-${end})\n${text}` };
}

/** Cuts a list of slices into requests that fit the budget; a slice larger than the budget is split by lines. */
function requests(slices) {
  const out = [];
  let current = [];
  let used = 0;
  const push = item => {
    if (used + item.text.length > budget && current.length) {
      out.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += item.text.length;
  };
  for (const item of slices) {
    if (item.text.length <= budget) {
      push(item);
      continue;
    }
    const rows = item.text.split('\n').slice(1);
    for (let from = 0; from < rows.length;) {
      let size = 0;
      let to = from;
      while (to < rows.length && size + rows[to].length + 1 <= budget - 200) size += rows[to++].length + 1;
      to = Math.max(to, from + 1);
      const start = item.start + from;
      push({ ...item, start, end: item.start + to - 1, text: `### ${item.name} (satır ${start}-${item.start + to - 1})\n${rows.slice(from, to).join('\n')}` });
      from = to;
    }
  }
  if (current.length) out.push(current);
  return out;
}

// ---------- ask ----------

const SYSTEM = 'Bir bankanın test ekibine yardım ediyorsun. Sana bir ekranın kodundan parçalar verilecek; her satırın başında satır numarası var. '
  + 'Bu koddaki İŞ KURALLARINI çıkar. İş kuralı: bir koşul ve o koşulda kullanıcının ya da verinin göreceği sonuç '
  + '(alan zorunlu, değer sınırı, biçim kontrolü, yetki yoksa ne olur, hangi durumda hangi hata kodu ya da mesajı döner, hangi seçimde hangi alan açılır ya da kapanır, hangi tabloya ne yazılır). '
  + 'Kural olmayanlar: günlük kaydı, nesne dönüştürme, yapılandırma, salt teknik hata yakalama. '
  + 'Yalnızca kodun yaptığını yaz; tahmin etme, kodda olmayan kural uydurma. Her kural için kuralın geçtiği satırı kaynak göster: tam olarak sana verilen başlıktaki ad ve satır numarası. '
  + 'Sadece JSON yaz: {"kurallar":[{"kural":"kısa cümle","kosul":"hangi durumda","sonuc":"ne olur (hata kodu ya da mesaj varsa aynen)","kaynak":"<başlıktaki ad>:<satır>","veri":"okunan ya da yazılan tablo, yoksa yok","guven":"yüksek|orta|düşük"}]}. '
  + 'Kural yoksa {"kurallar":[]}.';

let dropped = 0;
let failed = 0;
let sent = 0;

async function rulesOf(slices, title) {
  const groups = requests(slices);
  const answers = new Array(groups.length);
  let next = 0;
  const worker = async () => {
    for (let at = next++; at < groups.length; at = next++) answers[at] = await rulesIn(groups[at], title);
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, groups.length) }, worker));
  return answers.flat();
}

async function rulesIn(group, title) {
  const found = [];
  sent++;
  process.stderr.write(`  yerel model okuyor: ${title} (${group.length} parça)\n`);
  const answer = await chat([
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `${title}\n\n${group.map(item => item.text).join('\n\n')}` }
  ], { title: 'kural cikarma', timeoutMs: 240000, logRequest: `(${group.length} kod parcasi, kod kayda yazilmadi)`, logResponse: false });
  const list = answer.ok ? parseAnswer(answer.content).json?.kurallar : undefined;
  if (!Array.isArray(list)) {
    failed++;
    return found;
  }
  for (const rule of list) {
    // The source must be a line the model was shown; otherwise the rule cannot be checked and is dropped.
    const source = /^(.*):(\d+)\s*$/.exec(String(rule?.kaynak ?? '').trim());
    const line = Number(source?.[2]);
    const part = source && group.find(item => (item.name === source[1].trim() || item.name.endsWith(`:${source[1].trim()}`) || item.name.endsWith(`/${source[1].trim()}`)) && line >= item.start && line <= item.end);
    if (!part || !rule.kural) {
      dropped++;
      continue;
    }
    found.push({
      layer: part.layer, source: `${part.name.slice(part.layer.length + 1)}:${line}`,
      rule: clean(rule.kural), when: clean(rule.kosul), then: clean(rule.sonuc), data: clean(rule.veri) || 'yok',
      confidence: /^(yüksek|orta|düşük)$/.test(String(rule.guven)) ? rule.guven : 'orta',
      code: part.text.split('\n').slice(1).filter(row => Math.abs(Number(row.split('|')[0]) - line) <= 6).join('\n')
    });
  }
  return found;
}

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim().slice(0, 240);
}

function printRules(rules) {
  if (rules.length === 0) {
    console.log('  (kural bulunamadı)');
    return;
  }
  for (const rule of rules) {
    console.log(`  - [${rule.layer}] ${rule.rule}`);
    console.log(`      koşul: ${rule.when || '-'} | sonuç: ${rule.then || '-'}`);
    console.log(`      kaynak: ${rule.source} | veri: ${rule.data} | güven: ${rule.confidence}`);
  }
}

console.log(`TASLAK KURALLAR: ${options.entry} (yerel model koddan çıkardı; her satır kaynağında doğrulanmalı)`);
let total = 0;
const all = [];
const seenSources = new Set();
const fresh = rules => rules.filter(rule => {
  const key = `${rule.source}|${rule.rule.toLowerCase()}`;
  if (seenSources.has(key)) return false;
  seenSources.add(key);
  return true;
});

// The chains are read side by side and printed in order.
const readings = new Array(chains.length);
let nextChain = 0;
await Promise.all(Array.from({ length: Math.min(PARALLEL, chains.length) }, async () => {
  for (let at = nextChain++; at < chains.length; at = nextChain++) {
    readings[at] = await rulesOf(chains[at].parts.map(slice), `Servis çağrısı: ${chains[at].method} ${chains[at].url}. Parçalar çağrının izlediği sırayladır: ekran, BFF, BE.`);
  }
}));
for (const [at, chain] of chains.entries()) {
  const layers = [...new Set(chain.parts.map(part => part.layer))];
  console.log(`\n${chain.method} ${chain.url}   (okunan katmanlar: ${layers.join(' → ')}${layers.length === 1 ? '; sunucu tarafı eşleşmedi' : ''})`);
  const rules = fresh(readings[at]);
  total += rules.length;
  all.push(...rules.map(rule => ({ ...rule, call: `${chain.method} ${chain.url}` })));
  printRules(rules);
}

if (!wanted) {
  // Rules that live in the page itself: the entry file and the files beside it.
  const pageDir = path.dirname(path.resolve(map.uiRoot, options.entry));
  const pageFiles = map.uiFiles.filter(file => file.startsWith(pageDir)).slice(0, 12);
  console.log(`\nEKRANIN KENDİ KURALLARI   (${pageFiles.length} dosya)`);
  const rules = fresh(await rulesOf(pageFiles.map(file => slice({ layer: 'UI', root: map.uiRoot, file, start: 1, end: linesOf(file).length })),
    'Ekranın kendi kodu. Zorunlu alanları, biçim ve sınır kontrollerini, bir seçime ya da gelen değere bağlı açılan/kapanan alanları, yetkiye göre gizlenen düğmeleri, gönderimden önceki kontrolleri çıkar.'));
  total += rules.length;
  all.push(...rules);
  printRules(rules);
}

if (typeof options.json === 'string') writeFileSync(options.json, JSON.stringify({ rules: all, calls: chains.length, requests: sent, failed, dropped, layers: map.layers }, null, 1), 'utf8');
console.log(`\nToplam ${total} taslak kural, ${sent} istek.${dropped ? ` Kaynağı gösterilen satırlarda olmayan ${dropped} kural atıldı.` : ''}${failed ? ` ${failed} istekte yerel model kullanılabilir cevap vermedi; o parçaları elle okuyun.` : ''}`);
console.log('Not: bu bir taslaktır. Kural tablosuna yazmadan önce her kuralın kaynağındaki satırı açıp doğrulayın; eşleşmeyen çağrıları ve katmanlar arası çelişkileri ayrıca kontrol edin.');
if (total > 0) {
  mkdirSync(path.dirname(draftFile), { recursive: true });
  writeFileSync(draftFile, `${printed.join('\n')}\n`, 'utf8');
}
journal({ tool: 'kural', chains: chains.length, requests: sent, rules: total, dropped, failed });
