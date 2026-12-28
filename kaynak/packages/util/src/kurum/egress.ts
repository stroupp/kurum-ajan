export * as Egress from "./egress.js"

import dns from "node:dns/promises"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"
import { Path } from "../global.js"
import { Audit } from "./audit.js"
import { Keys } from "./keys.js"
import { LlmGate } from "./llm-gate.js"
import { Settings } from "./settings.js"

/**
 * Dış ağ kilidi. Süreçten çıkan her HTTP/WebSocket isteği buradan geçer.
 *
 * Bir adrese yalnızca şu iki koşul birlikte sağlanırsa izin verilir:
 *   1. Adres listede olmalı: LLM ekranından eklenen bir sağlayıcı, `opencode.json` içindeki bir sağlayıcı/MCP
 *      sunucusu ya da yönetici dosyası (`<ProgramData>/kurum-ajan/izinli-adresler.json`).
 *   2. Adres özel ağa (RFC1918, loopback, link-local, ULA) çözülmeli. Yönetici dosyasındaki adresler bu koşuldan muaf.
 *
 * Listede olmayan bir ad için DNS sorgusu bile yapılmaz; ad sorgusu da veri taşıyabilir.
 * Bu kilit yalnızca bu süreci kapsar. Ajanın çalıştırdığı kabuk komutları için ağ güvenlik duvarı gerekir.
 */

export class EgressBlockedError extends Error {
  override readonly name = "EgressBlockedError"
  constructor(
    readonly host: string,
    readonly reason: string,
  ) {
    super(`Dış ağ kilidi: ${host} adresine bağlantı engellendi (${reason})`)
  }
}

export interface Blocked {
  readonly time: number
  readonly host: string
  readonly reason: string
}

const blocked: Blocked[] = []
export const recentlyBlocked = (): readonly Blocked[] => blocked.slice(-50)

const recent = new Map<string, number>()

const deny = (host: string, reason: string) => {
  // Aynı adresin yinelenen istekleri 10 dakikada bir kaydedilir; yoksa tek bir sayfa listeyi doldurur.
  const key = `${host} ${reason}`
  if ((recent.get(key) ?? 0) > Date.now() - 600_000) return new EgressBlockedError(host, reason)
  if (recent.size > 2000) recent.clear()
  recent.set(key, Date.now())
  // Yalnızca ana makine adı tutulur; yol ve sorgu parametreleri veri içerebilir.
  blocked.push({ time: Date.now(), host, reason })
  if (blocked.length > 200) blocked.splice(0, blocked.length - 200)
  Audit.write("engellendi", { adres: host, neden: reason })
  return new EgressBlockedError(host, reason)
}

const privateRanges = new net.BlockList()
privateRanges.addSubnet("10.0.0.0", 8)
privateRanges.addSubnet("172.16.0.0", 12)
privateRanges.addSubnet("192.168.0.0", 16)
privateRanges.addSubnet("127.0.0.0", 8)
privateRanges.addSubnet("169.254.0.0", 16)
privateRanges.addAddress("::1", "ipv6")
privateRanges.addSubnet("fc00::", 7, "ipv6")
privateRanges.addSubnet("fe80::", 10, "ipv6")

export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  if (mapped) return isPrivateAddress(mapped[1]!)
  const family = net.isIP(address)
  if (family === 0) return false
  return privateRanges.check(address, family === 6 ? "ipv6" : "ipv4")
}

const normalize = (host: string) => host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "")
const isLoopbackName = (host: string) => host === "localhost" || host.endsWith(".localhost")

export const managed = Settings.managed
export const managedDirectory = Settings.managedDirectory

export const configFile = () => path.join(process.env.OPENCODE_CONFIG_DIR ?? Path.config, "opencode.json")

const hostOf = (value: unknown) => {
  if (typeof value !== "string") return []
  const url = URL.parse(value)
  return url ? [normalize(url.hostname)] : []
}

// Yalnızca kullanıcının genel yapılandırması okunur. Proje klasöründeki bir opencode.json, açılan bir deponun
// kendine adres açmasına yol açacağı için dikkate alınmaz.
function configuredHosts(): readonly string[] {
  try {
    const value = JSON.parse(fs.readFileSync(configFile(), "utf8").replace(/^\uFEFF/, "")) as {
      providers?: Record<string, { settings?: { baseURL?: unknown } }>
      mcp?: { servers?: Record<string, { url?: unknown }> }
    }
    return [
      ...Object.values(value.providers ?? {}).flatMap((item) => hostOf(item?.settings?.baseURL)),
      ...Object.values(value.mcp?.servers ?? {}).flatMap((item) => hostOf(item?.url)),
    ]
  } catch {
    return []
  }
}

