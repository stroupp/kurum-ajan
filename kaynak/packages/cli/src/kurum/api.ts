export * as Kurum from "./api"

import { EdgeBridge } from "@opencode/core/kurum/edge-bridge"
import { Eye } from "@opencode/core/kurum/eye"
import { ImageTool } from "@opencode/core/kurum/image-tool"
import { Kit } from "@opencode/core/kurum/kit"
import { ProjectConfig } from "@opencode/core/kurum/project-config"
import { Veri } from "@opencode/core/kurum/veri"
import { Java } from "@opencode/core/kurum/java"
import { Audit } from "@opencode/util/kurum/audit"
import { Browsers } from "@opencode/util/kurum/browsers"
import { Egress } from "@opencode/util/kurum/egress"
import { Gizli } from "@opencode/util/kurum/gizli"
import { Memory } from "@opencode/util/kurum/memory"
import { Settings } from "@opencode/util/kurum/settings"
import { Keys } from "@opencode/util/kurum/keys"
import { Effect, Option } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { ServerAuth } from "@opencode/server/auth"
import { Redacted } from "effect"
import { MODES, gozSablonu, modeAllowed, modeOf, permissions, template, type Mode } from "./defaults"
import { Dallar } from "./dallar"
import { extensionFolder } from "./extension"
import { Haber } from "./haber"
import { KullanimRaporu } from "./kullanim"
import { ProjectFiles } from "./files"
import { Otomasyon } from "./otomasyon"
import { findEye, probe } from "./probe"
import { Setup } from "./setup"
import { Baslat } from "./start"

type Json = Record<string, unknown>

export interface Llm {
  readonly id: string
  readonly name: string
  readonly baseURL: string
  readonly model: string
  readonly modelName?: string
  readonly context: number
  readonly output: number
  readonly tools: boolean
  readonly images: boolean
  /** "": sunucunun varsayılanı. "off": düşünmesi kapatılabilen modellerde kapalı. */
  readonly thinking?: "" | "off" | "low" | "high" | "max"
  readonly temperature?: number | null
  readonly headers?: Record<string, string>
  /** undefined: değişmesin, "": silinsin. */
  readonly key?: string
}

class Refused extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

function readConfig(): Json {
  const file = Egress.configFile()
  if (!fs.existsSync(file)) return {}
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")
  try {
    return JSON.parse(text) as Json
  } catch {
    // Elle bozulmuş bir dosyanın üstüne yazmak ayarları siler.
    throw new Refused(`${file} geçerli JSON değil. Dosyayı düzeltin; üstüne yazılmadı.`, 409)
  }
}

const writeConfig = (value: Json) => Settings.writeAtomic(Egress.configFile(), JSON.stringify(value, null, 2) + "\n")

/** Arayüzden düzenlenebilen metinler. Yol istemciden alınmaz; yalnızca bu adlar geçerlidir. */
function textFile(name: string, folder: string) {
  const project = () => {
    if (!folder || !path.isAbsolute(folder) || !fs.existsSync(folder)) throw new Refused("Önce bir proje klasörü seçin.")
    return folder
  }
  switch (name) {
    case "genel-kurallar":
      return path.join(Settings.directory(), "AGENTS.md")
    case "proje-kurallari":
      return path.join(project(), "AGENTS.md")
    case "genel-hafiza":
      return Memory.file()
    case "proje-hafiza":
      return Memory.file(project())
  }
  throw new Refused("Bilinmeyen dosya.", 404)
}

const readText = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "")

function mcpList(config: Json) {
  return Object.entries(record(record(config.mcp).servers)).map(([name, value]) => {
    const server = record(value)
    return {
      name,
      type: String(server.type ?? "local"),
      command: Array.isArray(server.command) ? server.command.map(String) : [],
      url: String(server.url ?? ""),
      disabled: server.disabled === true,
    }
  })
}

const existingFolder = (folder: string) => {
  if (!folder || !path.isAbsolute(folder) || !fs.existsSync(folder)) throw new Refused("Önce bir proje klasörü seçin.")
  return folder
}

const defaultModel = () => {
  const models = list(readConfig())
  return models.find((item) => item.default) ?? models[0]
}

/** Sunucu dinlemeye başlayınca: test otomasyonu kendi API'sine bu adresten ulaşır. */
export const listening = (url: string, password: string) =>
  Otomasyon.bagla(url.replace(/\/\/(0\.0\.0\.0|\[::\])/, "//127.0.0.1").replace(/\/$/, ""), password, defaultModel)

