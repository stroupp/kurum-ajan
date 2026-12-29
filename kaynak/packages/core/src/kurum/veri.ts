export * as Veri from "./veri.js"

import { Egress } from "@opencode/util/kurum/egress"
import { Keys } from "@opencode/util/kurum/keys"
import { Settings } from "@opencode/util/kurum/settings"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Kit } from "./kit.js"

/**
 * Test veritabanlarını salt okunur okuma. Sorguyu uygulama kurar: tablo ve kolon adları denetlenir, değerler bağlanır,
 * serbest SQL çalıştırılmaz. Okuyan program (HealDbProbe.java) bilgisayardaki JDK ve JDBC sürücüsüyle çalışır ve her
 * sorguyu geri alınan salt okunur bir işlemde yapar. Asıl sınır yine de yalnızca SELECT yetkisi olan bir kullanıcıdır.
 */

export interface Kaynak {
  /** Ajanın ve testlerin kullandığı kısa ad. */
  readonly ad: string
  /** tnsnames.ora adı, `sunucu:1521/servis` ya da `jdbc:` ile başlayan adres. */
  readonly adres: string
  readonly sema: string
  readonly kullanici: string
}
export interface Ayar {
  readonly tns: string
  readonly surucu: string
  readonly java: string
  readonly kaynaklar: readonly Kaynak[]
}

export class VeriError extends Error {}

const file = () => path.join(Settings.directory(), "veritabani.json")
export function oku(): Ayar {
  let value: Partial<Ayar> = {}
  try {
    value = JSON.parse(fs.readFileSync(file(), "utf8")) as Partial<Ayar>
  } catch {
    // Henüz kaydedilmemiş.
  }
  return { tns: value.tns ?? "", surucu: value.surucu ?? "", java: value.java ?? "", kaynaklar: Array.isArray(value.kaynaklar) ? value.kaynaklar : [] }
}
const yaz = (value: Ayar) => Settings.writeAtomic(file(), JSON.stringify(value, null, 2) + "\n")

/** Aynı veritabanı ve kullanıcı birden fazla kaynakta geçerse parola bir kez girilir. */
export const parolaAdi = (k: Pick<Kaynak, "adres" | "kullanici">) =>
  `veritabani-${createHash("sha256").update(`${k.adres.toUpperCase()}|${k.kullanici.toUpperCase()}`).digest("hex").slice(0, 12)}`

/** Parolanın hangi hesaba ait olduğu; parola istenirken yazar. */
export const hesap = (k: Pick<Kaynak, "adres" | "kullanici">) => `${k.kullanici} · ${k.adres}`

export function kaynak(ad: string): Kaynak {
  const list = oku().kaynaklar
  const found = list.find((item) => item.ad === ad.trim().toLowerCase())
  if (!found) throw new VeriError(`"${ad}" adlı veritabanı yok. Tanımlı olanlar: ${list.map((item) => item.ad).join(", ") || "yok (Ayarlar, Veritabanı)"}`)
  return found
}

// ---- adres ----

/** tnsnames.ora: ad (alan adı olmadan, büyük harf) ve "(DESCRIPTION=...)" metni. */
export function tnsOku(target: string): Map<string, string> {
  const found = new Map<string, string>()
  const place = fs.existsSync(target) && fs.statSync(target).isDirectory() ? path.join(target, "tnsnames.ora") : target
  if (!target || !fs.existsSync(place)) return found
  const text = fs.readFileSync(place, "latin1").replace(/^\s*#.*$/gm, "")
  let depth = 0
  let start = 0
  let names: string[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "=" && depth === 0) {
      names = text.slice(start, i).split(",").map((name) => name.trim().split(".")[0]!.toUpperCase()).filter(Boolean)
      start = i + 1
    } else if (text[i] === "(") depth++
    else if (text[i] === ")" && --depth === 0) {
      const body = text.slice(text.indexOf("(", start), i + 1).replace(/\s+/g, "")
      for (const name of names) found.set(name, body)
      start = i + 1
    }
  }
  return found
}

