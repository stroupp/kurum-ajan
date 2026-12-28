// What the coverage, review and triage tools share: the rule table of a page, the scenarios written
// for it and the last result of each scenario.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { config, healDir, layerRoot, testsRoot } from './lib.mjs';

const TR = { ı: 'i', ş: 's', ü: 'u', ç: 'c', ö: 'o', ğ: 'g' };
export const plain = text => String(text).toLocaleLowerCase('tr').replace(/[ışüçöğ]/g, letter => TR[letter]).replace(/[^a-z0-9]/g, '');
/** "K3", "k03" and "K003" are the same rule. */
export const ruleKey = text => {
  const found = /^\s*K\s*0*(\d+)\s*$/i.exec(String(text));
  return found ? `K${found[1].padStart(2, '0')}` : undefined;
};

export function ruleFile(page) {
  return path.join(testsRoot, 'is-kurallari', `${page}.md`);
}

const COLUMNS = { no: /^no$/, rule: /^kural$/, when: /^kosul$/, then: /^beklenensonuc$/, layer: /^katman$/, source: /^kaynak$/, data: /^gerekenveri$/, confidence: /^guven$/, test: /^test$/ };
const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(cell => cell.trim());

/** The rule table of a page: { file, approved, rules: [{no, rule, when, then, layer, source, data, confidence, test}] } or undefined. */
export function readRules(page) {
  const file = ruleFile(page);
  if (!existsSync(file)) return undefined;
  const lines = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  const approval = /^Onay:\s*(.*)$/i.exec(lines.find(line => line.trim()) ?? '')?.[1]?.trim();
  const rules = [];
  let map;
  for (const line of lines) {
    if (!line.trim().startsWith('|')) {
      if (map && rules.length > 0 && line.trim() !== '') map = undefined; // the table ended
      continue;
    }
    const row = cells(line);
    if (!map) {
      const found = {};
      row.forEach((cell, index) => {
        const name = plain(cell);
        for (const [key, pattern] of Object.entries(COLUMNS)) if (pattern.test(name)) found[key] = index;
      });
      if (found.no !== undefined && found.rule !== undefined) map = found;
      continue;
    }
    if (row.every(cell => /^:?-+:?$/.test(cell))) continue;
    const no = ruleKey(row[map.no] ?? '');
    if (!no) continue;
    const rule = { no };
    for (const key of Object.keys(COLUMNS)) if (key !== 'no') rule[key] = map[key] === undefined ? '' : (row[map[key]] ?? '');
    rules.push(rule);
  }
  return { file, approved: approval && /^evet/i.test(approval) ? approval : undefined, approval, rules };
}

function walk(dir, visit, depth = 0) {
  if (depth > 14 || !existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, visit, depth + 1);
    else visit(full);
  }
}

/** Every scenario of the test project: { file, line, name, tags, steps, rules: ['K03'], outline }. */
export function allScenarios() {
  const settings = config();
  const out = [];
  walk(path.join(testsRoot, settings.featureRoot), file => {
    if (!file.endsWith('.feature')) return;
    const lines = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    let featureTags = [];
    let pending = [];
    let current;
    lines.forEach((raw, index) => {
      const line = raw.trim();
      if (line.startsWith('@')) {
        pending.push(...line.split(/\s+/).filter(item => item.startsWith('@')));
      } else if (/^(Feature|Özellik)\s*:/i.test(line)) {
        featureTags = pending;
        pending = [];
      } else if (/^(Scenario Outline|Scenario Template|Scenario|Example|Senaryo taslağı|Senaryo)\s*:/i.test(line)) {
        const name = line.replace(/^[^:]+:\s*/, '');
        current = { file: path.relative(testsRoot, file).replace(/\\/g, '/'), line: index + 1, name, tags: [...featureTags, ...pending], steps: [], outline: /Outline|Template|taslağı/i.test(line) };
        const numbers = new Set();
        const lead = /^((?:K\s*\d+)(?:\s*[,/&+]\s*K\s*\d+)*)/i.exec(name)?.[1] ?? '';
        lead.split(/[,/&+]/).forEach(item => ruleKey(item) && numbers.add(ruleKey(item)));
        current.tags.forEach(tag => ruleKey(tag.replace(/^@(kural[-_]?)?/i, '')) && numbers.add(ruleKey(tag.replace(/^@(kural[-_]?)?/i, ''))));
        current.rules = [...numbers];
        out.push(current);
        pending = [];
      } else if (current && line && !line.startsWith('#') && !/^(Background|Geçmiş|Rule|Kural)\s*:/i.test(line)) {
        current.steps.push(line);
      } else if (/^(Background|Geçmiş|Rule|Kural)\s*:/i.test(line)) {
        current = undefined;
      }
    });
  });
  return out;
}

