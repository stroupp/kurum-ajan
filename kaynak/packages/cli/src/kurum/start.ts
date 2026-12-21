export * as Baslat from "./start"

import { Settings } from "@opencode/util/kurum/settings"
import { execFileSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import net from "node:net"
import path from "node:path"

/**
 * Çift tıklama açılışı. Kaç kez çalıştırılırsa çalıştırılsın aynı sonucu verir: uygulama açıksa penceresini yeniden
 * açar, kapalıysa başlatır, önceki açılış yarıda kaldıysa kalıntısını temizleyip sürdürür.
 */

const lockFile = () => path.join(Settings.root(), "state", "calisan.json")
export const errorFile = () => path.join(Settings.root(), "hata.log")

interface Lock {
  readonly pid: number
  readonly port: number
  readonly anahtar: string
  readonly basladi: string
}

let mine: Lock | undefined
export const current = () => mine

const windowed = () => process.env.KURUM_PENCERE === "1"

export function logError(text: string) {
  try {
    fs.mkdirSync(path.dirname(errorFile()), { recursive: true })
    fs.appendFileSync(errorFile(), `[${new Date().toISOString()}] ${text.trim()}\n\n`)
  } catch {
    // Klasör yazılamıyorsa hata zaten ekranda.
  }
}

/** Bilinen açılış hatalarının nedeni ve çözümü. */
export function explain(text: string): string {
  if (/EADDRINUSE|address already in use/i.test(text))
    return "Bağlantı noktası başka bir programda. KURUM_PORT ortam değişkeniyle başka bir numara verin (örneğin 4900)."
  if (/ENOSPC|disk is full|database or disk is full/i.test(text)) return "Diskte yer kalmamış. Yer açıp yeniden çalıştırın; kaldığı yerden sürer."
  if (/EACCES|EPERM|access is denied/i.test(text))
    return "Klasöre yazılamıyor ya da bir dosya engellendi. Uygulamayı yazabildiğiniz bir klasöre taşıyın; antivirüs veya AppLocker engeli varsa BT'ye danışın."
  if (/malformed|not a database|SQLITE_CORRUPT/i.test(text))
    return "Sohbet veritabanı bozulmuş. `veri\\data` klasörünün adını değiştirip yeniden çalıştırın; LLM ayarlarınız korunur."
  if (/geçerli JSON değil|JSON/i.test(text)) return "Yapılandırma dosyası bozuk. Belirtilen dosyayı düzeltip yeniden çalıştırın."
  return "Uygulamayı yeniden çalıştırın; tamamlanan adımlar atlanır. Sürerse hata.log dosyasını iletin."
}

/** Çift tıklanan pencere hatayla kapanırsa kullanıcı hiçbir şey göremez; Enter'a kadar bekletir. */
export async function pause() {
  if (!windowed() || !process.stdin.isTTY) return
  console.error("\n  Pencereyi kapatmak için Enter'a basın.")
  await new Promise<void>((resolve) => {
    process.stdin.resume()
    process.stdin.once("data", () => resolve())
  })
}

export async function fail(error: unknown): Promise<never> {
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error)
  logError(text)
  console.error(`\n  Kurum Ajan başlatılamadı.\n\n  Hata : ${error instanceof Error ? error.message : text}\n  Çözüm: ${explain(text)}\n  Kayıt: ${errorFile()}`)
  await pause()
  process.exit(1)
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
  if (process.platform !== "win32") return true
  // Windows süreç numaralarını yeniden kullanır: aynı numara artık başka bir programa ait olabilir.
  try {
    const line = execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true, timeout: 5000 })
    return line.toLowerCase().includes(path.basename(process.execPath).toLowerCase())
  } catch {
    return true
  }
}

const readLock = (): Lock | undefined => {
  try {
    const value = JSON.parse(fs.readFileSync(lockFile(), "utf8")) as Lock
    return typeof value.pid === "number" && typeof value.port === "number" ? value : undefined
  } catch {
    return
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Çalışan örneğe penceresini yeniden açtırır. */
async function handover(lock: Lock) {
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${lock.port}/api/kurum/pencere`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ anahtar: lock.anahtar }),
        signal: AbortSignal.timeout(2000),
      })
      if (response.ok) return true
      if (response.status === 401) return false
    } catch {
      // Öteki örnek henüz açılıyor olabilir.
    }
    if (!alive(lock.pid)) return false
    await sleep(500)
  }
  return false
}

const free = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = net.createServer()
    server.once("error", () => resolve(false))
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)))
  })

async function pickPort() {
  const wanted = Number(process.env.KURUM_PORT || 4777)
  for (let port = wanted; port < wanted + 20; port++) if (await free(port)) return port
  throw new Error(`EADDRINUSE: ${wanted}-${wanted + 19} aralığında boş bağlantı noktası yok`)
}

/** Açılacak bağlantı noktasını döndürür; uygulama zaten açıksa süreci sonlandırır. */
export async function prepare(): Promise<number> {
  const file = lockFile()
  fs.mkdirSync(path.dirname(file), { recursive: true })
  for (let attempt = 0; attempt < 5; attempt++) {
    const port = await pickPort()
    const lock: Lock = { pid: process.pid, port, anahtar: randomBytes(24).toString("base64url"), basladi: new Date().toISOString() }
    try {
      // "wx": aynı anda iki kez çift tıklanırsa yalnızca biri kazanır.
      fs.writeFileSync(file, JSON.stringify(lock), { flag: "wx", mode: 0o600 })
      mine = lock
      process.env.KURUM_DEVAM = "1"
      process.on("exit", release)
      return port
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
    }
    const other = readLock()
    if (other && alive(other.pid)) {
      console.log("\n  Kurum Ajan zaten açık; penceresi yeniden açılıyor.")
      if (await handover(other)) {
        await sleep(1500)
        process.exit(0)
      }
      if (alive(other.pid))
        throw new Error(`Kurum Ajan çalışıyor ama yanıt vermiyor (süreç ${other.pid}). Görev Yöneticisi'nden kapatıp yeniden çalıştırın.`)
    }
    if (other) {
      console.log("\n  Önceki oturum beklenmedik biçimde kapanmış; kaldığı yerden sürdürülüyor.")
      logError(`Önceki oturum düzgün kapanmamış (süreç ${other.pid}, başlangıç ${other.basladi}).`)
    }
    fs.rmSync(file, { force: true })
  }
  throw new Error("Açılış kilidi alınamadı. Birkaç saniye sonra yeniden deneyin.")
}

export function release() {
  if (!mine) return
  if (readLock()?.anahtar === mine.anahtar) fs.rmSync(lockFile(), { force: true })
  mine = undefined
}
