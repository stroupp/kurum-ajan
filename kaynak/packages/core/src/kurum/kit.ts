export * as Kit from "./kit.js"

import { Keys } from "@opencode/util/kurum/keys"
import { Settings } from "@opencode/util/kurum/settings"
import { spawn } from "node:child_process"
import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { dosyalar, surum } from "./test-kiti/dosyalar.js"
import { Java } from "./java.js"

/**
 * Gömülü test otomasyonu kiti (Selenide + Cucumber). Betikler `veri/test-kiti` altından, uygulamanın kendi çalışma
 * ortamıyla çalışır: bilgisayarda Node gerekmez ve test projesine kit dosyası kopyalanmaz.
 */

export type Mod = "lokal" | "ortam"

/** Bir test projesinin bu bilgisayardaki ayarları (`veri/ayar/otomasyon.json`). Parola burada değil, kasadadır. */
export interface Proje {
  /** Test projesinin klasörü. */
  readonly test: string
  readonly mod: Mod
  /** UI projesinin klasörü ya da Git adresi. */
  readonly ui: string
  readonly lokal: { readonly adres: string; readonly baslat: string }
  /** dal: test ortamının beslendiği dal. alt: UI projesinin depo içindeki klasörü. */
  readonly ortam: { readonly adres: string; readonly dal: string; readonly alt: string }
  readonly paket: string
  readonly tarayici: "edge" | "chrome"
  readonly surucu: string
  readonly java: string
  readonly maven: string
  readonly mavenAyar: string
  readonly kullanici: string
  readonly derinlik: "acilis" | "ana"
}

export const bosProje = (test: string): Proje => ({
  test,
  mod: "lokal",
  ui: "",
  lokal: { adres: "http://localhost:3000/", baslat: "" },
  ortam: { adres: "", dal: "develop", alt: "" },
  paket: "com.kurum.testler",
  tarayici: "edge",
  surucu: "",
  java: "",
  maven: "",
  mavenAyar: "",
  kullanici: "",
  derinlik: "ana",
})

const settingsFile = () => path.join(Settings.directory(), "otomasyon.json")
export const key = (folder: string) => path.resolve(folder).replace(/[\\/]+$/, "").toLowerCase()
export const kisa = (folder: string) => createHash("sha256").update(key(folder)).digest("hex").slice(0, 12)
export const parolaAdi = (folder: string) => `otomasyon-${kisa(folder)}`

const readAll = (): Record<string, Proje> => {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8")) as Record<string, Proje>
  } catch {
    return {}
  }
}

export function proje(folder: string): Proje | undefined {
  const found = readAll()[key(folder)]
  if (!found) return
  const empty = bosProje(found.test)
  return { ...empty, ...found, lokal: { ...empty.lokal, ...found.lokal }, ortam: { ...empty.ortam, ...found.ortam } }
}

/** Açık klasör test projesi ya da onun UI projesi olabilir. */
export const projeBul = (folder: string) =>
  proje(folder) ?? Object.values(readAll()).map((item) => proje(item.test)!).find((item) => path.isAbsolute(item.ui) && key(item.ui) === key(folder))

export function kaydet(value: Proje) {
  Settings.writeAtomic(settingsFile(), JSON.stringify({ ...readAll(), [key(value.test)]: value }, null, 2) + "\n")
}

/** Kit dosyalarını `veri/test-kiti` altına açar; değişen dosya yoksa bir şey yazmaz. */
export function klasor() {
  const root = path.join(Settings.root(), "test-kiti")
  for (const [name, body] of Object.entries(dosyalar)) {
    const target = path.join(root, name)
    if (!fs.existsSync(target) || fs.readFileSync(target, "utf8") !== body) Settings.writeAtomic(target, body)
  }
  return root
}
export { surum }

/**
 * Kitin model istekleri doğrudan LLM sunucusuna gitmez; bu adresten geçip istek sırasına ve 429 kurallarına uyar.
 * Anahtar yalnızca bu geçidi açar, uygulamanın kendisini değil.
 */
export const gecit = { adres: "", anahtar: randomBytes(24).toString("base64url") }

export const adres = (value: Proje) => (value.mod === "lokal" ? value.lokal.adres : value.ortam.adres)