/** Test kitinin model isteği: seçili modele, uygulamanın istek sırasından ve anahtarıyla gider. */
async function kitLlm(body: Json) {
  const model = defaultModel()
  if (!model) throw new Refused("LLM eklenmemiş.", 503)
  const response = await fetch(`${model.baseURL.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(model.headers as Record<string, string>) },
    body: JSON.stringify({ model: model.model, messages: body.messages, temperature: 0, max_tokens: Math.max(4096, Number(body.max_tokens) || 0), ...thinkingBody("low") }),
    signal: AbortSignal.timeout(120_000),
  })
  if (!response.ok) throw new Refused(`LLM sunucusu ${response.status} döndürdü.`, response.status)
  return response.json()
}

/** Düzenleyicinin dil sunucusundan isteyebileceği işlemler; hepsi okur ya da değişikliği yanıt olarak döndürür. */
const JAVA_METHODS = new Set([
  "textDocument/completion", "completionItem/resolve", "textDocument/hover", "textDocument/signatureHelp", "textDocument/definition", "textDocument/typeDefinition",
  "textDocument/implementation", "textDocument/references", "textDocument/documentSymbol", "textDocument/formatting", "textDocument/rangeFormatting",
  "textDocument/codeAction", "codeAction/resolve", "textDocument/prepareRename", "textDocument/rename", "java/classFileContents",
])

async function java(body: Json) {
  const folder = String(body.klasor ?? "")
  if (!folder || !path.isAbsolute(folder) || !fs.existsSync(folder)) throw new Refused("Önce bir proje klasörü seçin.")
  if (!Java.enabled()) throw new Refused("Java kod zekâsı kapalı ya da java-destegi klasörü yok.")
  const server = Java.get(folder)
  switch (body.islem) {
    case "baslat":
      // Yeni pencere: öncekinden kalan açık belgeler bırakılır, sunucu çalışıyorsa hemen kullanılır.
      server.reset()
      void server.start().catch((error) => Baslat.logError(`Java: ${error instanceof Error ? error.message : String(error)}`))
      return { kok: Java.toUri(server.root) }
    case "istek":
      if (!JAVA_METHODS.has(String(body.method))) throw new Refused("Desteklenmeyen istek.")
      return { sonuc: await server.request(String(body.method), body.params, 45_000) }
    case "belge":
      server.sync(String(body.uri), String(body.metin ?? ""))
      return {}
    case "kapat":
      server.close(String(body.uri))
      return {}
    case "kaydedildi":
      server.saved(String(body.uri))
      return {}
    case "yukle":
      server.reload()
      return {}
  }
  throw new Refused("Bilinmeyen işlem.")
}

async function saveMcp(body: Json) {
  const name = String(body.name ?? "").trim()
  if (!/^[a-z0-9][a-z0-9_-]{0,30}$/.test(name)) throw new Refused("Ad yalnızca küçük harf, rakam, tire ve alt çizgi içerebilir.")
  const config = readConfig()
  const mcp = record(config.mcp)
  const servers = record(mcp.servers)
  // GLM araçları doğrudan görsün diye codemode her zaman kapalıdır.
  const shared = { codemode: false, ...(body.disabled === true ? { disabled: true } : {}) }
  if (body.type === "remote") {
    const url = cleanBaseURL(body.url)
    await Egress.verify(url, false)
    servers[name] = { ...record(servers[name]), type: "remote", url, ...shared }
  } else {
    const command = Array.isArray(body.command) ? body.command.map(String).filter(Boolean) : []
    if (command.length === 0) throw new Refused("Çalıştırılacak komutu yazın.")
    servers[name] = { ...record(servers[name]), type: "local", command, ...shared }
  }
  if (body.disabled !== true) delete record(servers[name]).disabled
  writeConfig({ ...config, mcp: { ...mcp, servers } })
}

const record = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {}

function list(config: Json) {
  return Object.entries(record(config.providers)).flatMap(([id, value]) => {
    const provider = record(value)
    return Object.entries(record(provider.models)).map(([modelID, raw]) => {
      const model = record(raw)
      const limit = record(model.limit)
      const capabilities = record(model.capabilities)
      return {
        id,
        name: String(provider.name ?? id),
        baseURL: String(record(provider.settings).baseURL ?? ""),
        model: modelID,
        modelName: String(model.name ?? modelID),
        context: Number(limit.context ?? template.context),
        output: Number(limit.output ?? template.output),
        tools: capabilities.tools !== false,
        images: Array.isArray(capabilities.input) && capabilities.input.includes("image"),
        thinking: thinkingOf(record(model.body)),
        temperature: (record(model.body).temperature as number | undefined) ?? null,
        headers: record(provider.headers),
        hasKey: Keys.has(id),
        default: config.model === `${id}/${modelID}`,
      }
    })
  })
}

/** vLLM ve SGLang bu alanı sohbet şablonuna aktarır; şablonun tanımadığı değer yok sayılır. */
export const thinkingBody = (thinking: unknown) =>
  thinking === "off"
    ? { chat_template_kwargs: { enable_thinking: false } }
    : thinking === "low" || thinking === "high" || thinking === "max"
      ? { chat_template_kwargs: { reasoning_effort: thinking } }
      : {}

const thinkingOf = (body: Json) => {
  const kwargs = record(body.chat_template_kwargs)
  return kwargs.enable_thinking === false ? "off" : String(kwargs.reasoning_effort ?? "")
}

const integer = (value: unknown, label: string, min: number) => {
  const number = Number(value)
  if (!Number.isInteger(number) || number < min) throw new Refused(`${label} en az ${min} olan bir tam sayı olmalı.`)
  return number
}

export function cleanBaseURL(value: unknown) {
  const url = typeof value === "string" ? URL.parse(value.trim()) : null
  if (!url || !["http:", "https:"].includes(url.protocol)) throw new Refused("Adres http:// veya https:// ile başlamalı.")
  if (url.username || url.password) throw new Refused("Adrese kullanıcı adı veya parola yazmayın; anahtar alanını kullanın.")
  url.hash = ""
  url.search = ""
  // Kullanıcı tam uç noktayı yapıştırabilir.
  url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/chat\/completions$/, "")
  return url.toString().replace(/\/$/, "")
}

/** Aynı adresteki başka bir modelin anahtarı; kullanıcı ikinci modeli eklerken anahtarı yeniden yazmasın diye. */
async function sharedKey(id: string, baseURL: string) {
  for (const item of list(readConfig()))
    if (item.id !== id && URL.parse(item.baseURL)?.origin === URL.parse(baseURL)?.origin && Keys.has(item.id)) return Keys.get(item.id)
}

async function save(input: Llm) {
  if (Egress.managed().locked) throw new Refused("LLM ayarları yönetici tarafından kilitlendi.", 403)
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(input.id ?? "")) throw new Refused("Kısa ad yalnızca küçük harf, rakam ve tire içerebilir.")
  const baseURL = cleanBaseURL(input.baseURL)
  await Egress.verify(baseURL, false)
  const model = String(input.model ?? "").trim()
  if (!model) throw new Refused("Model adı boş olamaz.")
  const context = integer(input.context, "Bağlam uzunluğu", 8192)
  const output = integer(input.output, "En fazla çıktı", 256)
  if (output >= context) throw new Refused("En fazla çıktı, bağlam uzunluğundan küçük olmalı.")
  const temperature = input.temperature
  if (temperature !== undefined && temperature !== null && !(temperature >= 0 && temperature <= 2))
    throw new Refused("Sıcaklık 0 ile 2 arasında olmalı.")
  const oldURL = record(record(record(readConfig().providers)[input.id]).settings).baseURL
  // Anahtar kayıtlı adrese aittir; adres değişince eski anahtar yeni sunucuya gönderilmez.
  if (oldURL !== undefined && URL.parse(String(oldURL))?.origin !== new URL(baseURL).origin && input.key === undefined)
    await Keys.set(input.id, undefined)
  if (input.key !== undefined) await Keys.set(input.id, input.key.trim() || undefined)
  else if (!Keys.has(input.id)) {
    const twin = await sharedKey(input.id, baseURL)
    if (twin) await Keys.set(input.id, twin)
  }
  // Görsel model arka planda eklenirken kullanıcı da kaydedebilir; dosyanın son hali okunup beklemeden yazılır.
  const config = readConfig()
  const providers = record(config.providers)
  const previous = record(providers[input.id])
  providers[input.id] = {
    name: String(input.name || input.id),
    package: "@opencode/ai/providers/openai-compatible",
    settings: { baseURL },
    compatibility: { maxTokensField: "max_tokens", supportsPromptCacheKey: false },
    ...(input.headers && Object.keys(input.headers).length > 0 ? { headers: input.headers } : {}),
    models: {
      ...(oldURL === baseURL ? record(previous.models) : {}),
      [model]: {
        name: String(input.modelName || model),
        limit: { context, output },
        capabilities: {
          tools: input.tools !== false,
          input: input.images ? ["text", "image"] : ["text"],
          output: ["text"],
          // Düzey aşağıdaki body ile gider; OpenCode'un kendi aç/kapa seçenekleri GLM-5.3'e uymaz.
          reasoning: { supported: false },
        },
        body: { ...(temperature === undefined || temperature === null ? {} : { temperature }), ...thinkingBody(input.thinking) },
      },
    },
  }
  config.providers = providers
  if (config.model === undefined || list(config).every((item) => !item.default)) config.model = `${input.id}/${model}`
  writeConfig(config)
  // İlk görsel model kendiliğinden göz olur.
  if (input.images && !Settings.get().goz) Settings.update({ goz: `${input.id}/${model}` })
}

async function remove(id: string, model: string) {
  if (Egress.managed().locked) throw new Refused("LLM ayarları yönetici tarafından kilitlendi.", 403)
  const config = readConfig()
  const providers = record(config.providers)
  const provider = record(providers[id])
  const models = record(provider.models)
  delete models[model]
  if (Object.keys(models).length === 0) {
    delete providers[id]
    await Keys.set(id, undefined)
  }
  config.providers = providers
  if (config.model === `${id}/${model}`) {
    const next = list(config)[0]
    if (next) config.model = `${next.id}/${next.model}`
    else delete config.model
  }
  writeConfig(config)
  // Kullanıcının kaldırdığı göz modeli bir sonraki açılışta geri gelmesin.
  if (Settings.get().goz === `${id}/${model}`) Settings.update({ goz: "", gozOto: false })
}

/** Göz modelini arama durumu; Modeller sayfası gösterir. */
let eyeSearch: { readonly durum: "bos" | "araniyor" | "bulundu" | "yok"; readonly ayrinti: string } = { durum: "bos", ayrinti: "" }

/** Verilen sunucuda görüntü okuyabilen modeli bulur, ekler ve göz yapar. Anahtar boşsa aynı adresteki modelinki kullanılır. */
async function connectEye(input: { readonly baseURL: unknown; readonly key?: string; readonly model?: string }) {
  if (Egress.managed().locked) throw new Refused("LLM ayarları yönetici tarafından kilitlendi.", 403)
  if (eyeSearch.durum === "araniyor") throw new Refused("Görsel model zaten aranıyor; birazdan yeniden deneyin.", 409)
  const baseURL = cleanBaseURL(input.baseURL)
  const models = list(readConfig())
  if (!models.length) throw new Refused("Önce ana modeli ekleyin.")
  const headers = models.find((item) => URL.parse(item.baseURL)?.origin === new URL(baseURL).origin)?.headers as Record<string, string> | undefined
  const typed = input.key?.trim()
  eyeSearch = { durum: "araniyor", ayrinti: "" }
  try {
    const found = await findEye({ baseURL, key: typed || (await sharedKey("", baseURL)), headers: headers ?? {}, model: input.model?.trim() || undefined, body: thinkingBody(gozSablonu.thinking) })
    const context = found.context && found.context >= 8192 ? found.context : gozSablonu.context
    const old = list(readConfig()).filter((item) => item.id === gozSablonu.id && item.model !== found.model)
    await save({ ...gozSablonu, baseURL, model: found.model, modelName: found.model.split("/").at(-1), context, output: Math.min(gozSablonu.output, Math.floor(context / 2)), headers, ...(typed ? { key: typed } : {}) })
    Settings.update({ goz: `${gozSablonu.id}/${found.model}`, gozOto: true })
    for (const item of old) if (list(readConfig()).some((other) => other.id === item.id && other.model === item.model)) await remove(item.id, item.model)
    eyeSearch = { durum: "bulundu", ayrinti: found.model }
    return found.model
  } catch (error) {
    eyeSearch = { durum: "yok", ayrinti: error instanceof Error ? error.message : String(error) }
    throw error
  }
}

/** Göz modeli yoksa eklenmiş LLM sunucularında kendiliğinden arar; kullanıcının ayrıca model eklemesi gerekmez. */
function autoEye() {
  const settings = Settings.get()
  const managed = Egress.managed()
  if (!settings.gozOto || managed.locked || managed.kapali.includes("gorsel") || Eye.available() || eyeSearch.durum === "araniyor") return
  const models = (() => {
    try {
      return list(readConfig())
    } catch {
      return []
    }
  })()
  const own = models.find((item) => item.images)
  if (own) return Settings.update({ goz: `${own.id}/${own.model}` })
  const servers = [...new Set(models.sort((a, b) => Number(b.default) - Number(a.default)).map((item) => item.baseURL))]
  void (async () => {
    for (const baseURL of servers) if (await connectEye({ baseURL }).then(() => true, () => false)) return
  })()
}
let eyeChecked = false

function folders(input: string | null) {
  if (!input) {
    const drives =
      process.platform === "win32"
        ? "CDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((letter) => `${letter}:\\`).filter((drive) => fs.existsSync(drive))
        : ["/"]
    return { path: "", parent: null, folders: [os.homedir(), ...drives].map((item) => ({ name: item, path: item })) }
  }
  const current = path.resolve(input)
  const entries = fs.readdirSync(current, { withFileTypes: true })
  return {
    path: current,
    parent: path.dirname(current) === current ? "" : path.dirname(current),
    folders: entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !entry.name.startsWith("$"))
      .map((entry) => ({ name: entry.name, path: path.join(current, entry.name) }))
      .sort((a, b) => a.name.localeCompare(b.name, "tr")),
  }
}

// Pencereyi açan tek kullanımlık kod; parola komut satırına ya da adres çubuğuna yazılmaz.
const codes = new Map<string, number>()
function issueCode() {
  const code = randomBytes(24).toString("base64url")
  codes.set(code, Date.now() + 2 * 60_000)
  return code
}

const authorized = (request: HttpServerRequest.HttpServerRequest, password: string) => {
  const match = /^Basic\s+(.+)$/i.exec(request.headers.authorization ?? "")
  if (!match) return false
  const [username = "", ...rest] = Buffer.from(match[1]!, "base64").toString("utf8").split(":")
  return ServerAuth.authorized(
    { username, password: Redacted.make(rest.join(":")) },
    { username: "opencode", password: Option.some(password) },
  )
}

export function handler(options: { readonly password: string }) {
  // Servis ve `run` kipinde de ayarlar hazır olmalı; açılış penceresi bunu zaten yaptı.
  Setup.defaults()
  if (Settings.get().edge === "uzanti" && Settings.get().tarayici) void EdgeBridge.start().catch((error) => Baslat.logError(String(error)))
  return (request: HttpServerRequest.HttpServerRequest, url: URL) =>
    Effect.gen(function* () {
      const body = ["POST", "PUT", "DELETE"].includes(request.method)
        ? record(yield* request.json.pipe(Effect.orElseSucceed(() => ({}))))
        : {}
      return yield* Effect.promise(async () => {
        const reply = (value: unknown, status = 200) =>
          HttpServerResponse.jsonUnsafe(value, { status, headers: { "cache-control": "no-store" } })
        try {
          const route = `${request.method} ${url.pathname.slice("/api/kurum/".length)}`
          if (route === "POST giris") {
            const expires = codes.get(String(body.kod))
            codes.delete(String(body.kod))
            if (expires === undefined || expires < Date.now()) return reply({ error: "Bağlantının süresi doldu." }, 401)
            return reply({ token: Buffer.from(`opencode:${options.password}`).toString("base64") })
          }
          if (route === "POST pencere") {
            if (!Baslat.current() || body.anahtar !== Baslat.current()!.anahtar) return reply({ error: "Geçersiz." }, 401)
            reopen()
            return reply({ ok: true })
          }
          if (route === "POST kit-llm/chat/completions") {
            if (request.headers.authorization !== `Bearer ${Kit.gecit.anahtar}`) return reply({ error: "Oturum gerekli." }, 401)
            return reply(await kitLlm(body))
          }
          if (!authorized(request, options.password)) return reply({ error: "Oturum gerekli." }, 401)
          const q = (name: string) => url.searchParams.get(name) ?? ""
          switch (route) {
            case "GET durum": {
              if (!eyeChecked) {
                eyeChecked = true
                autoEye()
              }
              // Bozuk yapılandırma arayüzü kapatmamalı; nedeni Sistem durumu sayfasında yazar.
              const config = (() => {
                try {
                  return readConfig()
                } catch {
                  return {}
                }
              })()
              const managed = Egress.managed()
              // Bulunan model bir kez bildirilir; arayüz o anda ajanın araçlarını yeniler.
              const gozArama = eyeSearch
              if (gozArama.durum === "bulundu") eyeSearch = { durum: "bos", ayrinti: "" }
              return reply({
                llm: list(config),
                template,
                goz: Eye.available(),
                gozArama,
                mode: modeOf(config.permissions),
                locked: managed.locked,
                managedHosts: managed.hosts,
                blocked: Egress.recentlyBlocked(),
                configFile: Egress.configFile(),
                home: os.homedir(),
                ad: managed.ad ?? "Kurum Ajan",
                ayar: Settings.get(),
                java: Java.supportFolder() !== undefined,
                eklenti: process.env.KURUM_KASA === "vscode",
                terminal: process.env.KURUM_PAKET !== "npm",
                kapali: managed.kapali,
                zorunlu: managed.zorunlu,
                adimlar: Setup.last(),
              })
            }
            case "GET haber":
              return reply(Haber.sonrakiler(q("son") ? Number(q("son")) : undefined))
            case "POST kod":
              // VS Code eklentisi arayüzü bu tek kullanımlık kodla açar.
              return reply({ kod: issueCode() })
            case "PUT llm":
              await save(body as unknown as Llm)
              autoEye()
              return reply({ ok: true })
            case "POST goz-bul":
              return reply({ model: await connectEye({ baseURL: body.baseURL, key: String(body.key ?? ""), model: String(body.model ?? "") }) })
            case "DELETE llm":
              await remove(String(body.id), String(body.model))
              return reply({ ok: true })
            case "PUT varsayilan": {
              const config = readConfig()
              if (!list(config).some((item) => item.id === body.id && item.model === body.model))
                throw new Refused("Model bulunamadı.", 404)
              config.model = `${String(body.id)}/${String(body.model)}`
              writeConfig(config)
              return reply({ ok: true })
            }
            case "PUT izin": {
              if (!MODES.includes(body.mode as Mode)) throw new Refused("Geçersiz izin düzeyi.")
              if (!modeAllowed(body.mode as Mode, Egress.managed().kapali)) throw new Refused("Hiç sorma modunu yöneticiniz kapattı.", 403)
              const config = readConfig()
              config.permissions = permissions(body.mode as Mode)
              writeConfig(config)
              return reply({ ok: true })
            }
            case "POST test": {
              const baseURL = cleanBaseURL(body.baseURL)
              // Kayıtlı anahtar yalnızca kayıtlı olduğu adrese gönderilir.
              const saved = list(readConfig()).find((item) => item.id === body.id)
              const key =
                typeof body.key === "string" && body.key.trim()
                  ? body.key.trim()
                  : saved && URL.parse(saved.baseURL)?.origin === new URL(baseURL).origin
                    ? await Keys.get(saved.id)
                    : await sharedKey(String(body.id ?? ""), baseURL)
              return reply(
                await probe({ baseURL, model: String(body.model ?? ""), key, headers: record(body.headers) as Record<string, string>, output: Number(body.output) || undefined, body: thinkingBody(body.thinking), images: body.images === true }),
              )
            }
            case "POST denetle":
              return reply(await Setup.check())
            case "PUT ayar": {
              const managed = Egress.managed()
              const patch: Record<string, unknown> = {}
              for (const [name, value] of Object.entries(body)) {
                if (Settings.isSwitch(name) && typeof value === "boolean") {
                  if (managed.kapali.includes(name) || managed.zorunlu.includes(name)) throw new Refused("Bu ayarı yöneticiniz belirliyor.", 403)
                  patch[name] = value
                } else if (name === "edge" && (value === "ayri" || value === "uzanti")) {
                  if (value === "uzanti" && managed.kapali.includes("uzanti")) throw new Refused("Edge uzantısını yöneticiniz kapattı.", 403)
                  patch.edge = value
                } else if (name === "son") patch.son = { ...Settings.get().son, ...record(value) }
                else if (name === "kancalar") patch.kancalar = value
                else if (name === "goz") {
                  if (typeof value !== "string" || (value && !list(readConfig()).some((item) => item.images && `${item.id}/${item.model}` === value))) throw new Refused("Göz modeli, \"Görsel girdi\" açık olarak eklenmiş bir model olmalı.")
                  patch.goz = value
                  // "Seçin" bilinçli bir kapatmadır; açılışta yeniden aranmaz.
                  patch.gozOto = value !== ""
                } else if (name === "esZamanli") {
                  if (!Settings.isLimit(value)) throw new Refused("Eş zamanlı istek sayısı 1 ile 32 arasında olmalı.")
                  patch.esZamanli = value
                }
                else throw new Refused(`Bilinmeyen ayar: ${name}`)
              }
              Settings.update(patch)
              if (patch.edge === "uzanti") await EdgeBridge.start()
              // Yeni ayar bir sonraki Java dosyasında geçerli olsun.
              if ("java" in patch || "javaCevrimdisi" in patch) void Java.stopAll()
              if (patch.edge === "ayri") EdgeBridge.stop()
              if (!("son" in patch)) void Setup.check()
              return reply({ ok: true })
            }
            case "POST goz": {
              // Arayüz, yerlerini bildiği düğmelerin resmini çizer; model bulabiliyor mu ve hangi koordinat biçimini kullanıyor?
              const key = Settings.get().goz
              const image = { png: String(body.png ?? "").replace(/^data:image\/png;base64,/, ""), width: Number(body.genislik), height: Number(body.yukseklik) }
              const targets = (Array.isArray(body.hedefler) ? body.hedefler : []).slice(0, 4).map(record)
              if (!key || !image.png || !targets.length) throw new Refused("Önce göz modelini seçin.")
              const results: { ad: string; tamam: boolean; ayrinti: string }[] = []
              for (const scale of ["bin", "piksel"] as const) {
                results.length = 0
                for (const target of targets) {
                  const spot = await Eye.locate(image, String(target.ad), key, scale)
                  const [dx, dy] = spot ? [spot.x * image.width - Number(target.x), spot.y * image.height - Number(target.y)] : [Infinity, Infinity]
                  const near = Math.abs(dx) <= Number(target.w) / 2 && Math.abs(dy) <= Number(target.h) / 2
                  results.push({ ad: String(target.ad), tamam: near, ayrinti: near ? "buldu" : spot ? `${Math.round(Math.hypot(dx, dy))} piksel şaştı` : "bulamadı" })
                }
                if (results.every((item) => item.tamam)) {
                  Settings.update({ gozOlcek: scale })
                  return reply({ tamam: true, sonuclar: results })
                }
              }
              return reply({ tamam: false, sonuclar: results })
            }
            case "GET uzanti":
              return reply({ kod: await EdgeBridge.code(), bagli: EdgeBridge.connected(), klasor: extensionFolder(), kimlik: EdgeBridge.EXTENSION_ID })
            case "GET metin": {
              const file = textFile(String(url.searchParams.get("ad")), String(url.searchParams.get("klasor") ?? ""))
              return reply({ yol: file, metin: readText(file) })
            }
            case "PUT metin": {
              const file = textFile(String(body.ad), String(body.klasor ?? ""))
              // Açıkken başka yerden değişen dosyanın üstüne yazılmaz.
              if (readText(file) !== String(body.eski ?? "")) throw new Refused("Dosya bu arada değişti. Yeniden açıp tekrar deneyin.", 409)
              Settings.writeAtomic(file, String(body.metin ?? ""))
              return reply({ ok: true })
            }
            case "GET mcp":
              return reply(mcpList(readConfig()))
            case "PUT mcp":
              await saveMcp(body)
              return reply({ ok: true })
            case "DELETE mcp": {
              const config = readConfig()
              const servers = record(record(config.mcp).servers)
              delete servers[String(body.name)]
              writeConfig({ ...config, mcp: { ...record(config.mcp), servers } })
              return reply({ ok: true })
            }
            case "GET kayitlar":
              return reply(Audit.recent(200))
            case "POST ek":
              return reply({ ad: ImageTool.store(String(body.veri ?? "")) })
            case "GET ek": {
              const name = String(url.searchParams.get("ad"))
              const file = path.join(ImageTool.attachments(), name)
              if (!ImageTool.NAME.test(name) || !fs.existsSync(file)) throw new Refused("Görüntü yok.", 404)
              const type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp" }[name.split(".").pop()!.toLowerCase()]!
              return HttpServerResponse.uint8Array(fs.readFileSync(file), { contentType: type, headers: { "cache-control": "private, max-age=3600" } })
            }
            case "GET ekran": {
              const name = String(url.searchParams.get("ad"))
              const file = path.join(Settings.root(), "ekran", name)
              if (!/^[\w-]+\.png$/.test(name) || !fs.existsSync(file)) throw new Refused("Görüntü yok.", 404)
              return HttpServerResponse.uint8Array(fs.readFileSync(file), { contentType: "image/png", headers: { "cache-control": "private, max-age=3600" } })
            }
            case "GET veritabani": {
              const { kaynaklar, ...genel } = Veri.oku()
              return reply({ ...genel, bulunan: { surucu: Veri.surucuBul(), java: Veri.javaBul() }, kaynaklar: kaynaklar.map((k) => ({ ...k, parola: Keys.has(Veri.parolaAdi(k)) })) })
            }
            case "PUT veritabani":
              Veri.genelKaydet({ tns: String(body.tns ?? "").trim(), surucu: String(body.surucu ?? "").trim(), java: String(body.java ?? "").trim() })
              return reply({ ok: true })
            case "PUT veritabani-kaynak":
              try {
                await Veri.kaydet({ ad: String(body.ad ?? ""), adres: String(body.adres ?? ""), sema: String(body.sema ?? ""), kullanici: String(body.kullanici ?? "") }, body.eski ? String(body.eski) : undefined, body.parola ? String(body.parola) : undefined, body.eminim === true)
              } catch (error) {
                if (error instanceof Veri.UretimError) return reply({ uretim: error.message })
                throw error
              }
              return reply({ ok: true })
            case "DELETE veritabani-kaynak":
              await Veri.sil(String(body.ad))
              return reply({ ok: true })
            case "POST veritabani-dene":
              return reply(await Veri.dene(Veri.kaynak(String(body.ad))))
            case "GET proje-ayari":
              return reply({ yoksayilan: ProjectConfig.ignored(existingFolder(q("klasor"))) })
            case "GET otomasyon":
              return reply(Otomasyon.durum(existingFolder(q("klasor")), q("taze") === "1"))
            case "PUT otomasyon":
              return reply(await Otomasyon.ayarla(body))
            case "GET parola":
              return reply(Otomasyon.parolaDurumu({ tur: q("tur"), ad: q("ad"), klasor: q("klasor"), hesap: q("hesap") }))
            case "PUT parola":
              await Otomasyon.parolaYaz(body)
              return reply({ ok: true })
            case "POST otomasyon":
              return reply(await Otomasyon.islem(body))
            case "POST java":
              return reply(await java(body))
            case "GET java/olaylar":
              return reply(await Java.get(q("klasor")).poll(Number(q("son")), 25_000))
            case "GET oku":
              return reply(ProjectFiles.read(q("klasor"), q("yol")))
            case "PUT kaydet":
              return reply(
                ProjectFiles.save(
                  String(body.klasor), String(body.yol), String(body.metin ?? ""),
                  body.kodlama === "windows-1254" || body.kodlama === "utf-8-bom" ? body.kodlama : "utf-8",
                  typeof body.ozet === "string" ? body.ozet : null,
                ),
              )
            case "POST dosya":
              return reply(ProjectFiles.change(String(body.klasor), String(body.islem), String(body.yol), String(body.hedef ?? "")))
            case "GET ara":
              return reply(await ProjectFiles.search(q("klasor"), q("q"), { regex: q("regex") === "1", buyuk: q("buyuk") === "1", kelime: q("kelime") === "1", glob: q("glob") }))
            case "GET git":
              return reply(await Dallar.durum(q("klasor")))
            case "GET dallar":
              return reply(await Dallar.liste(q("klasor")))
            case "POST dal":
              return reply(await Dallar.islem(body))
            case "GET gecmis":
              return reply(await Dallar.gecmis(q("klasor"), Number(q("atla"))))
            case "GET commit":
              return reply(await Dallar.commit(q("klasor"), q("no")))
            case "GET commitli":
              return reply(await ProjectFiles.committed(q("klasor"), q("yol"), q("no") || undefined))
            case "POST commit":
              return reply(await ProjectFiles.commit(String(body.klasor), Array.isArray(body.dosyalar) ? body.dosyalar.map(String) : [], String(body.mesaj ?? "")))
            case "GET kullanim":
              return reply(await KullanimRaporu.hazirla(Number(q("gun"))))
            case "POST kullanim": {
              const report = await KullanimRaporu.hazirla(Number(body.gun))
              return reply({ dosya: KullanimRaporu.kaydet(report.html, report.gun) })
            }
            case "POST disa-aktar": {
              const result = Gizli.disari(String(body.metin ?? ""))
              if (typeof body.ad !== "string") return reply(result)
              const slug = body.ad.toLocaleLowerCase("tr").replace(/[^a-z0-9çğıöşü]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "sohbet"
              const stamp = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace("T", "-").replace(":", "")
              const file = path.join(Settings.root(), "disa-aktarilan", `${slug}-${stamp}.${["html", "md"].includes(String(body.uzanti)) ? String(body.uzanti) : "txt"}`)
              // BOM: Not Defteri ve Word Türkçe harfleri doğru açsın.
              Settings.writeAtomic(file, `\uFEFF${result.metin}`)
              return reply({ dosya: file })
            }
            case "GET degisiklikler": {
              const session = `/api/session/${encodeURIComponent(q("oturum"))}`
              const ask = async (order: string) => (await Otomasyon.cagir("GET", `${session}/message?type=user&limit=1&order=${order}`)).data[0]?.id as string | undefined
              const [first, last] = [await ask("asc"), await ask("desc")]
              if (!first || !last) return reply([])
              const files = await Otomasyon.cagir("GET", `${session}/diff?from=${first}&to=${last}`)
                // Sohbet başka klasöre taşındıysa bütünü karşılaştırılamaz; son mesajın değişiklikleri kalır.
                .catch(() => Otomasyon.cagir("GET", `${session}/diff`))
              return reply(await ProjectFiles.sinceStart(existingFolder(q("klasor")), files.data))
            }
            case "POST parca": {
              const yon = body.yon === "ileri" ? "ileri" : "geri"
              const result = ProjectFiles.applyPatch(String(body.klasor ?? ""), String(body.dosya ?? ""), String(body.yama ?? ""), String(body.durum ?? "modified"), yon)
              Audit.write("geri-al", { dosya: String(body.dosya), yon })
              return reply(result)
            }
            case "POST geridondur":
              return reply(await ProjectFiles.restore(String(body.klasor), String(body.yol)))
            case "GET klasor":
              return reply(folders(url.searchParams.get("yol")))
          }
          return reply({ error: "Bulunamadı." }, 404)
        } catch (error) {
          if (error instanceof Refused || error instanceof ProjectFiles.FileError) return reply({ error: error.message }, error.status)
          return reply({ error: error instanceof Error ? error.message : String(error) }, 400)
        }
      })
    })
}

let reopen: () => void = () => {}

/** Arayüzü Edge'de uygulama penceresi olarak açar; Edge bulunamazsa varsayılan tarayıcıyı kullanır. */
export function openWindow(url: string) {
  if (process.env.KURUM_PENCERE !== "1") return
  reopen = () => {
    const target = `${url}/#kod=${issueCode()}`
    if (process.platform !== "win32") return console.log(target)
    const edge = Browsers.find()
    const child = edge
      ? spawn(edge, [`--app=${target}`], { detached: true, stdio: "ignore" })
      : spawn("rundll32", ["url.dll,FileProtocolHandler", target], { detached: true, stdio: "ignore" })
    child.on("error", () => console.log(`  Edge açılamadı. Bu adresi elle açın: ${target}`))
    child.unref()
  }
  reopen()
  console.log("\n  Kurum Ajan çalışıyor. Bu pencereyi kapatırsanız durur.")
  console.log("  Arayüzü yeniden açmak için Enter'a basın.\n")
  process.stdin.on("data", () => reopen())
  void Setup.check().then((steps) => {
    const problems = steps.filter((step) => step.durum === "hata" || step.durum === "uyari")
    if (problems.length === 0) return
    Setup.print(problems)
    for (const step of problems) if (step.durum === "hata") Baslat.logError(`${step.ad}: ${step.ayrinti}`)
  })
}