export function jdbc(k: Kaynak, ayar = oku()): string {
  const adres = k.adres.trim()
  if (/^jdbc:/i.test(adres)) {
    if (/^jdbc:oracle:thin:[^@(]+@/i.test(adres)) throw new VeriError("Adreste kullanıcı ve parola olmasın; alanlarına yazın.")
    if (/^jdbc:(oracle:thin|h2):/i.test(adres)) return adres
    throw new VeriError("Bu sürüm yalnızca Oracle veritabanlarını okur (jdbc:oracle:thin:...).")
  }
  const plain = /^([\w.-]+):(\d+)([/:])([\w.$-]+)$/.exec(adres)
  if (plain) return `jdbc:oracle:thin:@${plain[3] === "/" ? "//" : ""}${plain[1]}:${plain[2]}${plain[3]}${plain[4]}`
  const found = tnsOku(ayar.tns).get(adres.split(".")[0]!.toUpperCase())
  if (!found) throw new VeriError(ayar.tns ? `"${adres}" tnsnames.ora içinde yok. sunucu:1521/servis biçiminde de yazabilirsiniz.` : `"${adres}" bir tnsnames.ora adı; dosyanın yolunu yazın ya da adresi sunucu:1521/servis biçiminde girin.`)
  return `jdbc:oracle:thin:@${found}`
}

/** Adreste geçen bütün sunucular; yedekli adreste (`a:1521,b:1521/servis`) hepsi denetlenir. */
export function sunucular(url: string): string[] {
  if (/^jdbc:h2:(?!tcp|ssl)/i.test(url)) return []
  const named = [...url.matchAll(/\(\s*HOST\s*=\s*([^)\s]+)\s*\)/gi)].map((match) => match[1]!)
  if (named.length) return named
  const place = /^jdbc:h2:(?:tcp|ssl):\/\/([^/]+)/i.exec(url)?.[1] ?? /@(?:tcps?:)?(?:\/\/)?([^/()]+)/i.exec(url)?.[1] ?? ""
  return place.split(",").map((item) => item.trim().replace(/:\d+(?::[\w.$-]+)?$/, "")).filter(Boolean)
}

/** Yalnızca test ortamı okunur; adı üretim ya da UAT'ye benzeyen veritabanı ayrıca sorulur. */
const URETIM = /(?:^|[^a-zçğıöşü])(?:pre)?(?:prod|prd|uat|canl[iı]|live)(?:db|ora)?(?![a-zçğıöşü])|(?:prod|prd|uat)(?![a-zçğıöşü])/i
export class UretimError extends VeriError {}

