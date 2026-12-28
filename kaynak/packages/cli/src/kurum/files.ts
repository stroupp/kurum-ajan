export * as ProjectFiles from "./files"

import { Settings } from "@opencode/util/kurum/settings"
import { Global } from "@opencode/util/global"
import { execFile, spawn } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

/** Düzenleyicinin dosya, arama ve Git işlemleri. Bütün yollar açık proje klasörünün içinde kalır. */

export class FileError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

const LIMIT = 5 * 1024 * 1024
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

/** Göreli yolu çözer; `..` ya da bağlantı (symlink, junction) üzerinden klasör dışına çıkan yolu reddeder. */
export function inside(root: string, relative: string) {
  if (!root || !path.isAbsolute(root) || !fs.existsSync(root)) throw new FileError("Önce bir proje klasörü seçin.")
  const base = fs.realpathSync.native(root)
  const target = path.resolve(base, relative)
  let existing = target
  while (!fs.existsSync(existing)) existing = path.dirname(existing)
  const real = path.join(fs.realpathSync.native(existing), path.relative(existing, target))
  const within = path.relative(base, real)
  if (within === "" || within.startsWith("..") || path.isAbsolute(within)) throw new FileError("Bu yol proje klasörünün dışında.", 403)
  if (within.split(path.sep)[0]!.toLowerCase() === ".git") throw new FileError(".git klasörü düzenlenemez.", 403)
  // Son parça olduğu gibi kalır: yoksa Windows'ta yalnızca harf büyüklüğü değişen yeniden adlandırma kaybolur.
  const parent = path.dirname(target)
  return path.join(fs.existsSync(parent) ? fs.realpathSync.native(parent) : path.dirname(real), path.basename(target))
}

type Encoding = "utf-8" | "utf-8-bom" | "windows-1254"
const TURKISH: Record<string, number> = { Ğ: 0xd0, İ: 0xdd, Ş: 0xde, ğ: 0xf0, ı: 0xfd, ş: 0xfe }
const HIGH = new Map(
  Array.from({ length: 128 }, (_, index) => [new TextDecoder("windows-1254").decode(new Uint8Array([index + 128])), index + 128] as const),
)

function decode(bytes: Uint8Array): { readonly text: string; readonly encoding: Encoding } {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: new TextDecoder("utf-8").decode(bytes.subarray(3)), encoding: "utf-8-bom" }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" }
  } catch {
    // Eski Java projelerinde yaygın: UTF-8 değilse Türkçe Windows kodlaması sayılır ve öyle geri yazılır.
    return { text: new TextDecoder("windows-1254").decode(bytes), encoding: "windows-1254" }
  }
}

function encode(text: string, encoding: Encoding): Uint8Array {
  if (encoding === "utf-8") return Buffer.from(text, "utf8")
  if (encoding === "utf-8-bom") return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, "utf8")])
  return Uint8Array.from([...text], (character) => {
    const code = character.codePointAt(0)!
    const byte = code < 128 ? code : (TURKISH[character] ?? HIGH.get(character))
    if (byte === undefined) throw new FileError(`"${character}" karakteri bu dosyanın kodlamasında (windows-1254) yok. Karakteri değiştirin.`)
    return byte
  })
}

export function read(root: string, relative: string) {
  const file = inside(root, relative)
  if (!fs.existsSync(file)) throw new FileError("Dosya artık yok.", 404)
  const stat = fs.statSync(file)
  if (!stat.isFile()) throw new FileError("Bu bir dosya değil.")
  if (stat.size > LIMIT) return { durum: "buyuk", boyut: stat.size }
  const bytes = fs.readFileSync(file)
  if (bytes.subarray(0, 8000).includes(0)) return { durum: "ikili", boyut: stat.size }
  const { text, encoding } = decode(bytes)
  return { durum: "metin", metin: text, kodlama: encoding, ozet: digest(bytes), saltOkunur: (stat.mode & 0o200) === 0 }
}

/** `ozet` açılıştaki içeriğin özetidir; dosya bu arada değiştiyse üstüne yazılmaz. */
export function save(root: string, relative: string, text: string, encoding: Encoding, ozet: string | null) {
  const file = inside(root, relative)
  const exists = fs.existsSync(file)
  if (exists && ozet !== null && digest(fs.readFileSync(file)) !== ozet) throw new FileError("Dosya bu arada diskte değişti.", 409)
  if (exists && ozet === null) throw new FileError("Bu adda bir dosya zaten var.", 409)
  const bytes = encode(text, encoding)
  // Yerinde yazılır: geçici dosyayla değiştirmek izinleri ve bağlantıları bozar.
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, bytes)
  return { ozet: digest(bytes) }
}

