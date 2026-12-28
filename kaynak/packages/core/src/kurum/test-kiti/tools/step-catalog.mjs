#!/usr/bin/env node
// Lists what already exists in the test project, so new tests reuse it instead of duplicating it.
//
//   node tools/step-catalog.mjs
//
// Output: every Cucumber step definition, every Page Object with its public methods, and the
// package layout to follow.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { config, journal, startRun, testsRoot } from './lib.mjs';

startRun('catalog');

const javaRoot = path.join(testsRoot, config().javaTestRoot);
const featureRoot = path.join(testsRoot, config().featureRoot);
const javaFiles = walk(javaRoot).filter(file => file.endsWith('.java'));

const steps = [];
const pages = [];
for (const file of javaFiles) {
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(/@(Given|When|Then|And|But)\(\s*"((?:[^"\\]|\\.)*)"\s*\)/g)) {
    steps.push({ keyword: match[1], text: match[2], file: rel(file) });
  }
  if (!/@(Given|When|Then)\(/.test(source) && /(byTestId|\$\(|\$\$\()/.test(source) && !config().ignoreFramesIn.some(part => file.includes(`${path.sep}${part}${path.sep}`))) {
    const methods = [...source.matchAll(/public\s+[\w<>\[\]]+\s+(\w+)\s*\(([^)]*)\)/g)].map(match => `${match[1]}(${match[2].trim()})`);
    pages.push({ file: rel(file), methods });
  }
}

console.log('## Mevcut step tanımları (yeni step yazmadan önce bunları kullan)\n');
for (const step of steps) {
  console.log(`- ${step.keyword} \`${step.text}\` (${step.file})`);
}

console.log('\n## Mevcut Page Object\'ler\n');
for (const page of pages) {
  console.log(`- ${page.file}: ${page.methods.join(', ')}`);
}

journal({ tool: 'catalog', steps: steps.length, pages: pages.length });
console.log('\n## Feature dosyaları\n');
for (const file of walk(featureRoot).filter(name => name.endsWith('.feature'))) {
  const tags = [...new Set(readFileSync(file, 'utf8').match(/@[\w-]+/g) ?? [])];
  console.log(`- ${rel(file)}${tags.length ? ` (etiketler: ${tags.join(' ')})` : ''}`);
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap(name => {
    const entry = path.join(dir, name);
    return statSync(entry).isDirectory() ? walk(entry) : [entry];
  });
}

function rel(file) {
  return path.relative(testsRoot, file).replaceAll('\\', '/');
}