/** Kurulu Java ve Maven: ayar boşsa bilgisayarda aranır (IntelliJ ile gelenler dahil). */
export function bulunan() {
  const children = (folder: string) => {
    try {
      return fs.readdirSync(folder).map((name) => path.join(folder, name))
    } catch {
      return []
    }
  }
  const roots = [...new Set([process.env.ProgramFiles, process.env.ProgramW6432, "C:\\Program Files"].filter((item) => item !== undefined))]
  const jetbrains = [...roots.flatMap((root) => children(path.join(root, "JetBrains"))), ...children(path.join(process.env.LOCALAPPDATA ?? "", "Programs")), ...children(path.join(process.env.LOCALAPPDATA ?? "", "JetBrains", "Toolbox", "apps"))]
    .filter((folder) => /idea|intellij/i.test(path.basename(folder)))
    .sort()
    .reverse()
  const onPath = (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(Boolean)
  const first = (list: string[]) => list.find((file) => fs.existsSync(file)) ?? ""
  const jdk = [...Java.installedJdks()].filter((item) => item.version >= 17).sort((a, b) => a.version - b.version)[0]?.path
  return {
    java: jdk ?? (first(jetbrains.map((folder) => path.join(folder, "jbr", "bin", "javac.exe"))) || "").replace(/[\\/]bin[\\/]javac\.exe$/i, ""),
    maven: first([
      ...onPath.map((folder) => path.join(folder, "mvn.cmd")),
      ...[process.env.MAVEN_HOME, process.env.M2_HOME].filter((item) => item !== undefined).map((folder) => path.join(folder, "bin", "mvn.cmd")),
      ...jetbrains.flatMap((folder) => ["maven-plugin", "maven"].map((name) => path.join(folder, "plugins", name, "lib", "maven3", "bin", "mvn.cmd"))),
    ]),
  }
}

async function ortam(value: Proje, uiKok: string): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = { ...process.env }
  // Uygulamanın kendi sırları test sürecine geçmez.
  for (const name of Object.keys(env)) if (/^(OPENCODE_|KURUM_|HEAL_|APP_(URL|USERNAME|PASSWORD)$)/i.test(name)) delete env[name]
  const makine = bulunan()
  const wrapper = fs.existsSync(path.join(value.test, "mvnw.cmd"))
  const password = await Keys.get(parolaAdi(value.test))
  const filled: Record<string, string | undefined> = {
    HEAL_PROJECT_ROOT: value.test,
    HEAL_UI_ROOT: uiKok,
    HEAL_APP_URL: adres(value),
    HEAL_JAVA_HOME: value.java || makine.java,
    HEAL_MVN: value.maven || (wrapper ? "" : makine.maven),
    HEAL_MAVEN_SETTINGS: value.mavenAyar,
    [value.tarayici === "edge" ? "HEAL_EDGEDRIVER" : "HEAL_CHROMEDRIVER"]: value.surucu,
    APP_USERNAME: value.kullanici,
    APP_PASSWORD: password,
    HEAL_LLM_ENDPOINT: gecit.adres,
    HEAL_LLM_API_KEY: gecit.adres ? gecit.anahtar : "",
    HEAL_LLM_MODEL: "kurum",
  }
  for (const [name, item] of Object.entries(filled)) if (item) env[name] = item
  // Selenium kullanım bildirimi göndermesin ve sürücüyü internette aramasın.
  env.SE_AVOID_STATS = "true"
  if (Settings.get().komutAgi) env.SE_OFFLINE ??= "true"
  env.ELECTRON_RUN_AS_NODE = "1"
  env.BUN_BE_BUN = "1"
  return env
}

export interface Sonuc {
  readonly kod: number
  readonly cikti: string
}

/** Kitin bir betiğini çalıştırır. `sinyal` kesilirse alt süreçleriyle (Maven, tarayıcı) birlikte durdurulur. */
export async function calistir(value: Proje, uiKok: string, betik: string, args: readonly string[], sinyal?: AbortSignal, sureMs = 20 * 60_000): Promise<Sonuc> {
  const env = await ortam(value, uiKok)
  const flags = process.env.KURUM_KASA === "vscode" ? ["--disable-warning=ExperimentalWarning"] : []
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...flags, path.join(klasor(), "tools", betik), ...args], { cwd: value.test, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
    let cikti = ""
    const add = (chunk: string) => (cikti = (cikti + chunk).slice(-2_000_000))
    child.stdout.setEncoding("utf8").on("data", add)
    child.stderr.setEncoding("utf8").on("data", add)
    const stop = () => sonlandir(child.pid)
    const timer = setTimeout(() => (add(`\nSüre doldu (${Math.round(sureMs / 60_000)} dk); durduruldu.`), stop()), sureMs)
    sinyal?.addEventListener("abort", stop, { once: true })
    if (sinyal?.aborted) stop()
    const finish = (kod: number) => {
      clearTimeout(timer)
      sinyal?.removeEventListener("abort", stop)
      resolve({ kod, cikti })
    }
    child.once("error", (error) => (add(error.message), finish(-1)))
    child.once("close", (code) => finish(code ?? -1))
  })
}