export function change(root: string, action: string, relative: string, target: string) {
  const file = inside(root, relative)
  if (action === "klasor") {
    if (fs.existsSync(file)) throw new FileError("Bu ad zaten kullanılıyor.", 409)
    fs.mkdirSync(file, { recursive: true })
    return {}
  }
  if (!fs.existsSync(file)) throw new FileError("Dosya artık yok.", 404)
  if (action === "tasi") {
    const destination = inside(root, target)
    // Windows'ta yalnızca harf büyüklüğünü değiştirmek aynı dosyayı gösterir; bu geçerli bir yeniden adlandırmadır.
    if (fs.existsSync(destination) && destination.toLowerCase() !== file.toLowerCase()) throw new FileError("Bu ad zaten kullanılıyor.", 409)
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    fs.renameSync(file, destination)
    return {}
  }
  if (action === "sil") {
    // Kalıcı silinmez: geri alınabilsin diye veri/cop altına taşınır.
    const bin = path.join(Settings.root(), "cop", `${new Date().toISOString().replace(/[:.]/g, "-")}-${path.basename(file)}`)
    fs.mkdirSync(path.dirname(bin), { recursive: true })
    try {
      fs.renameSync(file, bin)
    } catch {
      // Başka bir sürücüye taşınamaz; önce kopyalanır, kopya tamamsa silinir.
      fs.cpSync(file, bin, { recursive: true })
      fs.rmSync(file, { recursive: true })
    }
    return { cop: bin }
  }
  throw new FileError("Bilinmeyen işlem.")
}

function ripgrep() {
  const base = path.join(Global.Path.bin, "ripgrep")
  const found = fs.existsSync(base) ? fs.readdirSync(base).map((name) => path.join(base, name, process.platform === "win32" ? "rg.exe" : "rg")).find((file) => fs.existsSync(file)) : undefined
  return found ?? "rg"
}

export interface Match {
  readonly dosya: string
  readonly satir: number
  readonly sutun: number
  readonly uzunluk: number
  readonly metin: string
}

const MAX_MATCHES = 1000

/** Proje içinde metin arar. .gitignore'a uyar; en çok 1000 sonuç döndürür. */
export function search(root: string, query: string, options: { readonly regex: boolean; readonly buyuk: boolean; readonly kelime: boolean; readonly glob: string }) {
  if (!root || !fs.existsSync(root)) throw new FileError("Önce bir proje klasörü seçin.")
  if (!query) return Promise.resolve({ sonuc: [] as Match[], kesildi: false })
  const args = ["--json", "--hidden", "--glob", "!.git", "--max-columns", "2000", "--max-filesize", "5M"]
  if (!options.regex) args.push("--fixed-strings")
  if (!options.buyuk) args.push("--ignore-case")
  if (options.kelime) args.push("--word-regexp")
  for (const glob of options.glob.split(",").map((item) => item.trim()).filter(Boolean)) args.push("--glob", glob)
  args.push("--regexp", query, "./")
  return new Promise<{ sonuc: Match[]; kesildi: boolean }>((resolve, reject) => {
    const child = spawn(ripgrep(), args, { cwd: root, windowsHide: true })
    const sonuc: Match[] = []
    let rest = ""
    let errors = ""
    let kesildi = false
    const timer = setTimeout(() => ((kesildi = true), child.kill()), 20_000)
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => {
      const lines = (rest + chunk).split("\n")
      rest = lines.pop() ?? ""
      for (const line of lines) {
        const item = JSON.parse(line)
        if (item.type !== "match" || item.data.path.text === undefined || item.data.lines.text === undefined) continue
        const text: string = item.data.lines.text.replace(/\r?\n$/, "")
        const bytes = Buffer.from(text)
        for (const hit of item.data.submatches) {
          if (sonuc.length >= MAX_MATCHES) {
            kesildi = true
            child.kill()
            return
          }
          // rg bayt konumu verir; düzenleyici karakter konumu ister.
          const start = bytes.subarray(0, hit.start).toString().length
          sonuc.push({
            dosya: item.data.path.text.replace(/^\.[\\/]/, "").replace(/\\/g, "/"),
            satir: item.data.line_number, sutun: start + 1, uzunluk: bytes.subarray(hit.start, hit.end).toString().length, metin: text.slice(0, 400),
          })
        }
      }
    })
    child.stderr.on("data", (chunk) => (errors = (errors + chunk).slice(-1000)))
    child.once("error", (error) => (clearTimeout(timer), reject(new FileError(`Arama aracı çalışmadı: ${error.message}`))))
    child.once("close", (code) => {
      clearTimeout(timer)
      if (code === 2 && sonuc.length === 0 && !kesildi) return reject(new FileError(`Arama ifadesi hatalı: ${errors.trim().split("\n").at(-1) ?? ""}`))
      resolve({ sonuc, kesildi })
    })
  })
}

