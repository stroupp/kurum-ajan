// Shared helpers for the flow scripts. No dependencies.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Version of this kit. Shown in every report so it is clear which scripts produced it. */
export const KIT_VERSION = '0.14.0';

/** The folder that contains tools/. */
export const kitRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The test project: the folder that contains tools/, or HEAL_PROJECT_ROOT when the kit runs from somewhere else. */
export const testsRoot = process.env.HEAL_PROJECT_ROOT ? path.resolve(process.env.HEAL_PROJECT_ROOT) : kitRoot;
export const flowDir = path.join(testsRoot, 'target', 'flow');
export const healDir = path.join(testsRoot, 'target', 'heal');
export const obstacleFile = path.join(testsRoot, 'engeller.md');
export const envFile = path.join(testsRoot, 'heal.env');
export const configFile = path.join(testsRoot, 'heal.config.json');
export const journalFile = path.join(testsRoot, 'heal-gunluk.jsonl');
export const logDir = path.join(testsRoot, 'heal-logs');
export const catalogFile = path.join(testsRoot, 'heal-bilesenler.json');

// ---------- project configuration ----------

/**
 * Everything that differs from one project to another lives in heal.config.json, not in the code.
 * Adapt the kit by editing that file; tools/rapor.mjs prints the non-default values, so the setup
 * of a machine can be understood without seeing any code.
 */
export const DEFAULT_CONFIG = {
  // Attribute that carries the test id in the UI code and in the DOM.
  testIdAttribute: 'data-test-id',
  // How a test id is built. Placeholders: {prefix} {page} {type} {name}. Empty parts are dropped.
  testIdFormat: '{prefix}-{page}-{type}-{name}',
  // Project prefix, for example "workflow". Empty: no prefix.
  testIdPrefix: '',
  // The word used in the id for each kind of element.
  testIdTypes: {
    button: 'btn', input: 'input', select: 'select', checkbox: 'checkbox', radio: 'radio', link: 'link',
    modal: 'modal', dialog: 'dialog', table: 'table', row: 'row', cell: 'cell', nav: 'nav', menu: 'menu',
    form: 'form', fieldset: 'fieldset', message: 'alert', panel: 'alert', error: 'error', item: 'item', page: 'page',
    tab: 'tab', accordion: 'accordion', card: 'card', pagination: 'pagination', tree: 'tree', upload: 'upload',
    stepper: 'stepper', tooltip: 'tooltip', tag: 'tag', text: 'text', title: 'title', list: 'list'
  },
  // Which elements get a test id. "all": every interactive element and every component in every
  // branch of the page, except pure layout and plumbing. "interactive": only elements a test
  // clicks, fills or asserts on.
  idCoverage: 'all',
  // Component names (after the library's common prefix is removed) that never get an id.
  skipComponents: '^(Fragment|Suspense|StrictMode|.*Provider|.*Context|.*Consumer|.*Router|Routes?|Switch|Redirect|Navigate|Outlet|ErrorBoundary|Row|Col|Column|Grid|Box|Flex|Stack|Space|Spacer|Divider|Container|Layout|Wrapper|Content|Icon|.*Icon|Trans|Helmet|Portal|Transition|Spin|Spinner|Loader|Loading|Skeleton)$',
  // Import shortcuts of the UI project that tsconfig.json does not declare: "@app/": "src/app/".
  importAliases: {},
  // Test data for business scenarios (see TestData.java). gatewayClass: the class that reaches the
  // database through the project's own SQL helper. allowedDatabases: the only databases tests may touch.
  // sources: named places to read from, so a person says "musteri" instead of a database and schema:
  //   [{ "name": "musteri", "database": "TSTDB", "schema": "CRM" }]
  // readRows: the kit may read the first rows of a table to profile its columns and to let the local model answer questions.
  db: { gatewayClass: '', dialect: 'oracle', allowedDatabases: [], sources: [], readRows: false },
  // Ids inside a sub component of the page use the component's name as {page} ("component") or the page's ("page").
  subComponentSegment: 'component',
  // Folders, relative to the test project root.
  javaTestRoot: 'src/test/java',
  featureRoot: 'src/test/resources',
  // Command that runs the tests, and how a Cucumber tag filter is passed to it.
  testCommand: '.\\run-tests.cmd',
  tagArgument: '-Dcucumber.filter.tags=',
  urlArgument: '-Dapp.url=', // used only when HEAL_APP_URL is set
  nameArgument: '-Dcucumber.filter.name=', // runs one scenario by name (tools/neden.mjs)
  extraTestArgs: [],
  // Healing.
  maxHealRuns: 3,
  confidentScore: 0.55,
  confidentMargin: 0.15,
  snippetChars: 4000,
  // Java packages (path fragments) whose stack frames are never the failing Page Object.
  ignoreFramesIn: ['support', 'hooks'],
  // Extra failure classes: name -> regular expression matched against the test output.
  extraFailureKinds: {},
  // Extra component names for the test id audit: kind -> regular expression on the JSX tag name.
  extraComponentKinds: {},
  // Class names or roles that mark an element a test asserts on (messages, result panels).
  assertableClassPattern: '(error|success|confirm|result|message|alert|toast|summary)',
  // Words that must never appear in logs and reports (company name, package prefix, project code).
  // Each is replaced with <gizli-1>, <gizli-2>...
  // Recorded service answers (tools/servis.mjs). values: what the profile shows the editor assistant:
  //   "masked" (field names, codes, numbers, dates, booleans; identity-like fields hidden) or
  //   "shape" (field names, types and codes only).
  // askLocalLlm: true lets the LOCAL model read the full answers to interpret them; only its
  //   filtered conclusion is shown. Turn it on only when the model runs inside your network.
  // hideFields / showFields: field names to always hide or always show, on top of the built-in rules.
  // How much code one request to the local model may carry when it reads code for rules (tools/kural.mjs).
  llmCodeChars: 24000,
  service: { values: 'masked', askLocalLlm: false, hideFields: [], showFields: [], llmChars: 12000 },
  maskWords: []
};

