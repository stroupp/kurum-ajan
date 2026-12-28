// The test id naming standard, read from heal.config.json:
//   testIdFormat  "{prefix}-{page}-{type}-{name}"
//   testIdPrefix  project prefix
//   testIdTypes   the word used for each kind of element (button -> btn, message -> alert ...)
import { config } from './lib.mjs';

const TURKISH = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', İ: 'i', Ö: 'o', Ş: 's', Ü: 'u' };

/** Lower-case words of a label, identifier or class name: "Yeni Limit" -> ["yeni","limit"], "saveLimit" -> ["save","limit"]. */
export function slugTokens(value) {
  return String(value)
    .replace(/[çğıöşüÇĞİÖŞÜ]/g, char => TURKISH[char])
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The word the standard uses for a kind of element. */
export function typeWord(kind) {
  return config().testIdTypes[kind] ?? kind;
}

/** Builds an id from its parts. `name` is a list of words or a ready string; empty parts are dropped. */
export function buildId({ page, kind, name, type }) {
  const parts = {
    prefix: config().testIdPrefix,
    page,
    // `type` overrides the word for components the standard has no kind for (accordion, summary ...).
    type: type ?? typeWord(kind),
    name: Array.isArray(name) ? name.join('-') : name ?? ''
  };
  return config().testIdFormat
    .replace(/\{(\w+)\}/g, (_, key) => parts[key] ?? '')
    .split('-').filter(Boolean).join('-');
}

/** Words that must not be repeated in the name part of an id. */
export function reservedWords(page, kind) {
  return new Set([...slugTokens(config().testIdPrefix), ...slugTokens(page), kind, typeWord(kind)]);
}

/** Checks an existing id against the standard. Returns a note when it does not conform. */
export function conformance(id, extraType) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)+$/.test(id)) return 'kebab-case değil';
  const tokens = id.split('-');
  const types = new Set([...Object.values(config().testIdTypes), ...(extraType ? [extraType] : [])]);
  const prefix = slugTokens(config().testIdPrefix).join('-');
  if (prefix && !id.startsWith(`${prefix}-`)) return `proje öneki (${prefix}) yok`;
  if (!tokens.some(token => types.has(token))) return 'tür adı yok (btn, input, select ...)';
  const last = tokens.at(-1);
  if (/^\d+$/.test(last) && !tokens.some(token => ['item', 'row', 'card', 'cell'].includes(token))) return 'sayı ile adlandırılmış';
  return undefined;
}