/** Kaydetmeden önce: biçim, iç ağ ve ortam denetimi. */
export async function denetle(k: Kaynak, ayar: Ayar, eminim: boolean) {
  if (!/^[a-z][a-z0-9-]{0,30}$/.test(k.ad)) throw new VeriError("Ad küçük harfle başlamalı; yalnızca küçük harf, rakam ve tire içerebilir. Örneğin: limit")
  if (!/^[A-Za-z0-9_$#]+$/.test(k.sema)) throw new VeriError("Şema adı yalnızca harf, rakam ve _ içerebilir.")
  if (!k.kullanici.trim()) throw new VeriError("Veritabanı kullanıcısını yazın.")
  const url = jdbc(k, ayar)
  const hosts = sunucular(url)
  if (hosts.length === 0 && !/^jdbc:h2:/i.test(url)) throw new VeriError("Adresten sunucu adı okunamadı.")
  for (const host of hosts) await Egress.resolveAllowed(host)
  const suspect = [k.adres, ...hosts, k.sema].find((name) => URETIM.test(name.replace(/^jdbc:\w+:/i, "")))
  if (suspect && !eminim) throw new UretimError(`"${suspect}" üretim ya da UAT ortamına benziyor. Buraya yalnızca test veritabanı eklenmeli.`)
}

/** `parolaSonra`: sohbetten eklenen veritabanının parolasını kullanıcı ayrıca, korumalı alana yazar. */
export async function kaydet(k: Kaynak, eski: string | undefined, parola: string | undefined, eminim: boolean, parolaSonra = false) {
  const ayar = oku()
  const next: Kaynak = { ad: k.ad.trim().toLowerCase(), adres: k.adres.trim(), sema: k.sema.trim(), kullanici: k.kullanici.trim() }
  await denetle(next, ayar, eminim)
  if (next.ad !== eski && ayar.kaynaklar.some((item) => item.ad === next.ad)) throw new VeriError(`"${next.ad}" adı zaten kullanılıyor.`)
  if (parola) await Keys.set(parolaAdi(next), parola)
  if (!parolaSonra && !Keys.has(parolaAdi(next))) throw new VeriError("Veritabanı parolasını yazın.")
  const at = ayar.kaynaklar.findIndex((item) => item.ad === (eski ?? next.ad))
  yaz({ ...ayar, kaynaklar: at < 0 ? [...ayar.kaynaklar, next] : ayar.kaynaklar.map((item, index) => (index === at ? next : item)) })
  if (eski && eski !== next.ad) projelerde(eski, next.ad)
}

/** Adı değişen ya da silinen veritabanı test projelerinin seçiminde de değişir: eski ad sonradan başka bir veritabanını açmasın. */
function projelerde(ad: string, yeni?: string) {
  for (const p of Kit.projeler()) if (p.kaynaklar.includes(ad)) Kit.kaydet({ ...p, kaynaklar: p.kaynaklar.flatMap((item) => (item !== ad ? [item] : yeni ? [yeni] : [])) })
}

export const parolaVar = (k: Kaynak) => Keys.has(parolaAdi(k))

export async function sil(ad: string) {
  const ayar = oku()
  const gone = ayar.kaynaklar.find((item) => item.ad === ad)
  const kaynaklar = ayar.kaynaklar.filter((item) => item.ad !== ad)
  yaz({ ...ayar, kaynaklar })
  projelerde(ad)
  if (gone && !kaynaklar.some((item) => parolaAdi(item) === parolaAdi(gone))) await Keys.set(parolaAdi(gone), undefined)
}

export function genelKaydet(input: Pick<Ayar, "tns" | "surucu" | "java">) {
  for (const [label, target] of [["tnsnames.ora", input.tns], ["JDBC sürücüsü", input.surucu], ["Java klasörü", input.java]] as const)
    if (target && !fs.existsSync(target)) throw new VeriError(`${label} bulunamadı: ${target}`)
  yaz({ ...oku(), tns: input.tns, surucu: input.surucu, java: input.java })
}

// ---- sürücü ve Java ----

function mavenDepolari() {
  const out: string[] = []
  const add = (folder: string | undefined) => {
    if (folder && fs.existsSync(folder) && !out.includes(folder)) out.push(folder)
  }
  for (const root of [path.join(os.homedir(), ".m2"), ...[process.env.M2_HOME, process.env.MAVEN_HOME].filter((item) => item !== undefined).map((item) => path.join(item, "conf"))]) {
    const settings = path.join(root, "settings.xml")
    if (!fs.existsSync(settings)) continue
    const named = /<localRepository>\s*([^<]+?)\s*<\/localRepository>/.exec(fs.readFileSync(settings, "utf8").replace(/<!--[\s\S]*?-->/g, ""))?.[1]
    add(named?.replace(/\$\{user\.home\}/g, os.homedir()).replace(/\$\{env\.(\w+)\}/g, (all, name: string) => process.env[name] ?? all))
  }
  add(process.env.M2_REPO)
  add(path.join(os.homedir(), ".m2", "repository"))
  return out
}

/** JDBC sürücüsü: ayardaki dosya, yoksa Maven deposundaki ya da Oracle istemcisindeki en yeni sürüm. */
export function surucuBul(h2 = false): string {
  const given = oku().surucu
  if (given && !h2) return fs.existsSync(given) ? given : ""
  const pattern = h2 ? /^h2-[\d.]+\.jar$/ : /^ojdbc\d+(?:-[\d.]+)?\.jar$/
  const found: string[] = []
  const walk = (folder: string, depth: number) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory() && depth > 0) walk(path.join(folder, entry.name), depth - 1)
      else if (pattern.test(entry.name)) found.push(path.join(folder, entry.name))
    }
  }
  for (const depot of mavenDepolari()) walk(path.join(depot, "com", h2 ? "h2database" : "oracle"), 6)
  if (!h2 && process.env.ORACLE_HOME) walk(path.join(process.env.ORACLE_HOME, "jdbc", "lib"), 0)
  const version = (target: string) => (/-([\d.]+)\.jar$/.exec(target)?.[1] ?? "0").split(".").map(Number)
  return found.sort((a, b) => version(b).map((part, i) => part - (version(a)[i] ?? 0)).find((part) => part !== 0) ?? 0)[0] ?? ""
}
export const javaBul = () => oku().java || Kit.bulunan().java

