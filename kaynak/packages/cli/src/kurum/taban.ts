export * as Taban from "./taban"

import { Kit } from "@opencode/core/kurum/kit"
import { Settings } from "@opencode/util/kurum/settings"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

/**
 * Bir sayfa yazılmaya başlamadan önce `src/test` klasörünün kopyası alınır. Böylece:
 *   - takılan sayfanın yarım ya da derlenmeyen dosyaları kenara konur, öteki sayfalar çalışmayı sürdürür;
 *   - yeniden denenince ya da program kapanıp açılınca o dosyalar kaldığı yerden kullanılır;
 *   - yalnızca ajanın bu adımda yazdığı dosyalar commit edilir ya da kenara konur; o sırada sizin düzenlediğiniz dosyaya
 *     dokunulmaz.
 */

const KOK = "src/test"
/** Ajan metin dosyası yazar; büyük test verisi kopyalanmaz. */
const SINIR = 2 * 1024 * 1024

interface Kayit {
  readonly sayfa: string
  /** Adım başlamadan önce de değişmiş duran, kullanıcıya ait dosyalar. */
  readonly kirli: readonly string[]
  /** Ajanın bu adımda yazdığı dosyalar (proje köküne göre) ve bıraktığı içeriğin özeti: sonradan siz değiştirdiyseniz anlaşılır. */
  readonly yazilan: Record<string, string>
  /** Kurulumun eklediği dosyalar (pom.xml gibi, `src/test` dışında da olabilir). */
  readonly kurulum: readonly string[]
  readonly dosyalar: Record<string, { readonly boyut: number; readonly zaman: number }>
}

const klasor = (p: Kit.Proje) => path.join(Settings.root(), "otomasyon", Kit.kisa(p.test), "taban")
const kayitDosyasi = (p: Kit.Proje) => path.join(klasor(p), "taban.json")
const takilanlar = (p: Kit.Proje) => path.join(p.test, "otomasyon", "takilan")
const ozet = (file: string) => (fs.existsSync(file) ? createHash("sha256").update(fs.readFileSync(file)).digest("hex") : "")

function gez(root: string, folder = root, out: string[] = []) {
  if (!fs.existsSync(folder)) return out
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name)
    if (entry.isDirectory()) gez(root, full, out)
    else if (entry.isFile()) out.push(path.relative(root, full).replace(/\\/g, "/"))
  }
  return out
}
function kopyala(from: string, to: string) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to)
}

function kayit(p: Kit.Proje): Kayit | undefined {
  try {
    return JSON.parse(fs.readFileSync(kayitDosyasi(p), "utf8")) as Kayit
  } catch {
    return
  }
}

/** Başlamış ama bitmemiş adım: program kapanmış ya da kullanıcı durdurmuştur. */
export const acik = (p: Kit.Proje) => {
  const found = kayit(p)
  return found?.sayfa ? found : undefined
}

/** Kopyayı bugünkü hale getirir; yalnızca değişen dosyalar yeniden kopyalanır. */
export function al(p: Kit.Proje, sayfa: string, kirli: Iterable<string>) {
  const source = path.join(p.test, KOK)
  const target = path.join(klasor(p), KOK)
  const before = kayit(p)?.dosyalar ?? {}
  const dosyalar: Record<string, { boyut: number; zaman: number }> = {}
  for (const name of gez(source)) {
    const stat = fs.statSync(path.join(source, name))
    dosyalar[name] = { boyut: stat.size, zaman: stat.mtimeMs }
    if (stat.size > SINIR || (before[name]?.boyut === stat.size && before[name]?.zaman === stat.mtimeMs && fs.existsSync(path.join(target, name)))) continue
    kopyala(path.join(source, name), path.join(target, name))
  }
  for (const name of gez(target)) if (!dosyalar[name]) fs.rmSync(path.join(target, name), { force: true })
  Settings.writeAtomic(kayitDosyasi(p), JSON.stringify({ sayfa, kirli: [...kirli], yazilan: {}, kurulum: [], dosyalar } satisfies Kayit))
}

/** Adım bitti; kopya bir sonraki adım için durur. */
export function kapat(p: Kit.Proje) {
  const found = kayit(p)
  if (found) Settings.writeAtomic(kayitDosyasi(p), JSON.stringify({ ...found, sayfa: "", kirli: [], yazilan: {}, kurulum: [] }))
}

