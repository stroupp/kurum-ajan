export * as LlmGate from "./llm-gate.js"

import fs from "node:fs"
import path from "node:path"
import { Audit } from "./audit.js"
import { Settings } from "./settings.js"

/**
 * LLM sunucusunun kullanım kuralları. Sohbet, alt ajan, özet, başlık ve bağlantı testi, hepsi bu kapıdan geçer:
 *   - Aynı anda en fazla `esZamanli` istek açık olur; fazlası sırada bekler.
 *   - Sunucu 429 dönerse 1, 3, sonra 10'ar dakika hiçbir istek gönderilmez. Süre dolunca önce tek istek denenir.
 *
 * Bekleme sırasında sunucuya gidilmeden 429 yanıtı üretilir; `retry-after-ms` OpenCode'un kendi yeniden deneme
 * zamanlamasını bekleme süresine uydurur. Bekleme diske yazılır: programı kapatıp açmak kuralı atlatmaz.
 */

const WAITS = (process.env.KURUM_TEST_BEKLEME?.split(",").map(Number) ?? [60_000, 180_000, 600_000]) as readonly number[]
/** Sunucunun `Retry-After` değeri bundan uzunsa kısaltılır. */
const WAIT_MAX = 60 * 60_000
/** OpenCode yanıt başlığını 5 dakika bekler; sırada bekleyen istek ondan önce yanıtlanmalı. */
const PATIENCE = 240_000

interface Gate {
  active: number
  /** Her yeni beklemede artar. Beklemeden önce yola çıkmış isteklerin sonucu yeni durumu etkilemez. */
  epoch: number
  /** Bekleme bittikten sonraki ilk deneme; sonucu belli olana kadar ötekiler bekler. */
  trial?: Promise<void>
  waiters: (() => void)[]
}
interface Pause {
  readonly level: number
  readonly until: number
}

const gates = new Map<string, Gate>()
const gateOf = (origin: string) => {
  const found = gates.get(origin)
  if (found) return found
  const created: Gate = { active: 0, epoch: 0, waiters: [] }
  gates.set(origin, created)
  return created
}

const file = () => path.join(Settings.root(), "llm-bekleme.json")
const read = (): Record<string, Pause> => {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(file(), "utf8"))
    return typeof value === "object" && value !== null ? (value as Record<string, Pause>) : {}
  } catch {
    return {}
  }
}
const pauseOf = (origin: string): Pause => {
  const saved = read()[origin]
  if (!saved || !Number.isFinite(saved.until) || !Number.isFinite(saved.level)) return { level: 0, until: 0 }
  // Bilgisayar saati geri alınmışsa bekleme sonsuza uzamasın.
  return saved.until > Date.now() + WAIT_MAX ? { ...saved, until: 0 } : saved
}
const write = (origin: string, pause: Pause | undefined) => {
  const { [origin]: _, ...rest } = read()
  try {
    Settings.writeAtomic(file(), JSON.stringify(pause ? { ...rest, [origin]: pause } : rest))
  } catch (error) {
    console.error("LLM beklemesi yazılamadı:", error)
  }
}

const clock = (time: number) => new Date(time).toLocaleTimeString("tr", { hour: "2-digit", minute: "2-digit" })

const limited = (until: number, message: string) =>
  new Response(JSON.stringify({ error: { message, type: "rate_limit_error", code: "rate_limit_exceeded" } }), {
    status: 429,
    headers: {
      "content-type": "application/json",
      "retry-after": String(Math.max(1, Math.ceil((until - Date.now()) / 1000))),
      "retry-after-ms": String(Math.max(0, until - Date.now()) + 250),
      "x-should-retry": "true",
    },
  })
const paused = (until: number) => limited(until, `İstek sınırı doldu (429). Sunucu kuralı gereği saat ${clock(until)} olana kadar istek gönderilmeyecek.`)
const busy = () => limited(Date.now() + 15_000, "Eş zamanlı istek sınırı dolu; sıra bekleniyor.")

