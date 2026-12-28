// Talks to the local LLM (OpenAI-compatible chat completions). Used by heal.mjs and llm-test.mjs.
import { config, runLog } from './lib.mjs';

export function llmConfigured() {
  return Boolean(process.env.HEAL_LLM_ENDPOINT);
}

function headers() {
  const out = { 'Content-Type': 'application/json' };
  if (process.env.HEAL_LLM_API_KEY) out.Authorization = `Bearer ${process.env.HEAL_LLM_API_KEY}`;
  return out;
}

/** Why a request failed, in a form that can be acted on. */
function failureHint(status, error) {
  if (error) {
    const code = error.cause?.code ?? error.cause?.message ?? error.name;
    if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code)) return `sertifika (${code}): NODE_EXTRA_CA_CERTS ile kurum kok sertifikasini gosterin`;
    if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(code)) return `sunucuya ulasilamadi (${code}): adresi ve agi kontrol edin`;
    if (/Timeout|Abort/i.test(code)) return 'zaman asimi: sunucu cevap vermedi';
    return `baglanti hatasi (${code})`;
  }
  if (status === 401 || status === 403) return 'yetki: HEAL_LLM_API_KEY yanlis ya da eksik';
  if (status === 404) return 'adres bulunamadi: sonu /chat/completions olmali, model adi dogru olmali';
  if (status === 429) return 'sunucu mesgul ya da kota doldu';
  if (status >= 500) return 'sunucu hatasi';
  return undefined;
}

/** Model names the server reports, or [] if it has no model list. */
export async function listModels() {
  const started = Date.now();
  try {
    const url = process.env.HEAL_LLM_ENDPOINT.replace(/\/chat\/completions\/?$/, '/models');
    const response = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(10000) });
    const text = await response.text();
    runLog(`HTTP ${response.status}, ${Date.now() - started} ms\n${text.slice(0, 3000)}`, 'LLM model listesi');
    if (!response.ok) return { models: [], status: response.status };
    return { models: (JSON.parse(text).data ?? []).map(model => model.id).filter(Boolean), status: response.status };
  } catch (error) {
    runLog(`hata: ${error.cause?.code ?? error.message}`, 'LLM model listesi');
    return { models: [], error: failureHint(undefined, error) };
  }
}

/**
 * One chat call. Never throws. `logRequest` is what goes to the run log instead of the messages
 * themselves, for callers whose messages hold project code.
 */
export async function chat(messages, { maxTokens, timeoutMs = 90000, title = 'LLM', logRequest, logResponse = true } = {}) {
  const body = { model: process.env.HEAL_LLM_MODEL ?? 'default', temperature: 0, messages };
  if (maxTokens) body.max_tokens = maxTokens;
  const size = messages.reduce((sum, message) => sum + message.content.length, 0);
  runLog(`model: ${body.model} | mesaj: ${messages.length} | karakter: ${size}\n${logRequest ?? JSON.stringify(messages, null, 1)}`, `${title} istek`);

  const started = Date.now();
  try {
    const response = await fetch(process.env.HEAL_LLM_ENDPOINT, {
      method: 'POST', headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs)
    });
    const text = await response.text();
    const ms = Date.now() - started;
    runLog(`HTTP ${response.status}, ${ms} ms, ${text.length} karakter\n${logResponse || !response.ok ? text.slice(0, 6000) : '(cevap kayda yazilmadi)'}`, `${title} cevap`);
    let json;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    const message = json?.choices?.[0]?.message;
    return {
      ok: response.ok && typeof message?.content === 'string',
      status: response.status,
      ms,
      content: message?.content ?? '',
      hasReasoningField: Boolean(message?.reasoning_content ?? message?.reasoning),
      finish: json?.choices?.[0]?.finish_reason,
      usage: json?.usage,
      hint: response.ok ? (typeof message?.content === 'string' ? undefined : 'cevap OpenAI bicimde degil (choices[0].message.content yok)') : failureHint(response.status),
      raw: text.slice(0, 300).replace(/\s+/g, ' ')
    };
  } catch (error) {
    const ms = Date.now() - started;
    runLog(`hata, ${ms} ms: ${error.cause?.code ?? error.cause?.message ?? error.message}`, `${title} cevap`);
    return { ok: false, ms, content: '', hint: failureHint(undefined, error), raw: '' };
  }
}

/**
 * Pulls the JSON object out of a model answer. Models wrap it in different ways: thinking blocks,
 * markdown fences, a sentence before or after. Returns what was found and how it was wrapped.
 */
export function parseAnswer(content) {
  const wrapping = [];
  let text = String(content);
  if (/<think>[\s\S]*?<\/think>/i.test(text)) {
    wrapping.push('think-blogu');
    text = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  }
  if (/```/.test(text)) wrapping.push('kod-citi');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return { json: undefined, wrapping, problem: 'cevapta JSON yok' };
  if (text.slice(0, start).replace(/```\w*/g, '').trim() || text.slice(end + 1).replace(/```/g, '').trim()) wrapping.push('ek-metin');
  try {
    return { json: JSON.parse(text.slice(start, end + 1)), wrapping };
  } catch {
    return { json: undefined, wrapping, problem: 'JSON ayristirilamadi' };
  }
}

/** The messages of a heal request. Shared so the LLM test exercises exactly what the healer sends. */
export function healMessages({ missingId, codeContext, candidates, snippet }) {
  const attribute = config().testIdAttribute;
  return [
    {
      role: 'system',
      content: `You repair a broken UI test locator. A test looked for an element by ${attribute} and did not find it. `
        + 'Decide which element on the page is the one the test meant. Answer only JSON: {"testId": string|null, "ref": string|null, "reason": string}. '
        + `If the element now has a different ${attribute}, return that testId; it must be one of the candidates. `
        + `If the element is on the page but has no ${attribute}, return its ref (e1, e2...) from the page snippet. `
        + 'If nothing clearly fits, return both as null. Never invent an id or a selector.'
    },
    {
      role: 'user',
      content: `Missing test id: ${missingId}\n\nPage Object code around the failing line:\n${codeContext}\n\n`
        + `Candidates (test ids on the page that this Page Object does not use yet):\n${JSON.stringify(candidates, null, 1)}\n\n`
        + `Page snippet around the neighbouring elements (indented outline; elements without a test id carry a ref):\n${snippet ?? 'not available'}`
    }
  ];
}