const git = (root: string, args: string[], input?: string) =>
  new Promise<Buffer>((resolve, reject) => {
    const child = execFile("git", ["-c", "core.quotepath=false", ...args], { cwd: root, windowsHide: true, encoding: "buffer", maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }, (error, stdout, stderr) =>
      error
        ? reject(new FileError((error as NodeJS.ErrnoException).code === "ENOENT" ? "Git bulunamadı." : stderr.toString("utf8").trim() || stdout.toString("utf8").trim() || error.message))
        : resolve(stdout),
    )
    if (input !== undefined) child.stdin?.end(input)
  })

/** Fark görünümünün sol tarafı: dosyanın son commit'teki hali. */
export async function committed(root: string, relative: string) {
  inside(root, relative)
  try {
    return { metin: decode(await git(root, ["show", `HEAD:./${relative.replace(/\\/g, "/")}`])).text }
  } catch {
    return { metin: "" }
  }
}

export async function gitState(root: string) {
  if (!root || !fs.existsSync(root)) throw new FileError("Önce bir proje klasörü seçin.")
  const output = await git(root, ["status", "--porcelain=v1", "-z", "--branch", "--untracked-files=all", "--no-renames", "--", "."]).then(
    (value) => value.toString("utf8"),
    (error: Error) => {
      if (/not a git repository/i.test(error.message)) return
      throw error
    },
  )
  if (output === undefined) return { depo: false, dal: "", dosyalar: [] }
  const prefix = (await git(root, ["rev-parse", "--show-prefix"])).toString("utf8").trim()
  const lines = output.split("\0").filter(Boolean)
  const head = lines[0]?.startsWith("## ") ? lines.shift()!.slice(3) : ""
  return {
    depo: true,
    dal: head.replace(/^No commits yet on /, "").split("...")[0]!,
    dosyalar: lines.slice(0, 2000).map((line) => {
      const code = line.slice(0, 2)
      const file = line.slice(3)
      return { dosya: prefix && file.startsWith(prefix) ? file.slice(prefix.length) : file, durum: code === "??" || code.includes("A") ? "yeni" : code.includes("D") ? "silindi" : code.includes("U") ? "catisma" : "degisti" }
    }),
  }
}

/** Yalnızca seçilen dosyaları commit eder; önceden hazırlanmış başka dosyalar commit'e karışmaz. */
const DAL = "otomasyon/testler"
/**
 * Otomatik commit'ler ana dallara düşmesin: uzak deposu olan projede böyle bir daldaysa yerel yeni bir dala geçer.
 * Dal her zaman bulunulan commit'ten açılır, bu yüzden hiçbir dosya değişmez.
 */
export async function testBranch(root: string) {
  const text = async (...args: string[]) => (await git(root, args)).toString("utf8").trim()
  const current = await text("branch", "--show-current")
  if (!/^(main|master|dev|develop|development|test|uat|prod|production|release.*)$/i.test(current) || !(await text("remote"))) return
  const names = (await text("branch", "--format=%(refname:short)", "--list", `${DAL}*`)).split(/\r?\n/)
  let name = DAL
  for (let i = 2; names.includes(name); i++) name = `${DAL}-${i}`
  await git(root, ["switch", "-q", "-c", name])
  return { once: current, dal: name }
}

export const init = (root: string) => git(root, ["init", "-q", "-b", "main"])

export async function commit(root: string, files: readonly string[], message: string) {
  if (!message.trim()) throw new FileError("Commit mesajı yazın.")
  if (files.length === 0) throw new FileError("En az bir dosya seçin.")
  for (const file of files) inside(root, file)
  const list = files.join("\0")
  await git(root, ["add", "--all", "--pathspec-from-file=-", "--pathspec-file-nul"], list)
  await git(root, ["commit", "--only", "-m", message, "--pathspec-from-file=-", "--pathspec-file-nul"], list)
  return { commit: (await git(root, ["log", "-1", "--format=%h %s"])).toString("utf8").trim() }
}

/** Dosyayı son commit'e döndürür. Şimdiki hali veri/cop altına yedeklenir. */
export async function restore(root: string, relative: string) {
  const file = inside(root, relative)
  const { dosyalar } = await gitState(root)
  const state = dosyalar.find((item) => item.dosya === relative)
  if (!state) throw new FileError("Bu dosyada değişiklik yok.")
  if (state.durum === "yeni") return change(root, "sil", relative, "")
  let cop: string | undefined
  if (fs.existsSync(file)) {
    cop = path.join(Settings.root(), "cop", `${new Date().toISOString().replace(/[:.]/g, "-")}-${path.basename(file)}`)
    fs.mkdirSync(path.dirname(cop), { recursive: true })
    fs.copyFileSync(file, cop)
  }
  await git(root, ["checkout", "HEAD", "--", relative])
  return { cop }
}