let cachedConfig;
export function config() {
  if (cachedConfig) return cachedConfig;
  let own = {};
  if (existsSync(configFile)) {
    try {
      own = JSON.parse(readFileSync(configFile, 'utf8').replace(/^﻿/, ''));
    } catch (error) {
      cachedConfig = { ...DEFAULT_CONFIG }; // set first: printing below goes through sanitize(), which reads the config
      configError = error.message;
      console.error(`heal.config.json okunamadi (${error.message}); varsayilan ayarlar kullaniliyor.`);
      return cachedConfig;
    }
  }
  cachedConfig = { ...DEFAULT_CONFIG, ...own, testIdTypes: { ...DEFAULT_CONFIG.testIdTypes, ...(own.testIdTypes ?? {}) }, db: { ...DEFAULT_CONFIG.db, ...(own.db ?? {}) }, service: { ...DEFAULT_CONFIG.service, ...(own.service ?? {}) } };
  return cachedConfig;
}

let configError;
/** The parse error of heal.config.json, if it could not be read. */
export function configProblem() {
  config();
  return configError;
}

/** Keys of heal.config.json whose value differs from the default. */
export function configOverrides() {
  const current = config();
  return Object.keys(current)
    .filter(key => !key.startsWith('_') && JSON.stringify(current[key]) !== JSON.stringify(DEFAULT_CONFIG[key]))
    .map(key => [key, current[key]]);
}

// ---------- machine settings and secrets ----------

/**
 * Loads heal.env (machine settings and secrets) into process.env. A variable that is already set in
 * the environment wins. Child processes (the test run) inherit the values. Returns the keys it found.
 */