// ---- okuma ----

function acikla(message: string) {
  const text = message.replace(/^(?:db-hatasi|izin-yok): /, "")
  const hint = /ORA-01017/.test(text) ? "Kullanıcı adı ya da parola yanlış."
    : /ORA-(12154|12514|12505)/.test(text) ? "Veritabanı adı ya da servis yanlış."
    : /ORA-(12170|12541|17002)|refused|timed? ?out|Unknown host|IO Error/i.test(text) ? "Sunucuya ulaşılamadı; VPN'i ve sunucu adını kontrol edin."
    : /ORA-28000/.test(text) ? "Hesap kilitli."
    : /ORA-28001/.test(text) ? "Parolanın süresi dolmuş."
    : /ORA-00942/.test(text) ? "Tablo yok ya da bu kullanıcının okuma yetkisi yok."
    : ""
  return hint ? `${hint} (${text})` : text
}

/** Programın çıktısındaki `HEAL-DB <tür> {...}` satırını okur. */
async function calistir(k: Kaynak, args: readonly string[], sinyal?: AbortSignal): Promise<string> {
  const ayar = oku()
  const url = jdbc(k, ayar)
  for (const host of sunucular(url)) await Egress.resolveAllowed(host)
  const h2 = /^jdbc:h2:/i.test(url)
  const jar = surucuBul(h2)
  if (!jar) throw new VeriError("JDBC sürücüsü (ojdbc jar) bulunamadı. Ayarlar, Veritabanı sayfasında dosyanın yolunu yazın.")
  const java = javaBul()
  if (!java) throw new VeriError("Java (JDK 17 ya da üstü) bulunamadı. Ayarlar, Veritabanı sayfasında klasörünü yazın.")
  const parola = await Keys.get(parolaAdi(k))
  if (!parola) throw new VeriError(`"${k.ad}" için parola kayıtlı değil. Ayarlar, Veritabanı sayfasından girin.`)
  const env: NodeJS.ProcessEnv = { ...process.env, HEAL_DB_ARGS: args.join("\u001f"), HEAL_DB_ALLOWED: "KAYNAK", HEAL_DB_DIALECT: h2 ? "h2" : "oracle", HEAL_DB_JDBC_URL: url, HEAL_DB_USER: k.kullanici, HEAL_DB_PASSWORD: parola }
  for (const name of Object.keys(env)) if (/^(OPENCODE_|KURUM_|JAVA_TOOL_OPTIONS$|_JAVA_OPTIONS$|JDK_JAVA_OPTIONS$)/i.test(name)) delete env[name]
  return new Promise((resolve, reject) => {
    const child = spawn(path.join(java, "bin", process.platform === "win32" ? "java.exe" : "java"), ["-cp", jar, path.join(Kit.klasor(), "tools", "db", "HealDbProbe.java")], { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
    let output = ""
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk))
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (output += chunk))
    const stop = () => child.kill()
    const timer = setTimeout(stop, 100_000)
    sinyal?.addEventListener("abort", stop, { once: true })
    child.once("error", (error) => reject(new VeriError(`Java çalıştırılamadı: ${error.message}`)))
    child.once("close", () => {
      clearTimeout(timer)
      sinyal?.removeEventListener("abort", stop)
      const failed = /HEAL-DB hata: ([^\r\n]*)/.exec(output)?.[1]
      if (failed) return reject(new VeriError(acikla(failed)))
      const found = /HEAL-DB (?:baglanti|tablolar|yapi|satirlar) ([^\r\n]*)/.exec(output)?.[1]
      if (found === undefined) return reject(new VeriError(sinyal?.aborted ? "Durduruldu." : `Veritabanı okunamadı: ${output.trim().split(/\r?\n/).slice(0, 3).join(" ").slice(0, 400) || "yanıt gelmedi"}`))
      resolve(found)
    })
  })
}

