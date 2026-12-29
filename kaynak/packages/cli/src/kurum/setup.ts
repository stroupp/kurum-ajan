export * as Setup from "./setup"

import { Java } from "@opencode/core/kurum/java"
import { Kit } from "@opencode/core/kurum/kit"
import { WebSurucu } from "@opencode/core/kurum/web-surucu"
import bundled from "@opencode/core/ripgrep/bundled"
import { VERSION } from "@opencode/core/ripgrep/release"
import { Arama } from "@opencode/util/kurum/arama"
import { Browsers } from "@opencode/util/kurum/browsers"
import { Egress } from "@opencode/util/kurum/egress"
import { Settings } from "@opencode/util/kurum/settings"
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { Global } from "@opencode/util/global"
import { writeExtension } from "./extension"
import { config as defaultConfig, enforceMode, files as defaultFiles, migratePermissions } from "./defaults"

/**
 * Kurulum adımları. Her adım "denetle, eksikse tamamla" biçimindedir: tamam olan atlanır, yarım kalan bitirilir,
 * hata alan adım nedeni ve çözümüyle raporlanır ve sonraki çalıştırmada yeniden denenir.
 */

export type Durum = "tamam" | "uyari" | "hata" | "bekliyor"
export interface Step {
  readonly id: string
  readonly ad: string
  readonly durum: Durum
  readonly ayrinti: string
  readonly cozum?: string
  /** Bu çalıştırmada bir şey değişti mi. */
  readonly yapildi?: boolean
  readonly zaman: string
}

type Outcome = Omit<Step, "id" | "ad" | "zaman">

const stateFile = () => path.join(Settings.root(), "state", "kurulum.json")
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex")

const readJson = <T>(file: string, fallback: T): T => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as T
  } catch {
    return fallback
  }
}

const run = (file: string, args: string[], timeout = 15_000) =>
  new Promise<string>((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true, encoding: "utf8" }, (error, stdout, stderr) =>
      error ? reject(Object.assign(error, { output: `${stdout}${stderr}` })) : resolve(stdout.trim()),
    )
  })

const blockedByPolicy = (error: unknown) =>
  /group policy|blocked by|EPERM|EACCES|access is denied|grup ilkesi|engellendi/i.test(error instanceof Error ? error.message : String(error))

function folder(): Outcome {
  const root = Settings.root()
  fs.mkdirSync(root, { recursive: true })
  const probe = path.join(root, `.yazma-${process.pid}`)
  fs.writeFileSync(probe, "x")
  fs.rmSync(probe)
  const stat = fs.statfsSync(root)
  const gigabytes = (stat.bavail * stat.bsize) / 1024 ** 3
  if (gigabytes < 1)
    return { durum: "uyari", ayrinti: `${root} · ${gigabytes.toFixed(1)} GB boş`, cozum: "Diskte yer açın; sohbetler ve geri alma kayıtları bu klasörde büyür." }
  return { durum: "tamam", ayrinti: root }
}

/**
 * Başlangıç dosyalarını tamamlar. Kullanıcının değiştirdiği ya da bilerek sildiği dosyaya dokunmaz; değiştirmediği
 * dosyayı yeni sürüme yükseltir.
 */
