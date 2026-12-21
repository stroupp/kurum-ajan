import { Egress } from "@opencode/util/kurum/egress"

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

/** Ajanın gerçekten kullandığı yolu dener: akış, araç çağrısı ve araç sonucundan sonra devam etme. */
export async function probe(input: { baseURL: string; model: string; key?: string; headers: Record<string, string>; output?: number; body?: object }) {
  const steps: Step[] = []
  const found: { models: string[]; context?: number; reasoning: boolean } = { models: [], reasoning: false }
  const headers = {
    "content-type": "application/json",
    ...input.headers,
    ...(input.key ? { authorization: `Bearer ${input.key}` } : {}),
  }
  const run = async (name: string, work: () => Promise<string>) => {
    const start = performance.now()
    const done = (ok: boolean, detail: string) => {
      steps.push({ name, ok, detail, ms: Math.round(performance.now() - start) })
      return ok
    }
    try {
      return done(true, await work())
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return done(false, /timed? ?out|abort/i.test(message) ? "Süre doldu, sunucu yanıtı bitirmedi. Düşünme düzeyini düşürüp yeniden deneyin." : message)
    }
  }
  const fail = async (response: Response) => {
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
  const chat = async (messages: unknown[], tools: boolean) => {
    const response = await Egress.probeFetch(`${input.baseURL}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: input.model,
        messages,
        stream: true,
        // Düşünme de bu sınırdan yer; dar sınır, çalışan bir modeli araç çağıramıyor gibi gösterir.
        max_tokens: Math.min(input.output || 16_384, 16_384),
        ...input.body,
        ...(tools ? { tools: [TOOL], tool_choice: "auto" } : {}),
      }),
      signal: AbortSignal.timeout(180_000),
    })
    if (!response.ok) await fail(response)
    const result = await stream(response)
    if (result.reasoning) found.reasoning = true
    if (result.finish === "length" && result.calls.length === 0)
      throw new Error("Model yanıta geçemeden çıktı sınırına takıldı. “En fazla çıktı” değerini yükseltin veya düşünme düzeyini düşürün.")
    return result
  }

  const network = await run("Adres banka ağında", async () => {
    await Egress.verify(input.baseURL, false)
    return new URL(input.baseURL).host
  })
  if (!network) return { ok: false, steps, ...found }

  await run("Model listesi", async () => {
    const response = await Egress.probeFetch(`${input.baseURL}/models`, { headers, signal: AbortSignal.timeout(15_000) })
    if (!response.ok) await fail(response)
    const value = (await response.json()) as { data?: { id: string; max_model_len?: number; context_length?: number }[] }
    const models = value.data ?? []
    found.models = models.map((item) => item.id)
    const match = models.find((item) => item.id === input.model)
    found.context = match?.max_model_len ?? match?.context_length
    if (input.model && models.length > 0 && !match) return `${input.model} listede yok. Var olanlar: ${found.models.slice(0, 8).join(", ")}`
    return `${models.length} model${found.context ? `, bağlam ${found.context.toLocaleString("tr")}` : ""}`
  })
  if (!input.model) return { ok: false, steps, ...found }

  const question = { role: "user", content: "ornek.txt dosyasını dosya_oku aracıyla oku ve içeriğini aynen yaz." }
  let call: Delta["calls"][number] | undefined
  const called = await run("Araç çağırma (tool calling)", async () => {
    const result = await chat([question], true)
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
      const result = await chat(
        [
          question,
          {
            role: "assistant",
            content: "",
            tool_calls: [{ id, type: "function", function: { name: call!.name, arguments: call!.arguments } }],
          },
          { role: "tool", tool_call_id: id, content: "mavi-kalem-42" },
        ],
        true,
      )
      if (!result.text.includes("mavi-kalem-42")) throw new Error(`Sonuç kullanılmadı: "${result.text.slice(0, 120)}"`)
      return "Sonucu okuyup yanıtladı"
    }))
  return { ok: Boolean(called && continued), steps, ...found }
}
