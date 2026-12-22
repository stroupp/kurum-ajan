import { Egress } from "@opencode/util/kurum/egress"
import zlib from "node:zlib"

export interface Step {
  readonly name: string
  readonly ok: boolean
  readonly detail: string
  readonly ms: number
}

const TOOL = {
  type: "function",
  function: {
    name: "dosya_oku",
    description: "Verilen yoldaki dosyanın içeriğini döndürür.",
    parameters: {
      type: "object",
      properties: { yol: { type: "string", description: "Dosya yolu" } },
      required: ["yol"],
    },
  },
}

interface Delta {
  text: string
  reasoning: boolean
  calls: { id: string; name: string; arguments: string }[]
  finish?: string
}

async function stream(response: Response): Promise<Delta> {
  const result: Delta = { text: "", reasoning: false, calls: [] }
  const decoder = new TextDecoder()
  let buffer = ""
  const line = (value: string) => {
    if (!value.startsWith("data:")) return
    const data = value.slice(5).trim()
    if (!data || data === "[DONE]") return
    const parsed = JSON.parse(data)
    if (parsed.error) throw new Error(parsed.error.message ?? JSON.stringify(parsed.error))
    const choice = parsed.choices?.[0]
    if (!choice) return
    if (choice.finish_reason) result.finish = choice.finish_reason
    result.text += choice.delta?.content ?? ""
    if (choice.delta?.reasoning_content || choice.delta?.reasoning) result.reasoning = true
    for (const call of choice.delta?.tool_calls ?? []) {
      const current = (result.calls[call.index ?? 0] ??= { id: "", name: "", arguments: "" })
      if (call.id) current.id = call.id
      if (call.function?.name) current.name += call.function.name
      current.arguments += call.function?.arguments ?? ""
    }
  }
  for await (const chunk of response.body!) {
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ""
    lines.forEach(line)
  }
  line(buffer)
  return result
}

interface Target {
  readonly baseURL: string
  readonly headers: Record<string, string>
  readonly output?: number
  readonly body?: object
}

const headersFor = (input: { headers: Record<string, string>; key?: string }) => ({
  "content-type": "application/json",
  ...input.headers,
  ...(input.key ? { authorization: `Bearer ${input.key}` } : {}),
})

async function fail(response: Response): Promise<never> {
  const raw = await response.text()
  const text = (() => {
    try {
      const value = JSON.parse(raw)
      return String(value.error?.message ?? value.message ?? raw)
    } catch {
      return raw
    }
  })().slice(0, 300)
  const hint =
    response.status === 401 || response.status === 403
      ? "Anahtar kabul edilmedi. "
      : response.status === 429
        ? "Bu bir ayar hatası değil; o saatten sonra yeniden test edin. "
        : response.status === 404
          ? "Adres veya model adı bulunamadı; adresin sonu genellikle /v1 olur. "
          : ""
  throw new Error(`${hint}HTTP ${response.status}${text ? `: ${text}` : ""}`)
}

const explain = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  return /timed? ?out|abort/i.test(message) ? "Süre doldu, sunucu yanıtı bitirmedi. Düşünme düzeyini düşürüp yeniden deneyin." : message
}

async function chat(target: Target, model: string, messages: unknown[], tools: boolean): Promise<Delta> {
  const response = await Egress.probeFetch(`${target.baseURL}/chat/completions`, {
    method: "POST",
    headers: target.headers,
    body: JSON.stringify({
      model,
      messages,
      stream: true,
      // Düşünme de bu sınırdan yer; dar sınır, çalışan bir modeli araç çağıramıyor gibi gösterir.
      max_tokens: Math.min(target.output || 16_384, 16_384),
      ...target.body,
      ...(tools ? { tools: [TOOL], tool_choice: "auto" } : {}),
    }),
    signal: AbortSignal.timeout(180_000),
  })
  if (!response.ok) await fail(response)
  const result = await stream(response)
  if (result.finish === "length" && result.calls.length === 0)
    throw new Error("Model yanıta geçemeden çıktı sınırına takıldı. “En fazla çıktı” değerini yükseltin veya düşünme düzeyini düşürün.")
  return result
}