const retryAfter = (headers: Headers) => {
  const value = headers.get("retry-after")?.trim()
  if (!value) return 0
  const time = Number.isFinite(Number(value)) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(time) ? Math.min(Math.max(0, time), WAIT_MAX) : 0
}

/** `until` gelene, `signal` iptal edilene ya da `event` bitene kadar bekler. */
const wait = (event: Promise<void>, until: number, signal: AbortSignal | undefined) =>
  new Promise<void>((resolve, reject) => {
    const finish = (done: () => void) => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
      done()
    }
    const abort = () => finish(() => reject(signal!.reason))
    const timer = setTimeout(() => finish(resolve), Math.max(0, until - Date.now()))
    signal?.addEventListener("abort", abort, { once: true })
    void event.then(() => finish(resolve))
  })

/** Yer, yanıtın gövdesi bitince boşalır: akış sürerken istek sunucuda hâlâ açıktır. */
function hold(response: Response, release: () => void, signal: AbortSignal | undefined) {
  if (!response.body) {
    release()
    return response
  }
  signal?.addEventListener("abort", release, { once: true })
  const reader = response.body.getReader()
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reader.read()
        if (!next.done) return controller.enqueue(next.value)
        release()
        controller.close()
      } catch (error) {
        release()
        controller.error(error)
      }
    },
    cancel(reason) {
      release()
      return reader.cancel(reason)
    },
  })
  const headers = new Headers(response.headers)
  headers.delete("content-encoding")
  headers.delete("content-length")
  return new Response(body, { status: response.status, statusText: response.statusText, headers })
}

export async function send(origin: string, signal: AbortSignal | undefined, run: () => Promise<Response>): Promise<Response> {
  const gate = gateOf(origin)
  const deadline = Date.now() + PATIENCE
  while (true) {
    signal?.throwIfAborted()
    const pause = pauseOf(origin)
    if (pause.until > Date.now()) return paused(pause.until)
    const event =
      pause.level > 0 && gate.trial
        ? gate.trial
        : gate.active >= Settings.get().esZamanli
          ? new Promise<void>((resolve) => gate.waiters.push(resolve))
          : undefined
    if (!event) break
    if (Date.now() >= deadline) return busy()
    await wait(event, deadline, signal)
  }

  const epoch = gate.epoch
  gate.active++
  let settle = () => {}
  if (pauseOf(origin).level > 0) {
    const trial = new Promise<void>((resolve) => (settle = resolve))
    gate.trial = trial
    void trial.then(() => gate.trial === trial && (gate.trial = undefined))
  }
  let open = true
  const release = () => {
    if (!open) return
    open = false
    gate.active--
    gate.waiters.splice(0).forEach((wake) => wake())
  }

  try {
    const response = await run()
    if (response.status === 429) {
      const text = await response.text().catch(() => "")
      release()
      if (gate.epoch === epoch) {
        gate.epoch++
        const level = pauseOf(origin).level + 1
        const time = Math.max(WAITS[Math.min(level, WAITS.length) - 1]!, retryAfter(response.headers))
        write(origin, { level, until: Date.now() + time })
        Audit.write("bekleme", { adres: new URL(origin).hostname, saniye: Math.round(time / 1000), hata: Audit.mask(text.slice(0, 300)) })
      }
      return paused(pauseOf(origin).until)
    }
    if (response.ok && gate.epoch === epoch && pauseOf(origin).level > 0) write(origin, undefined)
    return hold(response, release, signal)
  } catch (error) {
    release()
    throw error
  } finally {
    settle()
  }
}

/** Yer kaplamayan istekler (model listesi) için: yalnızca beklemeye uyar. */
export const check = (origin: string) => {
  const { until } = pauseOf(origin)
  return until > Date.now() ? paused(until) : undefined
}
