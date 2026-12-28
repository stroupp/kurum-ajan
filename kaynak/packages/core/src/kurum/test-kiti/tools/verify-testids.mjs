#!/usr/bin/env node
// Checks that the test ids in the plan really reach the DOM.
//
//   node tools/verify-testids.mjs [--plan <plan.json>]
//
// Reads the page snapshots that FailureHooks wrote during the last test run (run the tests with
// -Dheal.snapshot=always so passing scenarios are captured too) and compares them with the plan.
// An id that is in the React source but in no snapshot usually means a component does not forward
// the prop to the DOM, or no scenario ever made that element appear.
//
// It also feeds the component catalog: what each element with a test id became in the DOM, and which
// Selenide actions the Page Objects call on it.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { recordRuntime, shapeAdvice } from './catalog.mjs';
import { config, flowDir, healDir, journal, parseArgs, recordObstacle, startRun, testsRoot } from './lib.mjs';

startRun('verify');
const { options } = parseArgs();
const planFile = path.resolve(options.plan ?? path.join(flowDir, 'testid-plan.json'));
const plan = JSON.parse(readFileSync(planFile, 'utf8'));

const snapshotDir = path.join(healDir, 'snapshots');
const snapshotFiles = [
  ...(existsSync(snapshotDir) ? readdirSync(snapshotDir).map(name => path.join(snapshotDir, name)) : []),
  path.join(healDir, 'failed-candidates.json')
].filter(file => file.endsWith('.json') && existsSync(file));

if (snapshotFiles.length === 0) {
  recordObstacle({ step: 4, kind: 'dokum-yok', command: 'verify-testids', detail: 'No page snapshot found under target/heal. Was the suite run with -Dheal.snapshot=always, and is FailureHooks on the glue path?' });
  process.exit(1);
}

const inDom = new Map(); // test id -> how it looks in the DOM
for (const file of snapshotFiles) {
  for (const candidate of JSON.parse(readFileSync(file, 'utf8')).candidates) {
    const known = inDom.get(candidate.testId);
    // Keep the richest view of the element over all snapshots.
    if (!known || (candidate.inner?.length ?? 0) > (known.inner?.length ?? 0)) {
      inDom.set(candidate.testId, { tag: candidate.tag, type: candidate.type, role: candidate.role, shadow: candidate.shadow, inner: candidate.inner });
    }
  }
}

const expected = plan.items
  .filter(item => item.applied || item.status === 'ok' || item.status === 'nonconforming')
  .map(item => ({ id: item.existing ?? item.proposed, item }));
// An id built at run time (list items) counts as found when some id in the DOM starts with its fixed part.
const domIdFor = id => (id.includes('<') ? [...inDom.keys()].find(known => known.startsWith(id.split('<')[0])) : inDom.has(id) ? id : undefined);
const missing = expected.filter(({ id }) => !domIdFor(id));

// Actions the Page Objects call on each id: byTestId("x").setValue(...).pressEnter() -> setValue, pressEnter
const actions = {};
for (const file of walk(path.join(testsRoot, config().javaTestRoot))) {
  const source = readFileSync(file, 'utf8');
  for (const match of source.matchAll(/byTestId\(\s*"([^"]+)"\s*\)((?:\s*\.\s*[\w$]+\s*\((?:[^()]|\([^()]*\))*\))+)/g)) {
    const names = [...match[2].matchAll(/\.\s*([\w$]+)\s*\(/g)].map(call => call[1]);
    actions[match[1]] = [...new Set([...(actions[match[1]] ?? []), ...names])];
  }
}
const dom = Object.fromEntries(expected.filter(({ id }) => domIdFor(id)).map(({ id }) => [id, inDom.get(domIdFor(id))]));
recordRuntime(plan.page, dom, Object.fromEntries(expected.filter(({ id }) => actions[id]).map(({ id }) => [id, actions[id]])));

// Components whose id sits on a wrapper while the test types into it: the usual cause of a failing setValue.
const wrapped = expected
  .filter(({ id }) => domIdFor(id))
  .map(({ id, item }) => ({ id, item, advice: shapeAdvice(inDom.get(domIdFor(id)), actions[id]) }))
  .filter(({ advice }) => /iç elemana yapılmalı/.test(advice));

journal({
  tool: 'verify', page: plan.page, expected: expected.length, found: expected.length - missing.length,
  missing: missing.map(({ id }) => id).slice(0, 6), wrapped: wrapped.map(({ id }) => id).slice(0, 6)
});
console.log(`Sayfa: ${plan.page} | döküm: ${snapshotFiles.length} | beklenen id: ${expected.length} | DOM'da bulunan: ${expected.length - missing.length}`);

if (wrapped.length > 0) {
  console.log('\nId sarmalayıcıda duruyor, test ise yazma/seçme yapıyor:');
  for (const { id, item, advice } of wrapped) console.log(`- \`${id}\` (<${item.tag}>): ${advice}`);
}
if (missing.length === 0) {
  console.log('Tüm test-id\'ler DOM\'da görüldü.');
  console.log('Bileşen ayrıntısı: node tools/rapor.mjs --bilesenler');
  process.exit(0);
}

console.log('\nKodda var, hiçbir dökümde yok:');
for (const { id, item } of missing) {
  const reason = item.status === 'component'
    ? 'bileşen prop\'u DOM\'a aktarmıyor olabilir'
    : item.status === 'inside-component' ? 'id kullanım yerinden gelmeli' : 'hiçbir senaryo bu elemanı görünür yapmamış olabilir';
  console.log(`- \`${id}\` (${item.file}:${item.line}, <${item.tag}>): ${reason}`);
}
console.log('Bileşen ayrıntısı: node tools/rapor.mjs --bilesenler');
process.exit(1);

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap(name => {
    const entry = path.join(dir, name);
    return statSync(entry).isDirectory() ? walk(entry) : entry.endsWith('.java') ? [entry] : [];
  });
}