async function listModels(target: Target) {
  const response = await Egress.probeFetch(`${target.baseURL}/models`, { headers: target.headers, signal: AbortSignal.timeout(15_000) })
  if (!response.ok) await fail(response)
  const value = (await response.json()) as { data?: { id: string; max_model_len?: number; context_length?: number }[] }
  return (value.data ?? []).map((item) => ({ id: item.id, context: item.max_model_len ?? item.context_length }))
}

const COLORS = [
  { name: "kırmızı", match: /kırmızı|kirmizi|\bred\b/i, rgb: [220, 20, 30] },
  { name: "yeşil", match: /yeşil|yesil|green/i, rgb: [20, 160, 60] },
  { name: "mavi", match: /mavi|blue/i, rgb: [30, 90, 220] },
  { name: "sarı", match: /sarı|sari|yellow/i, rgb: [245, 210, 20] },
] as const

/** Rastgele iki renkli bir resim gösterir; görüntüyü yok sayan bir model tahminle geçemesin. */
async function readsImages(target: Target, model: string) {
  const left = Math.floor(Math.random() * COLORS.length)
  const right = (left + 1 + Math.floor(Math.random() * (COLORS.length - 1))) % COLORS.length
  const [a, b] = [COLORS[left]!, COLORS[right]!]
  const result = await chat(
    target,
    model,
    [
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:image/png;base64,${halves(a.rgb, b.rgb)}` } },
          { type: "text", text: "Resmin sol yarısı ile sağ yarısı farklı renkte. Önce sol yarının, sonra sağ yarının rengini yaz. Yalnızca iki kelime yaz; örnek: mor, gri" },
        ],
      },
    ],
    false,
  )
  const text = result.text.replace(/<think>[\s\S]*?<\/think>/g, "")
  const [first, second] = [text.search(a.match), text.search(b.match)]
  if (first < 0 || second < first) throw new Error(`Model görüntüyü okuyamadı ya da yanlış okudu (${a.name}, ${b.name} yerine "${text.trim().slice(0, 80)}").`)
  return result
}

/** Görsel okuyabildiği adından anlaşılan modeller; adı kesin olanlar önce denenir. */
const VISION = /qwen.*(vl|3\.[5-9])|vl\b|vision|llava|pixtral|gemma-?3/i
const rank = (id: string) => (/vl|vision|llava|pixtral/i.test(id) ? 0 : /qwen-?3\.[56]/i.test(id) ? 1 : 2)

/** Sunucunun listesinden görüntü okuyabilen modeli bulur ve gerçekten okuduğunu dener. `model` verilirse yalnızca o denenir. */
export async function findEye(input: { baseURL: string; key?: string; headers: Record<string, string>; model?: string; body?: object }) {
  await Egress.verify(input.baseURL, false)
  const target: Target = { baseURL: input.baseURL, headers: headersFor(input), body: input.body }
  // Bazı ağ geçitleri liste vermez; model adı yazıldıysa liste şart değildir.
  const models = await listModels(target).catch((error) => {
    if (input.model) return []
    throw new Error(`Model listesi alınamadı. ${explain(error)}`)
  })
  const wanted = input.model
    ? [input.model]
    : models.map((item) => item.id).filter((id) => VISION.test(id)).sort((a, b) => rank(a) - rank(b)).slice(0, 3)
  if (!wanted.length) throw new Error(`Sunucunun listesindeki ${models.length} model arasında görsel okuyabilen bulunamadı.`)
  const reasons: string[] = []
  for (const model of wanted) {
    try {
      await readsImages(target, model)
      return { model, context: models.find((item) => item.id === model)?.context }
    } catch (error) {
      const reason = explain(error)
      // İstek sınırı dolduysa ya da anahtar geçersizse öteki modelleri denemek yalnızca sunucuyu yorar.
      if (/HTTP (401|403|429)/.test(reason)) throw new Error(reason)
      reasons.push(`${model}: ${reason}`)
    }
  }
  throw new Error(reasons.join(" · "))
}

/** Ajanın gerçekten kullandığı yolu dener: akış, araç çağrısı ve araç sonucundan sonra devam etme. */
export async function probe(input: { baseURL: string; model: string; key?: string; headers: Record<string, string>; output?: number; body?: object; images?: boolean }) {
  const steps: Step[] = []
  const found: { models: string[]; context?: number; reasoning: boolean } = { models: [], reasoning: false }
  const target: Target = { baseURL: input.baseURL, headers: headersFor(input), output: input.output, body: input.body }
  const run = async (name: string, work: () => Promise<string>) => {
    const start = performance.now()
    const done = (ok: boolean, detail: string) => {
      steps.push({ name, ok, detail, ms: Math.round(performance.now() - start) })
      return ok
    }
    try {
      return done(true, await work())
    } catch (error) {
      return done(false, explain(error))
    }
  }
  const ask = async (messages: unknown[]) => {
    const result = await chat(target, input.model, messages, true)
    if (result.reasoning) found.reasoning = true
    return result
  }

  const network = await run("Adres banka ağında", async () => {
    await Egress.verify(input.baseURL, false)
    return new URL(input.baseURL).host
  })
  if (!network) return { ok: false, steps, ...found }

  await run("Model listesi", async () => {
    const models = await listModels(target)
    found.models = models.map((item) => item.id)
    const match = models.find((item) => item.id === input.model)
    found.context = match?.context
    if (input.model && models.length > 0 && !match) return `${input.model} listede yok. Var olanlar: ${found.models.slice(0, 8).join(", ")}`
    return `${models.length} model${found.context ? `, bağlam ${found.context.toLocaleString("tr")}` : ""}`
  })
  if (!input.model) return { ok: false, steps, ...found }

  const question = { role: "user", content: "ornek.txt dosyasını dosya_oku aracıyla oku ve içeriğini aynen yaz." }
  let call: Delta["calls"][number] | undefined
  const called = await run("Araç çağırma (tool calling)", async () => {
    const result = await ask([question])
    call = result.calls.find(Boolean)
    if (!call) throw new Error(`Model aracı çağırmadı, düz metin döndü: "${result.text.slice(0, 120)}". Sunucuda tool-call ayrıştırıcısı kapalı olabilir.`)
    if (call.name !== TOOL.function.name) throw new Error(`Yanlış araç adı: ${call.name}`)
    const argument = JSON.parse(call.arguments || "{}") as { yol?: string }
    if (typeof argument.yol !== "string") throw new Error(`Araç girdisi eksik: ${call.arguments}`)
    return `${call.name}(${argument.yol})`
  })
  const continued =
    called &&
    (await run("Araç sonucuyla devam etme", async () => {
      const id = call!.id || "call_1"
      const result = await ask(
        [
          question,
          {
            role: "assistant",
            content: "",
            tool_calls: [{ id, type: "function", function: { name: call!.name, arguments: call!.arguments } }],
          },
          { role: "tool", tool_call_id: id, content: "mavi-kalem-42" },
        ],
      )
      if (!result.text.includes("mavi-kalem-42")) throw new Error(`Sonuç kullanılmadı: "${result.text.slice(0, 120)}"`)
      return "Sonucu okuyup yanıtladı"
    }))
  const sees =
    !input.images ||
    (await run("Görüntü okuma", async () => {
      await readsImages(target, input.model)
      return "Resimdeki renkleri doğru söyledi"
    }))
  return { ok: Boolean(called && continued && sees), steps, ...found }
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (bytes: Buffer) => {
  let c = 0xffffffff
  for (const byte of bytes) c = CRC[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Sol ve sağ yarısı ayrı renkte 128x128 PNG. */
function halves(left: readonly number[], right: readonly number[]) {
  const size = 128
  const raw = Buffer.alloc(size * (1 + size * 3))
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.set(x < size / 2 ? left : right, y * (1 + size * 3) + 1 + x * 3)
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const length = Buffer.alloc(4)
    const crc = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]).toString("base64")
}
