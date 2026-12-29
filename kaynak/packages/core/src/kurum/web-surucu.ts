export * as WebSurucu from "./web-surucu.js"

import { Settings } from "@opencode/util/kurum/settings"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

/**
 * Testlerin tarayıcıyı açtığı sürücü (msedgedriver.exe, chromedriver.exe). Tarayıcıyla aynı ana sürümde olmalıdır ve
 * kurumda internetten indirilemez; bu yüzden bilgisayarda aranır. Sürüm, dosya çalıştırılmadan bilgisinden okunur.
 */

export type Tarayici = "edge" | "chrome"
export interface Bulunan {
  readonly yol: string
  readonly surum: string
  /** Yalnızca kurulu araçların durduğu bir yerdeyse kendiliğinden kullanılır; İndirilenler'deki dosya önce size gösterilir. */
  readonly kurulu: boolean
}

export const dosyaAdi = (tarayici: Tarayici) => (tarayici === "edge" ? "msedgedriver.exe" : "chromedriver.exe")
/** Sürücüyü elle koymak için önerilen klasör. */
export const klasor = () => path.join(Settings.root(), "surucu")
const ana = (surum: string) => surum.split(".")[0] ?? ""

export function tarayiciSurumu(tarayici: Tarayici): string | undefined {
  const place = tarayici === "edge" ? "Microsoft\\Edge\\Application" : "Google\\Chrome\\Application"
  return [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .flatMap((root) => {
      try {
        return root ? fs.readdirSync(path.join(root, place)).filter((name) => /^\d+(\.\d+){3}$/.test(name)) : []
      } catch {
        return []
      }
    })
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .at(-1)
}

/** Windows dosya bilgisindeki "FileVersion". */
export function dosyaSurumu(file: string): string {
  try {
    const bytes = fs.readFileSync(file)
    const at = bytes.lastIndexOf(Buffer.from("FileVersion", "utf16le"))
    return at < 0 ? "" : (/^\0*(\d+(?:\.\d+){1,3})/.exec(bytes.subarray(at + 22, at + 120).toString("utf16le"))?.[1] ?? "")
  } catch {
    return ""
  }
}

/** Klasörde ve alt klasörlerinde sürücüyü arar; büyük klasörlerde takılmaz. */
function gez(root: string, name: string, depth: number, budget: { kalan: number }, out: string[]) {
  if (budget.kalan-- <= 0) return
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name.toLowerCase() === name) out.push(path.join(root, entry.name))
    else if (depth > 0 && entry.isDirectory() && !/^(node_modules|\.git|\$|Windows$|ProgramData$)/i.test(entry.name)) gez(path.join(root, entry.name), name, depth - 1, budget, out)
  }
}

const bellek = new Map<Tarayici, { readonly zaman: number; readonly liste: readonly Bulunan[] }>()
/** Bulunan sürücüler; tarayıcıyla uyan ve kurulu olan başta. */
export function ara(tarayici: Tarayici, taze = false): readonly Bulunan[] {
  const known = bellek.get(tarayici)
  if (!taze && known && Date.now() - known.zaman < 5 * 60_000) return known.liste
  const name = dosyaAdi(tarayici)
  const home = os.homedir()
  const drive = process.env.SystemDrive ? `${process.env.SystemDrive}\\` : "C:\\"
  const tools = (() => {
    try {
      return fs.readdirSync(drive).filter((item) => /driver|selenium|^tools?$|^ara[cç]lar$/i.test(item)).map((item) => path.join(drive, item))
    } catch {
      return []
    }
  })()
  const collect = (places: readonly string[], depth: number, limit: number) => {
    const out: string[] = []
    const budget = { kalan: limit }
    for (const place of places) gez(place, name, depth, budget, out)
    return out
  }
  const installed = [
    ...collect([klasor()], 1, 20),
    ...collect((process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(Boolean), 0, 200),
    ...collect(tools, 3, 300),
    ...collect([path.join(home, ".cache", "selenium", name.replace(".exe", ""))], 3, 60),
  ]
  const downloads = [...new Set([home, process.env.OneDrive, process.env.OneDriveCommercial].filter((item) => item !== undefined))].flatMap((root) => ["Downloads", "Desktop"].map((item) => path.join(root, item)))
  const found = [...new Set([...installed, ...collect(downloads, 2, 300)])].map((yol) => ({ yol, surum: dosyaSurumu(yol), kurulu: installed.includes(yol) }))
  const wanted = ana(tarayiciSurumu(tarayici) ?? "")
  const score = (item: Bulunan) => (ana(item.surum) === wanted ? 2 : 0) + (item.kurulu ? 1 : 0)
  const liste = found.sort((a, b) => score(b) - score(a) || b.surum.localeCompare(a.surum, undefined, { numeric: true }))
  bellek.set(tarayici, { zaman: Date.now(), liste })
  return liste
}

export const uyuyor = (surum: string, tarayici: Tarayici) => surum !== "" && ana(surum) === ana(tarayiciSurumu(tarayici) ?? "")
/** Ayar boşken koşuya kendiliğinden verilecek sürücü. */
export const kendiliginden = (tarayici: Tarayici) => ara(tarayici).find((item) => item.kurulu && uyuyor(item.surum, tarayici))

/** Durumun tek cümlelik anlatımı: ekranda, sohbette ve sistem durumunda aynıdır. */
export function anlat(tarayici: Tarayici, secilen: string) {
  const browser = tarayici === "edge" ? "Edge" : "Chrome"
  const version = tarayiciSurumu(tarayici)
  if (!version) return { tamam: false, metin: `${browser} bu bilgisayarda bulunamadı` }
  const wanted = `${browser} ${ana(version)}`
  if (secilen) {
    if (!fs.existsSync(secilen)) return { tamam: false, metin: `Seçilen sürücü artık yok: ${secilen}` }
    const own = dosyaSurumu(secilen)
    // Sürüm bilgisi okunamayan dosya suçlanmaz; uymuyorsa ilk koşu söyler.
    return own && !uyuyor(own, tarayici) ? { tamam: false, metin: `Seçilen sürücü ${ana(own)} sürümü, ${wanted} ile çalışmaz: ${secilen}` } : { tamam: true, metin: `${secilen}${own ? ` (${wanted} ile uyuyor)` : ""}` }
  }
  const auto = kendiliginden(tarayici)
  if (auto) return { tamam: true, metin: `${auto.yol} (${wanted} ile uyuyor, kendiliğinden kullanılır)` }
  const other = ara(tarayici)[0]
  if (other && uyuyor(other.surum, tarayici)) return { tamam: false, aday: other.yol, metin: `${wanted} ile uyan bir sürücü var ama İndirilenler ya da masaüstünde: ${other.yol}. Kullanılması için seçilmesi gerekir` }
  return { tamam: false, metin: `${wanted} için ${dosyaAdi(tarayici)} bulunamadı${other ? ` (bulunan ${other.yol} sürümü ${ana(other.surum) || "okunamadı"})` : ""}. Aynı ana sürümdeki dosyayı ${klasor()} klasörüne koymak yeterli` }
}
