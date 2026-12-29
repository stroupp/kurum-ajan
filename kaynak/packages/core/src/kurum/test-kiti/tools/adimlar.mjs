// Step definitions and helper methods of the test project, and the steps of a scenario matched to them.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { config, testsRoot } from './lib.mjs';

function javaFiles(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) javaFiles(full, out);
    else if (entry.name.endsWith('.java')) out.push(full);
  }
  return out;
}

/** The text from the first "{" at or after `from` to its matching "}". */
function block(source, from) {
  const open = source.indexOf('{', from);
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const char = source[i];
    if (char === '"') {
      for (i++; i < source.length && source[i] !== '"'; i++) if (source[i] === '\\') i++;
    } else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return source.slice(open, i + 1);
  }
  return source.slice(open);
}

/** A Cucumber expression (or a regular expression between ^ and $) as a RegExp. */
function matcher(expression) {
  const text = expression.replace(/\\\\/g, '\\').replace(/\\"/g, '"');
  if (text.startsWith('^') || text.endsWith('$')) {
    try { return new RegExp(text); } catch { return undefined; }
  }
  const escaped = text.replace(/[.*+?^$|[\]\\]/g, '\\$&')
    // Optional text and alternatives first: the patterns put in below hold brackets of their own.
    .replace(/\(([^)]*)\)/g, '(?:$1)?')
    .replace(/(^|\s)([^\s\/(){}]+(?:\/[^\s\/(){}]+)+)(?=\s|$)/g, (_, space, words) => `${space}(?:${words.split('/').join('|')})`)
    .replace(/\\?\{int\}|\\?\{long\}|\\?\{short\}|\\?\{byte\}|\\?\{biginteger\}/g, '-?\\d+')
    .replace(/\{float\}|\{double\}|\{bigdecimal\}/g, '-?\\d*[.,]?\\d+')
    .replace(/\{string\}/g, '(?:"[^"]*"|\'[^\']*\')')
    .replace(/\{word\}/g, '\\S+')
    .replace(/\{[^}]*\}/g, '.*');
  try { return new RegExp(`^${escaped}$`); } catch { return undefined; }
}

const settings = config();
export const definitions = [];
const methods = new Map(); // name -> [{ file, code }]
export const sources = javaFiles(path.join(testsRoot, settings.javaTestRoot)).map(file => ({ file: path.relative(testsRoot, file).replace(/\\/g, '/'), source: readFileSync(file, 'utf8') }));
for (const { file, source } of sources) {
  for (const found of source.matchAll(/@(Given|When|Then|And|But)\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g)) {
    definitions.push({ keyword: found[1], pattern: matcher(found[2]), file, code: block(source, found.index + found[0].length) });
  }
  for (const found of source.matchAll(/(?:public|protected|private|static|\s)+[\w<>\[\],.? ]+\s+(\w+)\s*\([^)]*\)\s*(?:throws [\w., ]+)?\s*\{/g)) {
    if (/^(if|for|while|switch|catch|return|new)$/.test(found[1])) continue;
    if (!methods.has(found[1])) methods.set(found[1], []);
    methods.get(found[1]).push({ file, code: block(source, found.index + found[0].length - 1) });
  }
}
export const ASSERTS = /\bshould(?:Be|Have|NotBe|NotHave|Not)?\s*\(|\bassert\w*\s*\(|\bAssert\w*\.|\bverify\w*\s*\(|\bexpect\w*\s*\(|\bfail\s*\(|\bthrow new AssertionError|\bcheck\w*\s*\(|\bensure\w*\s*\(|\bDatabase\.(?:findOne|waitFor)\s*\(/;

export function stepsOf(scenario) {
  let keyword = 'Given';
  return scenario.steps.filter(line => /^(Given|When|Then|And|But|\*|Diyelim ki|Eğer ki|O zaman|Ve|Ama)\s/i.test(line)).map(line => {
    const word = /^(\S+(?: ki)?)\s+/i.exec(line)[1];
    const text = line.slice(word.length).trim();
    if (/^(Given|Diyelim ki)$/i.test(word)) keyword = 'Given';
    else if (/^(When|Eğer ki)$/i.test(word)) keyword = 'When';
    else if (/^(Then|O zaman)$/i.test(word)) keyword = 'Then';
    const definition = definitions.find(item => item.pattern?.test(text));
    return { keyword, text, definition };
  });
}

const classOf = file => path.posix.basename(file, '.java');
const sourceOf = new Map(sources.map(({ file, source }) => [classOf(file), source]));

/** The class of `name` as used in `file`: a class of the project, or the declared type of a field, variable or parameter. */
function typeOf(name, file) {
  if (sourceOf.has(name)) return name;
  return new RegExp(`\\b([A-Z]\\w*)(?:<[^>;]*>)?\\s+${name}\\s*[=;,)]`).exec(sourceOf.get(classOf(file)) ?? '')?.[1];
}

/**
 * The project methods that `code`, taken from `file`, calls. Every Page Object has its own shouldBeOpen(), so a
 * method is looked up in the class it is called on, then in the classes that one extends. When the class cannot
 * be told, a name that at most two classes share is still accepted.
 */
function callsOf(code, file) {
  const out = [];
  for (const found of code.matchAll(/(?:\bnew\s+(\w+)\s*\([^()]*\)\s*\.\s*|\b(\w+)\s*\.\s*|(\.)\s*)?\b(\w+)\s*\(/g)) {
    const [, created, receiver, chained, name] = found;
    const all = methods.get(name);
    if (!all) continue;
    let type = created ?? (receiver && receiver !== 'this' ? typeOf(receiver, file) : chained ? undefined : classOf(file));
    let own = [];
    for (let depth = 0; type && depth < 5 && own.length === 0; depth++) {
      own = all.filter(item => classOf(item.file) === type);
      type = new RegExp(`\\bclass\\s+${type}\\b[^{]*?\\bextends\\s+(\\w+)`).exec(sourceOf.get(type) ?? '')?.[1];
    }
    for (const item of own.length ? own : all.length <= 2 ? all : []) out.push({ ...item, name });
  }
  return out;
}

/** The helper methods a step calls, one level deep, as far as they are in the test sources. */
export function helpersOf(definition, seen) {
  const out = [];
  for (const item of callsOf(definition.code, definition.file)) {
    const key = `${item.file}#${item.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const lines = item.code.split(/\r?\n/);
    out.push(`// ${item.file}: ${item.name}\n${lines.slice(0, 40).join('\n')}${lines.length > 40 ? '\n  // ...' : ''}`);
    if (out.length >= 8) break;
  }
  return out;
}

/** The files a step runs through, and whether it verifies anything on the way (up to four calls deep). */
export function traceOf(definition) {
  const files = new Set([definition.file]);
  const seen = new Set();
  let asserts = ASSERTS.test(definition.code);
  let level = [definition];
  for (let depth = 0; depth < 4 && level.length; depth++) {
    level = level.flatMap(item => callsOf(item.code, item.file)).filter(item => {
      const key = `${item.file}#${item.name}`;
      return !seen.has(key) && seen.add(key);
    });
    for (const item of level) {
      files.add(item.file);
      asserts ||= ASSERTS.test(item.code);
    }
  }
  return { files, asserts };
}