export function defaults(): Outcome {
  const directory = Settings.directory()
  const manifestFile = path.join(directory, ".varsayilan.json")
  const manifest = readJson<Record<string, string>>(manifestFile, {})
  const written: string[] = []
  const kept: string[] = []
  for (const [name, body] of Object.entries(defaultFiles)) {
    const target = path.join(directory, name)
    const shipped = sha(body)
    const present = fs.existsSync(target) ? sha(fs.readFileSync(target, "utf8")) : undefined
    if (present === shipped) manifest[name] = shipped
    else if (present === undefined && manifest[name] !== undefined) continue
    else if (present === undefined || present === manifest[name]) {
      Settings.writeAtomic(target, body)
      manifest[name] = shipped
      written.push(name)
    } else kept.push(name)
    // Kayıt her dosyadan sonra yazılır: yarıda kesilen açılış kaldığı dosyadan sürer.
    Settings.writeAtomic(manifestFile, JSON.stringify(manifest, null, 2) + "\n")
  }
  const file = Egress.configFile()
  if (fs.existsSync(file)) {
    const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")
    let current: Record<string, unknown>
    try {
      current = JSON.parse(text) as Record<string, unknown>
    } catch (error) {
      return {
        durum: "hata",
        ayrinti: `${file} geçerli JSON değil: ${error instanceof Error ? error.message : String(error)}`,
        cozum: "Dosyayı düzeltin ya da adını değiştirip yeniden denetleyin. Üstüne yazılmadı.",
      }
    }
    const next: Record<string, unknown> = { ...defaultConfig, ...current }
    next.permissions = enforceMode(migratePermissions(current.permissions), Settings.managed().kapali)
    if (JSON.stringify(next) !== JSON.stringify(current)) {
      fs.copyFileSync(file, `${file}.onceki`)
      Settings.writeAtomic(file, JSON.stringify(next, null, 2) + "\n")
      written.push("opencode.json")
    }
  } else {
    Settings.writeAtomic(file, JSON.stringify(defaultConfig, null, 2) + "\n")
    written.push("opencode.json")
  }
  return {
    durum: "tamam",
    yapildi: written.length > 0,
    ayrinti: [
      written.length ? `Yazıldı: ${written.join(", ")}` : "Bütün dosyalar yerinde",
      kept.length ? `Değişikliğiniz korundu: ${kept.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join(" · "),
  }
}

async function search(): Promise<Outcome> {
  if (!bundled) {
    const shipped = Arama.bul()
    return shipped
      ? { durum: "tamam", ayrinti: process.env.KURUM_PAKET === "npm" ? shipped : "VS Code'un arama aracı kullanılıyor" }
      : {
          durum: "uyari",
          ayrinti: "Arama aracı (ripgrep) bulunamadı; dosya araması çalışmaz",
          ...(process.env.KURUM_PAKET === "npm" ? { cozum: "VS Code kuruluysa kendiliğinden bulunur. Değilse rg.exe yolunu OPENCODE_RIPGREP_PATH ortam değişkenine yazın." } : {}),
        }
  }
  const target = path.join(Global.Path.bin, "ripgrep", `${VERSION}-${bundled.sha256.slice(0, 16)}`, process.platform === "win32" ? "rg.exe" : "rg")
  let yapildi = false
  if (!fs.existsSync(target) || sha(fs.readFileSync(target)) !== bundled.sha256) {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const temporary = `${target}.${process.pid}.tmp`
    fs.writeFileSync(temporary, fs.readFileSync(bundled.path), { mode: 0o755 })
    fs.renameSync(temporary, target)
    yapildi = true
  }
  try {
    const version = await run(target, ["--version"])
    return { durum: "tamam", ayrinti: version.split("\n")[0]!, yapildi }
  } catch (error) {
    return {
      durum: "hata",
      ayrinti: `rg.exe çalıştırılamadı: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`,
      cozum: blockedByPolicy(error)
        ? `BT'den şu dosyaya izin isteyin: ${target}`
        : "Antivirüs dosyayı karantinaya almış olabilir. Dosyayı geri yükletip yeniden denetleyin.",
    }
  }
}

function browser(): Outcome {
  const yapildi = writeExtension()
  const found = Browsers.find()
  if (!found) return { durum: "uyari", ayrinti: "Microsoft Edge bulunamadı", cozum: "Tarayıcı kontrolü çalışmaz; arayüz varsayılan tarayıcıda açılır." }
  if (!Settings.get().tarayici) return { durum: "tamam", ayrinti: "Kapalı", yapildi }
  if (Settings.get().edge === "uzanti") return { durum: "tamam", ayrinti: "Kendi Edge'iniz, uzantıyla", yapildi }
  if (Browsers.debuggingBlocked())
    return {
      durum: "uyari",
      ayrinti: "Kurum politikası (RemoteDebuggingAllowed) Edge'in uzaktan yönetilmesini kapatmış",
      cozum: "BT'nin bu politikaya izin vermesi gerekir.",
    }
  return { durum: "tamam", ayrinti: "Ayrı Edge penceresi", yapildi }
}

async function git(): Promise<Outcome> {
  try {
    return { durum: "tamam", ayrinti: await run("git", ["--version"]) }
  } catch {
    return { durum: "uyari", ayrinti: "Git bulunamadı", cozum: "Değişiklik görünümü ve geri alma için Git gerekir; kalan özellikler çalışır." }
  }
}

async function desktop(): Promise<Outcome> {
  if (!Settings.get().masaustu) return { durum: "tamam", ayrinti: "Kapalı (ayarlardan açılabilir)" }
  if (process.platform !== "win32") return { durum: "uyari", ayrinti: "Yalnızca Windows'ta çalışır" }
  try {
    const mode = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "$ExecutionContext.SessionState.LanguageMode"])
    if (mode !== "FullLanguage")
      return { durum: "uyari", ayrinti: `PowerShell kısıtlı modda (${mode})`, cozum: "Kurum politikası gereği masaüstü kontrolü bu bilgisayarda çalışmaz." }
    return { durum: "tamam", ayrinti: "Windows UI Automation hazır" }
  } catch (error) {
    return { durum: "uyari", ayrinti: `PowerShell çalıştırılamadı: ${error instanceof Error ? error.message.split("\n")[0] : ""}`, cozum: "Masaüstü kontrolü kullanılamaz." }
  }
}

/** Test otomasyonu kullanmayan için hiçbiri eksik sayılmaz; yalnızca ne bulunduğu yazılır. */
function testKiti(): Outcome {
  Kit.klasor()
  const found = Kit.bulunan()
  return { durum: "tamam", ayrinti: `Programın içinde, sürüm ${Kit.surum}; ayrıca kurulmaz · Java 17+: ${found.java || "bulunamadı"} · Maven: ${found.maven || "bulunamadı"} · Tarayıcı sürücüsü: ${WebSurucu.anlat("edge", "").metin}` }
}