// The command that runs the suite. run-tests.cmd applies the heal.env settings itself; when that
// file was not copied into the project, the same settings are applied here so the run still works.
export function resolveTestCommand(configured) {
  if (process.env.HEAL_TEST_CMD) return process.env.HEAL_TEST_CMD;
  if (!/run-tests\.cmd$/.test(configured) || existsSync(path.join(testsRoot, 'run-tests.cmd'))) return configured;
  const env = process.env;
  if (env.HEAL_JAVA_HOME) env.JAVA_HOME = env.HEAL_JAVA_HOME;
  const wrapper = path.join(testsRoot, 'mvnw.cmd');
  const maven = env.HEAL_MVN ? '"' + env.HEAL_MVN + '"' : existsSync(wrapper) ? '"' + wrapper + '"' : 'mvn';
  return maven + ' -q -B test' + (env.HEAL_MAVEN_SETTINGS ? ' -s "' + env.HEAL_MAVEN_SETTINGS + '"' : '')
    + (env.HEAL_CHROMEDRIVER ? ' "-Dwebdriver.chrome.driver=' + env.HEAL_CHROMEDRIVER + '"' : '')
    + (env.HEAL_EDGEDRIVER ? ' "-Dwebdriver.edge.driver=' + env.HEAL_EDGEDRIVER + '"' : '');
}