/** İsteğin gittiği LLM'in kısa adı. Yalnızca kaynak ve taban yol birebir uyuşursa döner. */
function providersFor(url: URL): string[] {
  let providers: Record<string, { settings?: { baseURL?: unknown }; body?: unknown }> = {}
  try {
    providers = JSON.parse(fs.readFileSync(configFile(), "utf8").replace(/^\uFEFF/, "")).providers ?? {}
  } catch {
    return []
  }
  return Object.entries(providers).flatMap(([id, item]) => {
    const base = typeof item?.settings?.baseURL === "string" ? URL.parse(item.settings.baseURL) : null
    return base && base.origin === url.origin && url.pathname.startsWith(base.pathname.replace(/\/?$/, "/")) ? [id] : []
  })
}

async function credentialFor(ids: readonly string[]): Promise<readonly [string, string] | undefined> {
  for (const id of ids) {
    const key = await Keys.get(id)
    if (key) return ["authorization", `Bearer ${key}`]
  }
}

const methodOf = (input: Request | string | URL, init?: RequestInit) => (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()

/** LLM isteği sunucunun kullanım kurallarına uyan kapıdan geçer. */
const toLlm = async (url: URL, method: string, signal: AbortSignal | null | undefined, run: () => Promise<Response>) =>
  method === "POST" ? LlmGate.send(url.origin, signal ?? undefined, run) : (LlmGate.check(url.origin) ?? run())

/** Adresin özel ağda olduğunu doğrular; `listed` false iken liste koşulunu atlar (ekleme ekranı için). */
export async function verify(input: string | URL, listed = true): Promise<void> {
  const url = typeof input === "string" ? URL.parse(input) : input
  if (!url) throw deny("(geçersiz)", "adres okunamadı")
  if (url.protocol === "data:" || url.protocol === "blob:") return
  if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol)) throw deny(url.protocol, "desteklenmeyen protokol")
  const host = normalize(url.hostname)
  if (isLoopbackName(host) || (net.isIP(host) !== 0 && isPrivateAddress(host) && /^(127\.|::1$)/.test(host))) return
  if (managed().hosts.includes(host)) return
  if (listed && !configuredHosts().includes(host)) throw deny(host, "izinli adresler listesinde yok")
  if (net.isIP(host) !== 0) {
    if (isPrivateAddress(host)) return
    throw deny(host, "genel internet adresi")
  }
  const addresses = await dns.lookup(host, { all: true }).catch(() => [])
  if (addresses.length === 0) throw deny(host, "ad çözülemedi")
  if (!addresses.every((item) => isPrivateAddress(item.address))) throw deny(host, "genel internet adresine çözülüyor")
}

const resolved = new Map<string, { readonly until: number; readonly address?: string; readonly reason?: string }>()

/**
 * Tarayıcı ve komutlar için: ana makine özel ağdaysa (ya da yönetici listesindeyse) bağlanılacak IP'yi döndürür.
 * LLM isteklerinden farklı olarak adresin önceden eklenmiş olması gerekmez; iç uygulamaları test etmek içindir.
 */
export async function resolveAllowed(input: string): Promise<string> {
  const host = normalize(input)
  if (isLoopbackName(host)) return "127.0.0.1"
  const trusted = managed().hosts.includes(host)
  if (net.isIP(host) !== 0) {
    if (trusted || isPrivateAddress(host)) return host
    throw deny(host, "genel internet adresi")
  }
  const hit = resolved.get(host)
  if (hit && hit.until > Date.now()) {
    if (hit.address) return hit.address
    throw new EgressBlockedError(host, hit.reason!)
  }
  const addresses = await dns.lookup(host, { all: true }).catch(() => [])
  const reason =
    addresses.length === 0 ? "ad çözülemedi" : trusted || addresses.every((item) => isPrivateAddress(item.address)) ? undefined : "genel internet adresine çözülüyor"
  const address = reason ? undefined : (addresses.find((item) => item.family === 4) ?? addresses[0])!.address
  if (resolved.size > 2000) resolved.clear()
  resolved.set(host, { until: Date.now() + 60_000, address, reason })
  if (reason) throw deny(host, reason)
  return address!
}

