#!/usr/bin/env node
// Checks the scenarios written for a page without a model: is there a scenario, does each one verify
// something, are all its steps defined, and does the code avoid the shortcuts that make a test pass
// without testing (fixed waits, swallowed errors, skipped scenarios).
//
//   node tools/test-kontrol.mjs --sayfa limitler [--json] [--kurallar K01,K04]
//
// --kurallar: business rules that must have a scenario (named "K01 ..." or tagged @K01).
//
// Exit code 0: nothing wrong. 1: the list says what to fix.
import { config, journal, loadEnv, parseArgs, startRun } from './lib.mjs';
import { sources, stepsOf, traceOf } from './adimlar.mjs';
import { ruleKey, scenariosOf } from './kurallar.mjs';

loadEnv();
startRun('test-kontrol');
const own = file => !config().ignoreFramesIn.some(part => file.includes(`/${part}/`));
const { options } = parseArgs();
if (typeof options.sayfa !== 'string' || !/^[\w-]+$/.test(options.sayfa)) {
  console.error('Kullanım: node tools/test-kontrol.mjs --sayfa <ad> [--json]');
  process.exit(2);
}

const problems = [];
const scenarios = scenariosOf(options.sayfa);
if (scenarios.length === 0) problems.push(`@${options.sayfa} etiketli senaryo yok`);
const used = new Set();
for (const scenario of scenarios) {
  const say = text => problems.push(`"${scenario.name}": ${text}`);
  if (scenario.tags.some(tag => /^@?(ignore|wip|disabled|skip|manual)$/i.test(tag))) say('atlanan senaryo etiketi var');
  const steps = stepsOf(scenario);
  const parts = steps.map(step => ({ step, trace: step.definition && traceOf(step.definition) }));
  for (const part of parts) for (const file of part.trace?.files ?? []) used.add(file);
  const missing = steps.filter(step => !step.definition);
  if (missing.length) say(`tanımı bulunamayan adım: ${missing.map(step => step.text).join(' | ')}`);
  const thens = parts.filter(part => part.step.keyword === 'Then');
  if (thens.length === 0) say('Then adımı yok, hiçbir şeyi doğrulamıyor');
  const blind = thens.filter(part => part.trace && !part.trace.asserts);
  if (blind.length) say(`doğrulama içermeyen Then adımı: ${blind.map(part => part.step.text).join(' | ')}`);
}
const covered = new Set(scenarios.flatMap(scenario => scenario.rules));
for (const rule of String(options.kurallar ?? '').split(',').map(ruleKey).filter(Boolean)) {
  if (!covered.has(rule)) problems.push(`${rule} kuralı için senaryo yok (senaryonun adı "${rule} ..." diye başlamalı)`);
}
// Only the files these scenarios use, without the kit's own helpers: older code is not judged here.
for (const { file, source } of sources) {
  if (!used.has(file) || !own(file)) continue;
  if (/Thread\.sleep\s*\(|\bSelenide\.sleep\s*\(|(?<![\w.])sleep\s*\(\s*\d/.test(source)) problems.push(`${file}: sabit bekleme var (sleep); koşula bağlı bekleme kullanın`);
  if (/catch\s*\((?:[^)]*(?:Throwable|Error|Exception)[^)]*)\)\s*\{\s*(?:\/\/[^\n]*\s*)*\}/.test(source)) problems.push(`${file}: hata yutan boş catch var`);
  if (/assertTrue\s*\(\s*true\s*\)|assertThat\(true\)/.test(source)) problems.push(`${file}: her zaman doğru olan doğrulama var`);
}

journal({ tool: 'test-kontrol', page: options.sayfa, scenarios: scenarios.length, problems: problems.length });
if (options.json) console.log(JSON.stringify({ senaryo: scenarios.map(item => ({ ad: item.name, etiketler: item.tags, kurallar: item.rules })), sorunlar: problems }));
else {
  console.log(`${scenarios.length} senaryo: ${scenarios.map(item => item.name).join(', ')}`);
  console.log(problems.length ? `Sorunlar:\n- ${problems.join('\n- ')}` : 'Sorun yok.');
}
process.exit(problems.length ? 1 : 0);