export function loadEnv() {
  if (!existsSync(envFile)) return [];
  const keys = [];
  for (const line of readFileSync(envFile, 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
    const match = /^\s*([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match || match[2].trim() === '') continue;
    keys.push(match[1]);
    if (process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].trim();
    }
  }
  findSettings();
  return keys;
}

/** Settings the kit found by itself because the panel field was empty: [{ key, from }]. */
export const foundSettings = [];

/** Fills what the machine already says: the tnsnames.ora of the Oracle client. Never overrides a filled field. */
function findSettings() {
  if (foundSettings.length > 0 || process.env.HEAL_TNS_FILE || process.env.HEAL_DB_JDBC_URL) return;
  const places = [
    [process.env.TNS_ADMIN, 'TNS_ADMIN'],
    [process.env.ORACLE_HOME && path.join(process.env.ORACLE_HOME, 'network', 'admin'), 'ORACLE_HOME']
  ];
  for (const [dir, from] of places) {
    if (dir && existsSync(path.join(dir, 'tnsnames.ora'))) {
      process.env.HEAL_TNS_FILE = path.join(dir, 'tnsnames.ora');
      foundSettings.push({ key: 'HEAL_TNS_FILE', from });
      return;
    }
  }
}

/** Folders where Maven keeps downloaded jars on this machine: the one settings.xml names first. */
export function mavenRepositories() {
  const out = [];
  const add = dir => {
    if (dir && existsSync(dir) && !out.includes(dir)) out.push(dir);
  };
  const fromOptions = /-Dmaven\.repo\.local=("[^"]+"|\S+)/.exec(process.env.MAVEN_OPTS ?? '')?.[1];
  add(fromOptions?.replace(/"/g, ''));
  for (const file of [path.join(os.homedir(), '.m2', 'settings.xml'), process.env.M2_HOME && path.join(process.env.M2_HOME, 'conf', 'settings.xml'),
    process.env.MAVEN_HOME && path.join(process.env.MAVEN_HOME, 'conf', 'settings.xml')]) {
    if (!file || !existsSync(file)) continue;
    const named = /<localRepository>\s*([^<]+?)\s*<\/localRepository>/.exec(readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, ''))?.[1];
    add(named?.replace(/\$\{user\.home\}/g, os.homedir()).replace(/\$\{env\.(\w+)\}/g, (all, name) => process.env[name] ?? all));
  }
  add(process.env.M2_REPO);
  add(path.join(os.homedir(), '.m2', 'repository'));
  return out;
}

/** --name value pairs and bare --flags; everything after "--" is returned as rest. */
export function parseArgs(argv = process.argv.slice(2)) {
  const split = argv.indexOf('--');
  const own = split >= 0 ? argv.slice(0, split) : argv;
  const options = {};
  for (let i = 0; i < own.length; i++) {
    if (!own[i].startsWith('--')) continue;
    const next = own[i + 1];
    if (next === undefined || next.startsWith('--')) {
      options[own[i].slice(2)] = true;
    } else {
      options[own[i].slice(2)] = next;
      i++;
    }
  }
  return { options, rest: split >= 0 ? argv.slice(split + 1) : [] };
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Local time as "2026-12-07 14:31". */
export function stamp(date = new Date()) {
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// ---------- sanitizing ----------

/**
 * Removes what must not leave the bank: secret values, hosts, IPs, file paths, e-mails, long numbers.
 * Best effort only. Read a record before sharing it.
 */
export function sanitize(text) {
  let cleaned = String(text);

  // Values of secrets that are loaded in this process (API key, passwords, cookies).
  for (const [name, value] of Object.entries(process.env)) {
    if (/KEY|PASSWORD|TOKEN|SECRET|COOKIE/.test(name) && value && value.length >= 6) {
      cleaned = cleaned.replaceAll(value, '<gizli>');
    }
  }

  // The project's own location first (it may contain spaces, which the generic path rule cannot follow).
  const forward = testsRoot.replaceAll('\\', '/');
  const ownRoots = [testsRoot, forward, `/${forward}`, encodeURI(forward), `/${encodeURI(forward)}`]
    .sort((a, b) => b.length - a.length);
  for (const ownRoot of ownRoots) {
    cleaned = cleaned.replaceAll(ownRoot, '<proje>');
  }
  (config().maskWords ?? []).forEach((word, index) => {
    if (typeof word === 'string' && word.length >= 2) {
      cleaned = cleaned.replace(new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), `<gizli-${index + 1}>`);
    }
  });
  return cleaned
    .replace(/\bfile:\/+<proje>/gi, '<proje>')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g, '$1 <gizli>')
    .replace(/\b[\w.+-]+@[\w-]+(\.[\w-]+)+\b/g, '<email>')
    .replace(/\b(https?|wss?):\/\/[^\s/"'<>)]+/gi, '$1://<host>')
    .replace(/\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b/g, '<ip>')
    .replace(/\bfile:\/+[^\s"'<>)]+/gi, '<path>')
    .replace(/\b[A-Za-z]:[\\/][^\s"'<>|)]+/g, '<path>')
    .replace(/(^|[\s"'(])\/(?:[\w.-]+\/){2,}[\w.-]+/g, '$1<path>')
    .replace(/\b\d{8,}\b/g, '<number>');
}

// ---------- journal and run logs ----------

/**
 * Appends one line to heal-gunluk.jsonl. Every script records what it did and how it ended, so
 * tools/rapor.mjs can show what works and what does not on this machine. Values are sanitized.
 */
export function journal(event) {
  try {
    const clean = JSON.parse(sanitize(JSON.stringify(event)));
    appendFileSync(journalFile, `${JSON.stringify({ t: stamp(), run: currentRun?.id, ...clean })}\n`, 'utf8');
  } catch {
    // The journal must never break the tool that writes to it.
  }
}

let currentRun;

/**
 * Starts the detailed log of this run: heal-logs/R0042-<tool>.log. From here on everything the
 * script prints is also written there, sanitized, and runLog() adds detail that is too long for
 * the screen (full test output, LLM requests and answers). tools/rapor.mjs --log R0042 pages
 * through it. Returns the run id.
 */
export function startRun(tool, argv = process.argv.slice(2)) {
  try {
    ensureDir(logDir);
    const numbers = readdirSync(logDir).map(name => Number(/^R(\d+)-/.exec(name)?.[1])).filter(Number.isFinite);
    const id = `R${String((numbers.length ? Math.max(...numbers) : 0) + 1).padStart(4, '0')}`;
    currentRun = { id, tool, file: path.join(logDir, `${id}-${tool}.log`), started: Date.now() };

    // Keep the newest 300 logs.
    const old = readdirSync(logDir).filter(name => /^R\d+-/.test(name)).sort().slice(0, -300);
    for (const name of old) unlinkSync(path.join(logDir, name));

    runLog(`# ${id} ${tool} | ${stamp()} | kit ${KIT_VERSION}`);
    runLog(`# args: ${argv.join(' ') || '(yok)'}`);
    runLog(`# node ${process.version} | ${os.platform()} ${os.release()}`);

    for (const method of ['log', 'error', 'warn']) {
      const original = console[method].bind(console);
      console[method] = (...parts) => {
        original(...parts);
        runLog(parts.map(part => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
      };
    }
    process.on('exit', code => {
      runLog(`# bitti: cikis kodu ${process.exitCode ?? code}, sure ${((Date.now() - currentRun.started) / 1000).toFixed(1)} sn`);
    });
    process.on('uncaughtException', error => {
      runLog(`# BEKLENMEYEN HATA: ${error.stack ?? error}`);
      journal({ tool, status: 'betik-hatasi', gist: String(error.message ?? error).slice(0, 160) });
      console.error(error);
      process.exit(1);
    });
    return id;
  } catch {
    return undefined;
  }
}

/** Writes text to the detailed run log only (not to the screen). Optionally under a section title. */
export function runLog(text, title) {
  if (!currentRun) return;
  try {
    appendFileSync(currentRun.file, `${title ? `\n----- ${title} -----\n` : ''}${sanitize(text)}\n`, 'utf8');
  } catch {
    // Logging must never break the tool.
  }
}

export function currentRunId() {
  return currentRun?.id;
}

// ---------- obstacles ----------

function versions() {
  const found = { node: process.version, os: `${os.platform()} ${os.release()}` };
  const pom = path.join(testsRoot, 'pom.xml');
  if (existsSync(pom)) {
    const xml = readFileSync(pom, 'utf8');
    for (const name of ['selenide', 'cucumber', 'testng']) {
      const match = new RegExp(`<${name}\\.version>([^<]+)<`).exec(xml);
      if (match) found[name] = match[1];
    }
    const release = /<maven\.compiler\.(?:release|source)>([^<]+)</.exec(xml);
    if (release) found.java = release[1];
  }
  return Object.entries(found).map(([name, value]) => `${name} ${value}`).join(', ');
}

/** The one or two lines of an error text that say what went wrong and where. */
export function gistOf(detail) {
  const lines = detail.split(/\r?\n/).map(line => line.replace(/^\[ERROR\]\s*/, '').trim()).filter(Boolean);
  const index = lines.findIndex(line => /cannot find symbol|Element (not found|should)|Undefined|Ambiguous|ERR_[A-Z_]+|Could not|Unable to|not recognized|Exception|Timeout/i.test(line));
  let cause = lines[Math.max(index, 0)] ?? '';
  if (cause.endsWith(':') && lines[index + 1]) cause += ` ${lines[index + 1]}`; // the message is on the next line
  const frame = /([A-Z]\w+\.(?:java|feature)):\[?(\d+)/.exec(detail);
  const symbol = lines.find(line => /^symbol:/.test(line));
  return [frame ? `${frame[1]}:${frame[2]}` : undefined, cause.replace(/<proje>\S*\s*/g, '').slice(0, 110), symbol]
    .filter(Boolean).join(' | ').slice(0, 170);
}

/**
 * Appends one obstacle record to engeller.md. Called by the scripts on every failure they cannot
 * resolve, and by Copilot through tools/obstacle.mjs. Returns the obstacle id (E01, E02...).
 */
export function recordObstacle({ step, kind, command, detail, tried }) {
  if (!existsSync(obstacleFile)) {
    appendFileSync(obstacleFile, [
      '# Engel kayıtları',
      '',
      'Akışta çözülemeyen her hata buraya aynı biçimde eklenir. Kayıtlar otomatik temizlenir',
      '(gizli değerler, sunucu adı, IP, dosya yolu, e-posta, uzun sayılar), ama paylaşmadan önce okuyun.',
      ''
    ].join('\n'), 'utf8');
  }

  const cleanDetail = sanitize(detail ?? '').trim();
  const id = `E${String((readFileSync(obstacleFile, 'utf8').match(/^## /gm) ?? []).length + 1).padStart(2, '0')}`;
  journal({ tool: 'engel', id, step: String(step), kind, gist: gistOf(cleanDetail), tried: tried ? sanitize(tried).slice(0, 120) : undefined });

  const record = [
    '',
    `## ${id} | ${stamp()} | adım: ${step} | sınıf: ${kind}${currentRun ? ` | kayıt: ${currentRun.id}` : ''}`,
    '',
    command ? `- Komut: \`${sanitize(command)}\`` : undefined,
    `- Sürümler: ${versions()}`,
    tried ? `- Denenen: ${sanitize(tried)}` : undefined,
    '',
    '```',
    cleanDetail.split(/\r?\n/).slice(0, 30).join('\n'),
    '```',
    ''
  ].filter(line => line !== undefined).join('\n');

  appendFileSync(obstacleFile, record, 'utf8');
  console.log(`Engel kaydı eklendi: engeller.md (${id}, adım ${step}, ${kind})`);
  return id;
}

// ---------- kit integrity ----------

/** Files that make up the kit, relative to the test project root. */
export function kitFiles() {
  const out = [];
  const walk = (dir, filter) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const entry = path.join(dir, name);
      if (statSync(entry).isDirectory()) walk(entry, filter);
      else if (filter(entry)) out.push(path.relative(kitRoot, entry).replaceAll('\\', '/'));
    }
  };
  walk(path.join(kitRoot, 'tools'), file => /\.(mjs|ps1|java)$/.test(file) &&!file.endsWith('manifest.json'));
  walk(path.join(kitRoot, '.github'), file => file.endsWith('.md'));
  for (const name of ['run-tests.cmd', 'ayarla.cmd']) {
    if (existsSync(path.join(kitRoot, name))) out.push(name);
  }
  return out.sort();
}

/**
 * One 5-character hash per line, ignoring line endings and trailing spaces. With these a machine can
 * report which original lines of a kit file were edited there, without showing any code.
 */
export function lineHashes(relative) {
  return readFileSync(path.join(kitRoot, relative), 'utf8').replace(/^﻿/, '').split(/\r?\n/)
    .map(line => createHash('sha256').update(line.trimEnd()).digest('hex').slice(0, 5));
}

/**
 * Compares the kit files on this machine with tools/manifest.json.
 * Returns { kit, changed: [{file, added, removed, originalLines}], missing: [file], extra: [file] }.
 * originalLines are line ranges of the released file that no longer exist here, e.g. "120-124,301".
 */
export function compareWithManifest() {
  const manifestFile = path.join(kitRoot, 'tools', 'manifest.json');
  if (!existsSync(manifestFile)) return undefined;
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  const present = kitFiles().filter(name => !name.startsWith('tools/dev/'));
  const result = { kit: manifest.kit, changed: [], missing: [], extra: present.filter(name => !(name in manifest.files)) };

  for (const [file, joined] of Object.entries(manifest.files)) {
    if (!present.includes(file)) {
      result.missing.push(file);
      continue;
    }
    const original = joined.match(/.{5}/g) ?? [];
    const current = lineHashes(file);
    if (original.join('') === current.join('')) continue;

    // Longest common subsequence of the two line lists: what is outside it was removed or added.
    const rows = original.length;
    const columns = current.length;
    const table = Array.from({ length: rows + 1 }, () => new Uint16Array(columns + 1));
    for (let i = rows - 1; i >= 0; i--) {
      for (let j = columns - 1; j >= 0; j--) {
        table[i][j] = original[i] === current[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
      }
    }
    const gone = [];
    let i = 0;
    let j = 0;
    while (i < rows && j < columns) {
      if (original[i] === current[j]) { i++; j++; }
      else if (table[i + 1][j] >= table[i][j + 1]) gone.push(++i);
      else j++;
    }
    while (i < rows) gone.push(++i);
    const added = columns - (rows - gone.length);
    const ranges = [];
    for (const line of gone) {
      const last = ranges.at(-1);
      if (last && line - last[1] <= 1) last[1] = line;
      else ranges.push([line, line]);
    }
    result.changed.push({
      file,
      added,
      removed: gone.length,
      originalLines: ranges.slice(0, 8).map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(',') + (ranges.length > 8 ? ',...' : '')
    });
  }
  return result;
}

// ---------- BFF and BE code: a local folder, or a repository the kit fetches itself ----------

const LAYER_KEYS = { bff: ['HEAL_BFF_ROOT', 'HEAL_BFF_REPO'], be: ['HEAL_BE_ROOT', 'HEAL_BE_REPO'] };

/** "address" or "address#branch" from heal.env, as { url, branch, dir }. The copy is kept outside the test project. */
export function layerRepo(name) {
  const spec = (process.env[LAYER_KEYS[name][1]] ?? '').trim();
  if (!spec) return undefined;
  const cut = spec.lastIndexOf('#');
  const url = cut > 0 ? spec.slice(0, cut) : spec;
  const branch = cut > 0 ? spec.slice(cut + 1).trim() : '';
  const dir = path.join(os.homedir(), '.heal-kit', 'kod', `${name}-${createHash('sha1').update(spec).digest('hex').slice(0, 10)}`);
  return { url, branch, dir };
}

/**
 * Fetches the newest state of a layer's repository into the kit's own copy: one commit deep, read by
 * the kit only, never pushed. Uses the git sign-in the user already has; it never asks for a password.
 * Returns { ok, dir, message }.
 */
export function syncLayer(name) {
  const repo = layerRepo(name);
  if (!repo) return { ok: false, message: 'depo adresi tanımlı değil' };
  const git = args => spawnSync('git', ['-c', 'core.longpaths=true', ...args], { windowsHide: true, encoding: 'utf8', timeout: 600000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  const fresh = !existsSync(path.join(repo.dir, '.git'));
  let result;
  if (fresh) {
    mkdirSync(path.dirname(repo.dir), { recursive: true });
    result = git(['clone', '--depth', '1', '--single-branch', ...(repo.branch ? ['--branch', repo.branch] : []), repo.url, repo.dir]);
  } else {
    result = git(['-C', repo.dir, 'fetch', '--depth', '1', 'origin', ...(repo.branch ? [repo.branch] : [])]);
    if (result.status === 0) result = git(['-C', repo.dir, 'reset', '--hard', 'FETCH_HEAD']);
  }
  if (result.error) return { ok: false, dir: repo.dir, message: 'git çalıştırılamadı (git kurulu ve PATH içinde olmalı)' };
  if (result.status !== 0) {
    const text = `${result.stderr ?? ''}`;
    const reason = /Remote branch .* not found|couldn't find remote ref/i.test(text) ? 'dal bulunamadı: adresin sonundaki #dal adını kontrol edin'
      : /Authentication failed|could not read Username|terminal prompts disabled|\b40[13]\b/i.test(text) ? 'git oturumu yok ya da yetki yok: bir kez komut satırında "git ls-remote <depo adresi>" çalıştırıp giriş yapın'
        : /not found|does not exist|Could not resolve|unable to access/i.test(text) ? 'depo adresine ulaşılamadı: adresi ve ağı kontrol edin'
          : 'git hata verdi; ayrıntı: node tools/rapor.mjs --log son';
    runLog(`git cikis kodu ${result.status}\n${text}`, `depo ${name}`);
    return { ok: false, dir: repo.dir, message: reason };
  }
  return { ok: true, dir: repo.dir, message: fresh ? 'indirildi' : 'güncellendi' };
}

/**
 * Folder of a layer's code. A folder given in heal.env wins; otherwise the kit's copy of the repository,
 * fetched when it is missing or older than `maxAgeHours`. Returns { root, source, note } (root undefined when neither is set or the fetch failed).
 */
export function layerRoot(name, { maxAgeHours = 12 } = {}) {
  const folder = (process.env[LAYER_KEYS[name][0]] ?? '').trim();
  if (folder) return { root: folder, source: 'klasör' };
  const repo = layerRepo(name);
  if (!repo) return { root: undefined, source: 'yok' };
  const stamp = path.join(repo.dir, '.git', 'FETCH_HEAD');
  const head = path.join(repo.dir, '.git', 'HEAD');
  const marker = existsSync(stamp) ? stamp : head;
  const stale = !existsSync(marker) || Date.now() - statSync(marker).mtimeMs > maxAgeHours * 3600000;
  if (!stale) return { root: repo.dir, source: 'depo' };
  const synced = syncLayer(name);
  if (synced.ok) return { root: repo.dir, source: 'depo', note: synced.message };
  // An older copy is still better than nothing.
  return existsSync(head) ? { root: repo.dir, source: 'depo', note: `güncellenemedi (${synced.message}); eldeki kopya kullanılıyor` } : { root: undefined, source: 'depo', note: synced.message };
}