async function java(): Promise<Outcome> {
  if (!Settings.get().java) return { durum: "tamam", ayrinti: "Kapalı" }
  if (!Java.supportFolder() && process.env.KURUM_KASA === "vscode") return { durum: "tamam", ayrinti: "Bu sürümde yok; VS Code'un kendi Java eklentisini kullanın" }
  if (!Java.supportFolder() && process.env.KURUM_PAKET === "npm") return { durum: "tamam", ayrinti: "npm paketinde yok" }
  if (!Java.supportFolder())
    return { durum: "uyari", ayrinti: "java-destegi klasörü yok", cozum: "Zip'teki java-destegi klasörünü kurum-ajan.exe'nin yanına koyun. Java yazmıyorsanız gerekmez." }
  try {
    const version = await Java.version()
    const jdks = Java.installedJdks().map((jdk) => jdk.version)
    return { durum: "tamam", ayrinti: `${version.replace(/^openjdk version /, "Java ").replace(/"/g, "")} · projeler için bulunan JDK: ${jdks.join(", ") || "yok"}` }
  } catch (error) {
    return {
      durum: "uyari",
      ayrinti: `Java çalıştırılamadı: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`,
      cozum: blockedByPolicy(error) ? `BT'den şu dosyaya izin isteyin: ${path.join(Java.supportFolder()!, "jre", "bin", "java.exe")}` : "Zip'i yeniden açın; java-destegi klasörü eksik çıkarılmış olabilir.",
    }
  }
}

async function llm(): Promise<Outcome> {
  const providers = readJson<{ providers?: Record<string, { settings?: { baseURL?: string } }> }>(Egress.configFile(), {}).providers ?? {}
  const urls = Object.values(providers).flatMap((item) => (item?.settings?.baseURL ? [item.settings.baseURL] : []))
  if (urls.length === 0) return { durum: "bekliyor", ayrinti: "Henüz LLM eklenmedi", cozum: "LLM adresini girip bağlantıyı test edin." }
  const results = await Promise.all(
    urls.map(async (url) => {
      try {
        await Egress.verify(url)
        // Yalnızca erişimi yoklar; 401/404 de sunucunun ayakta olduğunu gösterir.
        await Egress.guardedFetch(`${url}/models`, { signal: AbortSignal.timeout(6000) })
        return
      } catch (error) {
        return `${URL.parse(url)?.host}: ${error instanceof Error ? error.message : String(error)}`
      }
    }),
  )
  const failed = results.filter((item) => item !== undefined)
  if (failed.length) return { durum: "hata", ayrinti: failed.join(" · "), cozum: "Ağ bağlantısını (VPN) ve LLM adresini kontrol edin, sonra yeniden denetleyin." }
  return { durum: "tamam", ayrinti: urls.map((url) => URL.parse(url)?.host).join(", ") }
}

const STEPS: readonly { readonly id: string; readonly ad: string; readonly work: () => Outcome | Promise<Outcome> }[] = [
  { id: "klasor", ad: "Veri klasörü", work: folder },
  { id: "dosyalar", ad: "Ayar ve ajan dosyaları", work: defaults },
  { id: "arama", ad: "Arama aracı", work: search },
  { id: "git", ad: "Git", work: git },
  { id: "tarayici", ad: "Edge kontrolü", work: browser },
  { id: "masaustu", ad: "Masaüstü kontrolü", work: desktop },
  { id: "java", ad: "Java kod zekâsı", work: java },
  { id: "kit", ad: "Test otomasyonu kiti", work: testKiti },
  { id: "llm", ad: "LLM bağlantısı", work: llm },
]

export const last = () => readJson<Step[]>(stateFile(), [])

let running: Promise<Step[]> | undefined

/** Bütün adımları çalıştırır; bir adımın hatası ötekileri durdurmaz. */
export const check = () =>
  (running ??= (async () => {
    const steps: Step[] = []
    for (const step of STEPS) {
      const outcome = await (async () => step.work())().catch(
        (error): Outcome => ({
          durum: "hata",
          ayrinti: error instanceof Error ? error.message : String(error),
          cozum: blockedByPolicy(error) ? "Dosya veya klasör erişimi engellendi. Yazabildiğiniz bir klasöre taşıyın ya da BT'ye danışın." : "Yeniden denetleyin; sürerse hata.log dosyasını iletin.",
        }),
      )
      steps.push({ id: step.id, ad: step.ad, ...outcome, zaman: new Date().toISOString() })
      try {
        Settings.writeAtomic(stateFile(), JSON.stringify(steps, null, 2) + "\n")
      } catch {
        // Klasör adımı bunu zaten bildirdi.
      }
    }
    return steps
  })().finally(() => {
    running = undefined
  }))

const MARK: Record<Durum, string> = { tamam: "[ OK ]", uyari: "[UYARI]", hata: "[HATA]", bekliyor: "[ .. ]" }

export function print(steps: readonly Step[]) {
  for (const step of steps) {
    console.log(`  ${MARK[step.durum].padEnd(8)}${step.ad}: ${step.ayrinti}`)
    if (step.cozum && step.durum !== "tamam") console.log(`          Çözüm: ${step.cozum}`)
  }
}