/** Ajan bir dosya yazdı; program kapansa da hangi dosyanın kimin olduğu bilinsin diye hemen kaydedilir. */
export function yazildi(p: Kit.Proje, files: readonly string[]) {
  const found = acik(p)
  const names = files.map((file) => path.relative(p.test, path.resolve(p.test, file)).replace(/\\/g, "/")).filter((file) => file.startsWith(`${KOK}/`))
  if (found && names.length) Settings.writeAtomic(kayitDosyasi(p), JSON.stringify({ ...found, yazilan: { ...found.yazilan, ...Object.fromEntries(names.map((file) => [file, ozet(path.join(p.test, file))])) } }))
}
/** Kurulumun eklediği dosyalar; açılış testi birkaç denemede geçse de ilk commit'e girerler. */
export function kuruldu(p: Kit.Proje, files: readonly string[]) {
  const found = acik(p)
  if (found && files.length) Settings.writeAtomic(kayitDosyasi(p), JSON.stringify({ ...found, kurulum: [...new Set([...found.kurulum, ...files.map((file) => file.replace(/ \(\d+ satır\)$/, "").replace(/\\/g, "/"))])] }))
}

/** Ajanın yazdığı ama sonra sizin düzenlediğiniz dosyalar; yerlerinden oynatılmaz. */
export const elleDegisen = (p: Kit.Proje) => Object.entries(acik(p)?.yazilan ?? {}).filter(([file, hash]) => ozet(path.join(p.test, file)) !== hash).map(([file]) => file)

/** Ajanın bu adımda gerçekten değiştirdiği dosyalar (proje köküne göre). */
export function degisen(p: Kit.Proje): string[] {
  const found = kayit(p)
  if (!found) return []
  const source = path.join(p.test, KOK)
  const target = path.join(klasor(p), KOK)
  const same = (name: string) => {
    const base = found.dosyalar[name]
    const file = path.join(source, name)
    if (!base || !fs.existsSync(file)) return !base && !fs.existsSync(file)
    const stat = fs.statSync(file)
    if (stat.size === base.boyut && stat.mtimeMs === base.zaman) return true
    return stat.size === base.boyut && fs.existsSync(path.join(target, name)) && fs.readFileSync(file).equals(fs.readFileSync(path.join(target, name)))
  }
  return Object.keys(found.yazilan ?? {}).filter((file) => !same(file.slice(KOK.length + 1)))
}

/**
 * Bu adımda yazılanları `otomasyon/takilan/<sayfa>` altına taşır ve projeyi adımdan önceki haline döndürür. Sonradan sizin
 * düzenlediğiniz ve eski hali saklanmayan (çok büyük) dosya yerinde kalır.
 */
export function kenaraAl(p: Kit.Proje, sayfa: string) {
  const mine = new Set(elleDegisen(p))
  const before = kayit(p)?.dosyalar ?? {}
  const files = degisen(p).filter((file) => !mine.has(file) && (!before[file.slice(KOK.length + 1)] || (before[file.slice(KOK.length + 1)]!.boyut <= SINIR && fs.existsSync(path.join(klasor(p), file)))))
  if (files.length === 0) return files
  const aside = path.join(takilanlar(p), sayfa)
  fs.rmSync(aside, { recursive: true, force: true })
  const temel: Record<string, string> = {}
  for (const file of files) {
    const current = path.join(p.test, file)
    const base = path.join(klasor(p), file)
    temel[file] = ozet(base)
    if (fs.existsSync(current)) kopyala(current, path.join(aside, file))
    if (fs.existsSync(base)) kopyala(base, current)
    else fs.rmSync(current, { force: true })
  }
  Settings.writeAtomic(path.join(aside, "temel.json"), JSON.stringify(temel, null, 2))
  return files
}

/** Kenara konan dosyaları geri getirir. Bu arada başka bir sayfanın değiştirdiği ortak dosyaya dokunmaz, adını bildirir. */
export function geriKoy(p: Kit.Proje, sayfa: string) {
  const aside = path.join(takilanlar(p), sayfa)
  const konan: string[] = []
  const atlanan: string[] = []
  if (!fs.existsSync(path.join(aside, "temel.json"))) return { konan, atlanan }
  const temel = JSON.parse(fs.readFileSync(path.join(aside, "temel.json"), "utf8")) as Record<string, string>
  for (const [file, base] of Object.entries(temel)) {
    const saved = path.join(aside, file)
    if (!fs.existsSync(saved)) continue
    if (ozet(path.join(p.test, file)) !== base) {
      atlanan.push(file)
      continue
    }
    kopyala(saved, path.join(p.test, file))
    konan.push(file)
  }
  yazildi(p, konan)
  // Yerine konan dosya bir daha konmaz; yalnızca atlananlar ajanın bakması için kalır.
  if (atlanan.length === 0) fs.rmSync(aside, { recursive: true, force: true })
  else Settings.writeAtomic(path.join(aside, "temel.json"), JSON.stringify(Object.fromEntries(atlanan.map((file) => [file, temel[file]])), null, 2))
  return { konan, atlanan }
}

export const takilanSil = (p: Kit.Proje, sayfa: string) => fs.rmSync(path.join(takilanlar(p), sayfa), { recursive: true, force: true })
