#!/usr/bin/env node
// Proves that a change to the UI project only added test ids: takes the ids out of the old and the
// new text of every changed file and compares what is left.
//
//   node tools/id-fark.mjs --kok <ui project root> [--taban <git ref, default HEAD>] [--json]
//
// Exit code 0: only test ids were added. 1: something else changed; the files are listed.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { config, loadEnv, parseArgs } from './lib.mjs';

loadEnv();
const { options } = parseArgs();
const root = path.resolve(String(options.kok ?? process.env.HEAL_UI_ROOT ?? '.'));
const base = typeof options.taban === 'string' ? options.taban : 'HEAD';
const attribute = config().testIdAttribute.replace(/[^\w:-]/g, '');

const git = (...args) => {
  const result = spawnSync('git', ['-c', 'core.quotepath=off', '-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (result.status !== 0) throw new Error(result.stderr?.trim() || `git ${args[0]} çalışmadı`);
  return result.stdout;
};

/** The text without test id attributes, and how many there were. Values: "..." | '...' | {...} with nested braces. */
function strip(source) {
  let out = '';
  let count = 0;
  let from = 0;
  const pattern = new RegExp(`\\s+${attribute}=(["'{])`, 'g');
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    let end = pattern.lastIndex;
    if (match[1] === '{') {
      for (let depth = 1; end < source.length && depth > 0; end++) depth += source[end] === '{' ? 1 : source[end] === '}' ? -1 : 0;
    } else end = source.indexOf(match[1], end) + 1;
    if (end <= 0) break;
    out += source.slice(from, match.index);
    from = pattern.lastIndex = end;
    count++;
  }
  return { text: (out + source.slice(from)).replace(/\r\n/g, '\n'), count };
}

const result = { dosyalar: [], eklenen: 0, baska: [] };
try {
  const inside = git('rev-parse', '--show-prefix').trim();
  const changed = git('diff', '--name-status', '--no-renames', base, '--', '.').split('\n').filter(Boolean).map(line => line.split('\t'));
  const fresh = git('ls-files', '--others', '--exclude-standard', '--', '.').split('\n').filter(Boolean);
  for (const name of fresh) result.baska.push({ dosya: name, neden: 'yeni dosya' });
  for (const [state, name] of changed) {
    const relative = name.startsWith(inside) ? name.slice(inside.length) : name;
    if (state !== 'M') { result.baska.push({ dosya: relative, neden: state === 'D' ? 'silinmiş' : 'yeni dosya' }); continue; }
    const before = strip(git('show', `${base}:${name}`));
    const file = path.join(root, relative);
    const after = strip(existsSync(file) ? readFileSync(file, 'utf8') : '');
    if (before.text !== after.text || after.count < before.count) result.baska.push({ dosya: relative, neden: 'test-id dışında değişiklik var' });
    else if (after.count > before.count) {
      result.dosyalar.push({ dosya: relative, eklenen: after.count - before.count });
      result.eklenen += after.count - before.count;
    }
  }
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
if (options.json) console.log(JSON.stringify(result));
else {
  console.log(`${result.eklenen} test-id eklendi (${result.dosyalar.length} dosya).`);
  console.log(result.baska.length ? `Başka değişiklikler:\n- ${result.baska.map(item => `${item.dosya}: ${item.neden}`).join('\n- ')}` : 'Başka hiçbir değişiklik yok.');
}
process.exit(result.baska.length ? 1 : 0);