const native = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket }

const REDIRECTS = new Set([301, 302, 303, 307, 308])

export const guardedFetch = async (input: Request | string | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : input)
  await verify(url)
  const mode = init?.redirect ?? (input instanceof Request ? input.redirect : "follow")
  const providers = providersFor(url)
  const credential = await credentialFor(providers)
  const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  if (credential) sent.set(...credential)
  const run = () => native.fetch(input as Request, { ...init, headers: sent, redirect: "manual" })
  const response = providers.length ? await toLlm(url, methodOf(input, init), init?.signal ?? (input instanceof Request ? input.signal : undefined), run) : await run()
  if (mode === "manual" || !REDIRECTS.has(response.status)) return response
  // Yönlendirme başka bir ana makineye veri taşıyabilir. Aynı kaynağa dönen GET dışında hiçbiri izlenmez.
  const method = methodOf(input, init)
  const location = response.headers.get("location")
  const next = location ? URL.parse(location, url.href) : null
  await response.body?.cancel()
  if (mode === "error" || !next || next.origin !== url.origin || (method !== "GET" && method !== "HEAD"))
    throw deny(next ? normalize(next.hostname) : normalize(url.hostname), "yönlendirme izlenmedi")
  const hops = Number(new Headers(init?.headers).get("x-kurum-hop") ?? 0)
  if (hops >= 5) throw deny(normalize(url.hostname), "çok fazla yönlendirme")
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  headers.set("x-kurum-hop", String(hops + 1))
  return guardedFetch(next, { ...init, method, headers })
}

/** LLM ekranındaki bağlantı testi: adres henüz listede değildir ama özel ağ koşulu yine aranır. */
export const probeFetch = async (url: string, init: RequestInit) => {
  await verify(url, false)
  return toLlm(new URL(url), methodOf(url, init), init.signal, () => native.fetch(url, { ...init, redirect: "error" }))
}

/** İç ağdaki bir uygulamanın sayfasını ya da dosyasını okur (test ortamına çıkan sürümü anlamak için). Yalnızca GET; yönlendirmenin her adımı denetlenir. */
export const siteFetch = async (input: string, signal?: AbortSignal): Promise<Response> => {
  let url = new URL(input)
  for (let hop = 0; ; hop++) {
    await verify(url, false)
    const response = await native.fetch(url, { redirect: "manual", signal })
    const location = REDIRECTS.has(response.status) ? response.headers.get("location") : null
    const next = location ? URL.parse(location, url.href) : null
    if (!next || hop >= 5) return response
    await response.body?.cancel()
    url = next
  }
}

let installed = false

/** Süreç başlarken bir kez çağrılır; `fetch` ve `WebSocket` kullanan bütün kodu kilide bağlar. */
export function install() {
  if (installed) return
  installed = true
  globalThis.fetch = Object.assign(guardedFetch, { preconnect: () => {} }) as typeof globalThis.fetch
  const Native = native.WebSocket
  // Oluşturucu eşzamanlı olduğundan DNS denetimi yapılamaz: WebSocket yalnızca loopback'e ya da IP/yönetici
  // listesindeki adreslere açılır.
  globalThis.WebSocket = new Proxy(Native, {
    construct(target, args) {
      const url = new URL(String(args[0]))
      const host = normalize(url.hostname)
      const allowed =
        isLoopbackName(host) ||
        /^(127\.|::1$)/.test(host) ||
        managed().hosts.includes(host) ||
        (isPrivateAddress(host) && configuredHosts().includes(host))
      if (!allowed) throw deny(host, "WebSocket izinli değil")
      return Reflect.construct(target, args)
    },
  })
  // İç adresler kurumsal vekil sunucuya gitmemeli.
  const bypass = new Set([process.env.NO_PROXY ?? "", ...configuredHosts(), ...managed().hosts].filter(Boolean))
  process.env.NO_PROXY = process.env.no_proxy = [...bypass].join(",")
  // OpenTelemetry dışa aktarımı kapalı.
  for (const key of Object.keys(process.env)) if (key.startsWith("OTEL_")) delete process.env[key]
}