/** Yalnızca bu uygulamanın başlattığı süreci ve onun alt süreçlerini kapatır. */
export function sonlandir(pid: number | undefined) {
  if (pid === undefined) return
  if (process.platform === "win32") spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => {})
  else process.kill(pid)
}

/** Test ortamı akışında UI kodunun uygulamaya ait kopyası; kullanıcının çalışma klasörüne dokunulmaz. */
export const kopya = (value: Proje) => path.join(Settings.root(), "otomasyon", kisa(value.test), "ui")
export const uiKok = (value: Proje) => (value.mod === "lokal" ? value.ui : path.join(kopya(value), value.ortam.alt))

/** Koşu günlüğünden hatayı anlatan satırlar. */
export function hataSatirlari(value: Proje, sinir = 6000) {
  const file = path.join(value.test, "heal-logs", "canli.log")
  if (!fs.existsSync(file)) return ""
  const own = value.paket.split(".").slice(0, 2).join(".")
  const picked = fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((line) => /\[ERROR\]|Exception|Error:|Element (not found|should)|Element:|Actual value|Expected|expected|Undefined|You can implement|COMPILATION|cannot find symbol|symbol:|location:|Caused by|Timeout|BUILD FAILURE/.test(line) || line.includes(`at ${own}`) || /\.java:\[\d+/.test(line))
    .filter((line) => !/\[ERROR\]\s*$|re-run Maven|For more information|\[Help 1\]|surefire-reports|-> \[Help/.test(line))
  return [...new Set(picked.map((line) => line.trimEnd().slice(0, 400)))].join("\n").slice(0, sinir)
}

interface Dal {
  readonly t: string
  readonly a: Record<string, string>
  readonly x: string
  readonly c: readonly Dal[]
}

/** Son koşunun gördüğü sayfaların sadeleştirilmiş yapısı. */
export function ekranlar(value: Proje) {
  const folder = path.join(value.test, "target", "heal", "trees")
  return fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.endsWith(".json")).sort() : []
}

export function ekran(value: Proje, name: string, sinir = 14_000) {
  const root = JSON.parse(fs.readFileSync(path.join(value.test, "target", "heal", "trees", path.basename(name)), "utf8")) as Dal
  const lines: string[] = []
  const walk = (node: Dal, depth: number) => {
    const attributes = Object.entries(node.a).map(([key, item]) => `${key}="${item}"`)
    const plain = attributes.length === 0 && !node.x && node.t !== "shadow-root"
    // Yalnızca yerleşim için duran kutular yazılmaz.
    if (!plain) lines.push(`${"  ".repeat(depth)}<${[node.t, ...attributes].join(" ")}>${node.x ? ` ${node.x}` : ""}`)
    for (const child of node.c) walk(child, plain ? depth : depth + 1)
  }
  walk(root, 0)
  const text = lines.join("\n")
  return text.length > sinir ? `${text.slice(0, sinir)}\n... (kesildi)` : text
}

/** Sayfanın test-id planı (audit-testids.mjs yazar). */
export interface Plan {
  readonly page: string
  readonly entry: string
  readonly files: readonly string[]
  readonly items: readonly {
    readonly file: string
    readonly line: number
    readonly tag: string
    readonly kind: string
    readonly status: string
    readonly existing?: string
    readonly proposed?: string
    readonly proposedExpr?: string
    readonly apply?: boolean
    readonly applied?: boolean
    readonly note?: string
  }[]
}
export const SAYFA = /^[a-z0-9]+(-[a-z0-9]+)*$/
export function plan(value: Proje, page: string): Plan | undefined {
  try {
    if (!SAYFA.test(page)) return
    return JSON.parse(fs.readFileSync(path.join(value.test, "target", "flow", `${page}-plan.json`), "utf8")) as Plan
  } catch {
    return
  }
}

/** Ajanın bildirdiği, kendisinin çözemeyeceği sorunlar: sürücü bunları okuyup sayfayı size bırakır. */
export const sorunlar = new Map<string, { readonly tur: string; readonly ayrinti: string }>()
export const sorunAdi = (value: Proje, page: string) => `${key(value.test)}|${page}`