/** The scenarios of one page: tagged @<page>, or in a feature file named like the page. */
export function scenariosOf(page) {
  const wanted = plain(page);
  return allScenarios().filter(scenario => scenario.tags.some(tag => plain(tag) === wanted) || plain(path.basename(scenario.file, '.feature')) === wanted);
}

export function tagOf(page) {
  const wanted = plain(page);
  return [...new Set(allScenarios().flatMap(scenario => scenario.tags))].find(tag => plain(tag) === wanted);
}

export const resultsFile = path.join(healDir, 'senaryo-sonuclari.jsonl');

/** The newest result of each scenario, by feature file name and scenario name: Map key -> { status, at, altered }. */
export function lastResults() {
  const latest = new Map();
  if (!existsSync(resultsFile)) return latest;
  for (const line of readFileSync(resultsFile, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      const key = resultKey(decodeURIComponent(String(entry.uri ?? '')), entry.name);
      if (!latest.has(key) || latest.get(key).at <= entry.at) latest.set(key, entry);
    } catch {
      // a half written line
    }
  }
  return latest;
}

export const resultKey = (file, name) => `${path.basename(String(file).replace(/\\/g, '/'))}|${name}`;

// ---------- the source lines a rule rests on ----------

const windowOf = (lines, start, end) => lines.slice(Math.max(0, start - 2), Math.min(lines.length, end + 1)).map(line => line.trim()).join('\n');
const digest = text => createHash('sha1').update(text).digest('hex').slice(0, 16);

/** `file:line` and `file:line-line` references in a Kaynak cell. */
export function sourceRefs(cell) {
  const refs = [];
  for (const found of String(cell).matchAll(/([\w@$.\/\\-]+\.[A-Za-z]{1,5}):(\d+)(?:\s*-\s*(\d+))?/g)) {
    refs.push({ file: found[1].replace(/\\/g, '/'), start: Number(found[2]), end: Number(found[3] ?? found[2]) });
  }
  return refs;
}

let roots;
function sourceRoots() {
  if (!roots) {
    roots = [process.env.HEAL_UI_ROOT, layerRoot('bff'), layerRoot('be'), testsRoot].filter(root => root && existsSync(root));
  }
  return roots;
}

function locate(file) {
  for (const root of sourceRoots()) {
    const full = path.resolve(root, file);
    if (existsSync(full)) return full;
  }
  return undefined;
}

/** The fingerprint of the lines a reference points at; undefined when the file is not found. */
export function fingerprint(ref) {
  const full = locate(ref.file);
  if (!full) return undefined;
  const lines = readFileSync(full, 'utf8').split(/\r?\n/);
  return { hash: digest(windowOf(lines, ref.start, ref.end)), size: Math.min(lines.length, ref.end + 1) - Math.max(0, ref.start - 2) };
}

/**
 * Compares a reference with its sealed fingerprint.
 * Returns 'ayni', 'tasindi:<new line>', 'degisti' or 'yok' (file not found now).
 */
export function compareRef(ref, sealed) {
  const full = locate(ref.file);
  if (!full) return 'yok';
  const lines = readFileSync(full, 'utf8').split(/\r?\n/);
  if (digest(windowOf(lines, ref.start, ref.end)) === sealed.hash) return 'ayni';
  const trimmed = lines.map(line => line.trim());
  for (let at = 0; at + sealed.size <= trimmed.length; at++) {
    if (digest(trimmed.slice(at, at + sealed.size).join('\n')) === sealed.hash) return `tasindi:${at + 2 + (ref.start < 2 ? -1 : 0)}`;
  }
  return 'degisti';
}
