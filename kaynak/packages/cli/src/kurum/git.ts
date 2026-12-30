export * as Git from "./git"

import { spawn, spawnSync } from "node:child_process"

/** Git'in başarısız yanıtı. `out`, hata kodlu ama çıktısı anlamlı komutlar içindir (merge-tree). */
export class GitHatasi extends Error {
  constructor(
    message: string,
    readonly out = "",
  ) {
    super(message)
  }
}
export class GitYok extends Error {}

export interface Secenek {
  /** Milisaniye; 0 sınırsızdır. */
  readonly sure?: number
  readonly ortam?: Record<string, string>
  readonly girdi?: string
  /** Kanca ya da süzgeç çalıştırabilir: arkada bıraktığı program çıktıyı açık tutarsa kapanması beklenmez. */
  readonly kanca?: boolean
}

// fsmonitor: hazır .git klasörüyle gelen bir proje, yalnızca açılınca kendi komutunu çalıştırabilirdi.
const AYAR = ["core.quotepath=false", "core.fsmonitor=false", "core.longpaths=true", "i18n.logOutputEncoding=utf-8", "log.showSignature=false"].flatMap((item) => ["-c", item])

export const calistir = (cwd: string, args: readonly string[], { sure = 120_000, ortam = {}, girdi, kanca = false }: Secenek = {}) =>
  new Promise<{ readonly out: string; readonly err: string }>((resolve, reject) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", GIT_MERGE_AUTOEDIT: "no", LANGUAGE: "en", ...ortam }
    const child = spawn("git", [...AYAR, ...args], { cwd, windowsHide: true, env })
    const out: Buffer[] = []
    const err: Buffer[] = []
    let gelen = 0
    let kesildi = false
    let bitti = false
    let bekci: NodeJS.Timeout | undefined
    const topla = (liste: Buffer[]) => (parca: Buffer) => {
      liste.push(parca)
      gelen++
    }
    child.stdout.on("data", topla(out))
    child.stderr.on("data", topla(err))
    const sayac = sure
      ? setTimeout(() => {
          kesildi = true
          // Windows'ta git.exe asıl programı ayrı başlatır; yalnızca kendisi öldürülürse iş sürer.
          if (process.platform === "win32" && child.pid) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true })
          else child.kill()
        }, sure)
      : undefined
    const bitir = (kod: number | null) => {
      if (bitti) return
      bitti = true
      clearTimeout(sayac)
      clearInterval(bekci)
      child.stdout.destroy()
      child.stderr.destroy()
      const metin = { out: Buffer.concat(out).toString("utf8"), err: Buffer.concat(err).toString("utf8") }
      if (kod === 0) return resolve(metin)
      reject(new GitHatasi(kesildi ? "timed out" : `${metin.err}\n${metin.out}`.trim() || `git ${args[0]}: ${kod}`, metin.out))
    }
    child.once("error", (error) => {
      if (bitti) return
      bitti = true
      clearTimeout(sayac)
      reject((error as NodeJS.ErrnoException).code === "ENOENT" ? new GitYok("Git bulunamadı.") : error)
    })
    child.once("close", bitir)
    // Süreye değil, art arda boş geçen turlara bakılır: bilgisayar yoğunken bekleyen çıktı yarıda kesilmesin.
    if (kanca)
      child.once("exit", (kod) => {
        let once = -1
        let bos = 0
        bekci = setInterval(() => {
          bos = gelen === once ? bos + 1 : 0
          once = gelen
          if (bos >= 5) bitir(kod)
        }, 100)
      })
    // Girdi bekleyen bir kanca işlemi sonsuza dek tutmasın.
    child.stdin.on("error", () => {})
    child.stdin.end(girdi)
  })

export const oku = (cwd: string, ...args: string[]) => calistir(cwd, args).then(({ out }) => out.trim())
export const satirlar = (text: string) => text.split(/\r?\n/).filter(Boolean)
/** `-z` çıktısı. */
export const listesi = (text: string) => text.split("\0").filter(Boolean)