export async function dene(k: Kaynak, sinyal?: AbortSignal) {
  const answer = await calistir(k, ["check", `kaynak=KAYNAK.${k.sema}`], sinyal)
  const [, state, detail] = /^kaynak: (tamam|hata) (.*)$/.exec(answer) ?? []
  if (state !== "tamam") throw new VeriError(acikla(detail ?? answer))
  const [, millis, tables] = /(\d+) ms, tablo (\S+)/.exec(detail!) ?? []
  return { ms: Number(millis), tablo: tables === "?" ? undefined : Number(tables) }
}

export interface Tablo {
  readonly name: string
  readonly view: boolean
  readonly note: string
}
export const tablolar = async (k: Kaynak, metin: string, sinyal?: AbortSignal) =>
  JSON.parse(await calistir(k, ["tables", "KAYNAK", k.sema, metin], sinyal)) as { readonly tables: readonly Tablo[]; readonly cut: boolean }

export interface Kolon {
  readonly name: string
  readonly type: string
  readonly length: string
  readonly nullable: boolean
  /** P: birincil, R: yabancı, U: tekil anahtar. */
  readonly key: string
  readonly note: string
}
export const yapi = async (k: Kaynak, tablo: string, sinyal?: AbortSignal) =>
  (JSON.parse(await calistir(k, ["schema", "KAYNAK", k.sema, tablo.replace(/\s+/g, "").replace(new RegExp(`(^|,)${k.sema}\\.`, "gi"), "$1")], sinyal)) as { readonly tables: Record<string, { readonly columns: readonly Kolon[] }> }).tables

export interface Kosul {
  readonly column: string
  readonly op: string
  readonly value?: string
}
export async function satirlar(k: Kaynak, input: { readonly tablo: string; readonly kolonlar?: readonly string[]; readonly sira?: string; readonly kosullar?: readonly Kosul[]; readonly adet?: number }, sinyal?: AbortSignal) {
  const adet = Math.max(1, Math.min(200, Math.round(input.adet ?? 20)))
  const answer = await calistir(
    k,
    ["select", "KAYNAK", k.sema, input.tablo.trim().replace(new RegExp(`^${k.sema}\\.`, "i"), ""), String(adet), input.kolonlar?.length ? input.kolonlar.join(",") : "*", input.sira?.trim() || "-", ...(input.kosullar ?? []).flatMap((item) => [item.column, item.op, String(item.value ?? "")])],
    sinyal,
  )
  return { ...(JSON.parse(answer) as { readonly columns: readonly string[]; readonly rows: readonly (readonly (string | number | null)[])[] }), adet }
}

/** Testlerin `Database` sınıfının okuduğu ortam değişkenleri. */
export async function ortam(adlar: readonly string[]): Promise<Record<string, string>> {
  const ayar = oku()
  const env: Record<string, string> = {}
  for (const k of ayar.kaynaklar.filter((item) => adlar.includes(item.ad))) {
    const prefix = `HEAL_DB_${k.ad.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_`
    try {
      const url = jdbc(k, ayar)
      for (const host of sunucular(url)) await Egress.resolveAllowed(host)
      Object.assign(env, { [`${prefix}URL`]: url, [`${prefix}USER`]: k.kullanici, [`${prefix}PASSWORD`]: (await Keys.get(parolaAdi(k))) ?? "", [`${prefix}SCHEMA`]: k.sema })
      env.HEAL_DB_DRIVER_JAR ??= surucuBul(/^jdbc:h2:/i.test(url))
    } catch {
      // Adresi artık çözülemeyen ya da kurum ağında olmayan kaynak verilmez: test, eksik değişkeni adıyla söyler.
    }
  }
  return env
}
