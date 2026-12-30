export * as Otomasyon from "./otomasyon"

import { Eye } from "@opencode/core/kurum/eye"
import { Kit } from "@opencode/core/kurum/kit"
import { Servis } from "@opencode/core/kurum/servis"
import { kos } from "@opencode/core/kurum/test-tool"
import { Veri } from "@opencode/core/kurum/veri"
import { WebSurucu } from "@opencode/core/kurum/web-surucu"
import { Audit } from "@opencode/util/kurum/audit"
import { Egress } from "@opencode/util/kurum/egress"
import { Keys } from "@opencode/util/kurum/keys"
import { Settings } from "@opencode/util/kurum/settings"
import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { ProjectFiles } from "./files"
import { Haber } from "./haber"
import { Kurallar } from "./kurallar"
import { Rapor } from "./rapor"
import { Taban } from "./taban"
import { UiDepo } from "./ui-depo"

/**
 * Projeyi sayfa sayfa otomatize eden sürücü. Sırayı, koşuyu ve "bitti" kararını model değil bu kod verir:
 * her sayfa temiz bir sohbette yazılır, testi sürücü ayrıca kendisi koşar, geçmeyen sayfa tamam sayılmaz.
 * İlerleme test projesindeki `otomasyon/plan.json` dosyasındadır; yarıda kalan iş kaldığı sayfadan sürer.
 */

export type Seviye = "acilis" | "ana" | "kural"
const SEVIYE: Record<Seviye, number> = { acilis: 1, ana: 2, kural: 3 }
const SEVIYE_ADI: Record<Seviye, string> = { acilis: "açılış testi", ana: "ana akış testleri", kural: "iş kuralı testleri" }

interface Gecen {
  readonly seviye: Seviye
  readonly senaryo: number
  readonly zaman: string
  /** Senaryosu geçen iş kuralları. */
  readonly kurallar?: readonly string[]
}

/** Bir sayfa için harcanan süre (saniye) ve koşular; raporda ölçülmüş değer olarak gösterilir. */
interface Olcum {
  sure: number
  kosu: number
  kosuSure: number
  duzeltme: number
}

export interface Sayfa {
  readonly ad: string
  modul: string
  rota: string
  dosya: string
  tur?: string
  zorluk?: string
  parametreli?: boolean
  /** Adresi kullanıcı yazdı; sayfalar yeniden bulununca korunur. */
  rotaElle?: boolean
  /** Koddan bulunamadı, kullanıcı ekledi. */
  elle?: boolean
  secili: boolean
  id: { toplam: number; var: number; eklenebilir: number; elle: number }
  /** Testi yazılmış en ileri seviye; koşup geçtiği `test` alanındadır. */
  yazilan?: Seviye
  test: { lokal?: Gecen; ortam?: Gecen }
  engel?: { readonly tur: string; readonly neden: string; readonly mod: Kit.Mod; readonly zaman: string }
  /** Yeniden denenen sayfanın önceki engeli; ajana söylenir. */
  onceki?: { readonly tur: string; readonly neden: string }
  oturum?: string
  /** İş kuralları koddan okundu; okunamadıysa nedeni. */
  kuralOkuma?: { readonly zaman: string; readonly hata?: string; readonly sunucu?: boolean }
  /** Testi yazıldıktan sonra metni değişen ya da reddedilen kurallar; senaryoları yenilenir. */
  kuralDegisen?: string[]
  /** Teste çevrilemeyen onaylı kurallar. */
  kuralNot?: Record<string, { readonly tur: "product-bug" | "not-testable"; readonly neden: string; readonly zaman: string }>
  olcum?: Olcum
}

/** Biten bütün testlerin tek seferde koşulması. */
export interface Toplu {
  readonly zaman: string
  readonly mod: Kit.Mod
  readonly sayfa: number
  readonly senaryo: number
  readonly gecen: number
  /** Birlikte düşüp tek başına geçen senaryolar; geçmiş sayılmaz. */
  readonly kararsiz?: number
  readonly sure: number
  readonly dusen: readonly { readonly sayfa: string; readonly senaryo: string }[]
}
export interface Gece {
  readonly basla: string
  bitir?: string
  gecen: string[]
  takilan: string[]
  not?: string
}

export interface Plan {
  surum: 1
  yontem?: string
  yonlendirme?: "yol" | "hash"
  giris: Pick<Sayfa, "test" | "engel" | "oturum">
  sayfalar: Sayfa[]
  moduller: Record<string, UiDepo.Modul>
  toplu?: Toplu
  geceler?: Gece[]
  /** Kullanıcının durdurduğu gece penceresinin başlangıcı: program yeniden açılsa da o gece kendiliğinden sürmez. */
  durdurulan?: number
}

export class OtomasyonError extends Error {}

const planFile = (p: Kit.Proje) => path.join(p.test, "otomasyon", "plan.json")
const bos = (): Plan => ({ surum: 1, giris: { test: {} }, sayfalar: [], moduller: {} })
function planOku(p: Kit.Proje): Plan {
  if (!fs.existsSync(planFile(p))) return bos()
  try {
    return { ...bos(), ...(JSON.parse(fs.readFileSync(planFile(p), "utf8").replace(/^\uFEFF/, "")) as Plan) }
  } catch {
    // Bozuk planın üstüne yazmak ilerlemeyi siler.
    throw new OtomasyonError(`${planFile(p)} okunamadı. Dosyayı düzeltin ya da silip sayfaları yeniden bulun.`)
  }
}
/** Planı okuyup tek adımda değiştirir; kullanıcı ile sürücü aynı anda yazsa da birbirini ezmez. */
function planYaz(p: Kit.Proje, change: (plan: Plan) => void) {
  const plan = planOku(p)
  change(plan)
  Settings.writeAtomic(planFile(p), JSON.stringify(plan, null, 2) + "\n")
  return plan
}

/** Yeni adresle test baştan yazılır; eski adresle yazılmış olan başka bir sayfayı açar. */
function adresle(page: Sayfa, rota: string) {
  if (page.rota === rota) return
  page.rota = rota
  page.parametreli = rota.includes("/:")
  page.test = {}
  delete page.yazilan
  delete page.engel
  delete page.onceki
}

function adresOku(value: unknown) {
  const rota = text(value, 300)
  if (!/^\/[^\s"'<>\\#]*$/.test(rota)) throw new OtomasyonError('Adres "/" ile başlamalı; boşluk ve # içermemeli. Örneğin: /limitler/detay')
  return rota
}

/** Dosya adından sayfa adı: `src/pages/LimitDetailPage.tsx` için `limit-detail`. */
function sayfaAdi(dosya: string, taken: readonly string[]) {
  const parts = dosya.split("/")
  const base = parts.at(-1)!.replace(/\.\w+$/, "")
  const name = /^index$/i.test(base) ? (parts.at(-2) ?? base) : base
  const ascii = (name.replace(/(Page|Screen|View|Container)$/, "") || name).replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i")
  const slug = ascii.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sayfa"
  let result = slug
  for (let i = 2; result === "giris" || taken.includes(result); i++) result = `${slug}-${i}`
  return result
}

const now = () => new Date().toISOString()
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// ---- uygulamanın kendi API'si ----

const api = { adres: "", parola: "", model: (): { id: string; model: string } | undefined => undefined }
export function bagla(adres: string, parola: string, model: () => { id: string; model: string } | undefined) {
  Object.assign(api, { adres, parola, model })
  Kit.gecit.adres = `${adres}/api/kurum/kit-llm/chat/completions`
}
export async function cagir(method: string, yol: string, body?: unknown): Promise<any> {
  const response = await fetch(api.adres + yol, {
    method,
    headers: { authorization: `Basic ${Buffer.from(`opencode:${api.parola}`).toString("base64")}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`Uygulama içi istek başarısız (${response.status}): ${text.slice(0, 200)}`)
  return text ? JSON.parse(text) : undefined
}

// ---- sürücünün durumu ----

interface Surucu {
  proje: Kit.Proje
  /** Kullanıcı başlattı ve durdurmadı; ortam hazır olunca kendiliğinden sürer. */
  acik: boolean
  calisiyor: boolean
  adim: string
  sayfa?: string
  oturum?: string
  izin: boolean
  /** Neden durdu ya da neyi bekliyor. */
  not: string
  hata: boolean
  kontrol: AbortController
  gunluk: { zaman: string; metin: string }[]
  ui?: ChildProcess
  /** Proje yeni eklendi: test_kiti aracı ajana görünsün diye araçlar bir kez yenilenmeli. */
  yenile?: boolean
  /** Test-id eklenmesi onaylanan modüller; boş ad bütün modüllerdir. */
  ekle: string[]
  /** Kuralları yeniden okunacak sayfalar. */
  oku: string[]
  /** Modelin kurallarını okuyamadığı sayfalar ve deneme sayısı. */
  kuralDeneme: Map<string, number>
  /** Biten testlerin hepsini koşma isteği. */
  hepsi: boolean
  /** Projenin kendi dosyasında yazan ve henüz onaylamadığınız test komutu. */
  komut?: { readonly iz: string; readonly satirlar: readonly (readonly [string, string])[] }
  /** Geçici bir sorun yüzünden bekliyor. */
  bekleme?: { readonly neden: string; readonly bitis: number; readonly uyandir: () => void }
  /** Kendiliğinden başlayan çalışmanın penceresi (başlangıç ve bitiş anı). */
  gece?: { readonly basla: number; readonly bitir: number }
  /** Bu çalışmada en az bir koşu ortamla konuşabildi. */
  ilerledi?: boolean
  /** Bu pencere için zaten başlatıldı; kullanıcı durdurduysa yeniden başlamaz. */
  sonGece?: number
  /** Ajanın yazmayı bitirdiği, sürücünün henüz koşup geçiremediği iş: kesintiden sonra yeniden yazdırılmaz, koşulur. */
  yazimBitti?: string
}
const suruculer = new Map<string, Surucu>()
function surucu(p: Kit.Proje) {
  const id = Kit.key(p.test)
  const found: Surucu = suruculer.get(id) ?? { proje: p, acik: false, calisiyor: false, adim: "", izin: false, not: "", hata: false, kontrol: new AbortController(), gunluk: [], ekle: [], oku: [], kuralDeneme: new Map(), hepsi: false }
  found.proje = p
  suruculer.set(id, found)
  return found
}
function yaz(s: Surucu, metin: string) {
  s.gunluk.push({ zaman: now(), metin })
  if (s.gunluk.length > 200) s.gunluk.splice(0, s.gunluk.length - 200)
}

/** Sürücünün şu an yazdığı klasörler; Git paneli bu depolarda dal değiştirmez. */
export const calisanKlasorler = () => [...suruculer.values()].flatMap((s) => (s.calisiyor ? [s.proje.test, ...(s.proje.mod === "lokal" ? [s.proje.ui] : [])] : []))

/** Düzeltilmeden hiçbir sayfanın ilerleyemeyeceği sorun: sayfa suçlanmaz, sürücü durur. */
class Dur extends Error {}
/** Kendiliğinden düzelebilecek sorun (ortam kapalı, model yanıt vermiyor): sürücü bekleyip yeniden dener. */
class Gecici extends Dur {}
const DAKIKA = 60_000
const GECIKME = (process.env.KURUM_TEST_GECIKME?.split(",").map(Number) ?? [1, 3, 10, 10, 20, 30].map((item) => item * DAKIKA)) as readonly number[]
const GECICI_DURUM = new Set(["uygulama-acilmiyor", "tarayici-baslamadi", "bagimlilik-indirilemedi", "db-baglanti"])
/** Ayar hatası ilk koşuda belli olur ve hemen söylenir; iş ilerledikten sonra çıkan aynı hata kesintidir. */
const ortakSorun = (s: Surucu, durum: string) => (GECICI_DURUM.has(durum) && s.ilerledi ? new Gecici(ORTAK[durum]!) : new Dur(ORTAK[durum]!))
const ORTAK: Record<string, string> = {
  "uygulama-acilmiyor": "Uygulama açılmıyor. Adresi ve uygulamanın çalıştığını kontrol edin.",
  "tarayici-baslamadi": "Tarayıcı sürücüsü başlamadı. Ayarlardan tarayıcınızla aynı sürümdeki sürücünün (msedgedriver.exe ya da chromedriver.exe) yolunu verin.",
  "bagimlilik-indirilemedi": "Maven bağımlılıkları indiremedi. Ayarlardan kurumun settings.xml dosyasını verin.",
  "db-baglanti": "Test veritabanına bağlanılamadı. Ayarlar, Veritabanı sayfasından bağlantıyı deneyin.",
  "test-komutu-calismadi": "Test komutu çalışmadı. Ayarlardaki Java 17+ ve Maven yollarını kontrol edin.",
}

// ---- hazırlık ----

function denetle(p: Kit.Proje) {
  if (!p.ui.trim()) throw new OtomasyonError("UI projesinin klasörünü ya da Bitbucket adresini yazın.")
  if (p.mod === "lokal" && !(path.isAbsolute(p.ui) && fs.existsSync(p.ui))) throw new OtomasyonError("Lokal akış için UI projesi bu bilgisayarda bir klasör olmalı.")
  if (!URL.canParse(Kit.adres(p))) throw new OtomasyonError(p.mod === "lokal" ? "Lokal adresi yazın (örneğin http://localhost:3000/)." : "Test ortamının adresini yazın.")
}

async function iskelet(p: Kit.Proje, plan: Plan, sinyal?: AbortSignal) {
  fs.mkdirSync(p.test, { recursive: true })
  const result = await Kit.calistir(p, Kit.uiKok(p), "iskelet.mjs", ["--paket", p.paket, "--tarayici", p.tarayici, "--yonlendirme", plan.yonlendirme ?? "yol", ...(p.kaynaklar.length ? ["--veritabani"] : [])], sinyal, 60_000)
  if (result.kod !== 0) throw new OtomasyonError(`Test projesi kurulamadı: ${result.cikti.trim().slice(0, 300)}`)
  return JSON.parse(result.cikti.slice(result.cikti.indexOf("{"))) as { yeni: boolean; paket: string; yazilan: string[]; notlar: string[] }
}

/** Sayfaları koddan bulur; önceki seçim ve sonuçlar korunur. */
export async function kesfet(p0: Kit.Proje) {
  denetle(p0)
  const s = surucu(p0)
  if (s.calisiyor) throw new OtomasyonError("Önce çalışan işi durdurun.")
  s.calisiyor = true
  s.adim = "Sayfalar bulunuyor"
  s.not = ""
  s.hata = false
  s.kontrol = new AbortController()
  try {
    let p = p0
    if (p.mod === "ortam") {
      s.adim = "UI kodunun kopyası alınıyor"
      p = (await UiDepo.tazele(p0)).proje
      Kit.kaydet(p)
      s.proje = p
      s.adim = "Sayfalar bulunuyor"
    }
    fs.mkdirSync(p.test, { recursive: true })
    const result = await Kit.calistir(p, Kit.uiKok(p), "sayfalar.mjs", ["--ui", Kit.uiKok(p), "--json"], s.kontrol.signal, 10 * 60_000)
    if (result.kod !== 0) throw new OtomasyonError(`Sayfalar bulunamadı: ${result.cikti.trim().slice(-300)}`)
    const found = JSON.parse(result.cikti.slice(result.cikti.indexOf("{"))) as { yontem: string; yonlendirme: "yol" | "hash"; sayfalar: (Omit<Sayfa, "secili" | "test"> & { hata?: string })[] }
    const plan = planYaz(p, (plan) => {
      plan.yontem = found.yontem
      plan.yonlendirme = found.yonlendirme
      const old = new Map(plan.sayfalar.map((item) => [item.ad, item]))
      plan.sayfalar = found.sayfalar.map((item) => {
        const before = old.get(item.ad)
        // Önceki sürümün yanlış bulduğu adres düzelince test de yeniden yazılır.
        if (before && !before.rotaElle) adresle(before, item.rota)
        const base = {
          ad: item.ad, modul: item.modul, rota: item.rota, dosya: item.dosya, tur: item.tur, zorluk: item.zorluk, parametreli: item.parametreli,
          id: item.id ?? { toplam: 0, var: 0, eklenebilir: 0, elle: 0 },
        }
        return before
          ? { ...before, ...base, ...(before.rotaElle ? { rota: before.rota, parametreli: before.parametreli } : {}), elle: undefined }
          : { ...base, secili: !item.hata && item.tur !== "giriş", test: {}, ...(item.hata ? { engel: { tur: "okunamadi", neden: item.hata, mod: p.mod, zaman: now() } } : {}) }
      })
      const files = new Set(plan.sayfalar.map((item) => item.dosya))
      plan.sayfalar.push(...[...old.values()].filter((item) => item.elle && !files.has(item.dosya) && fs.existsSync(path.join(Kit.uiKok(p), item.dosya))))
      // Kullanıcının sırası korunur; yeni sayfalar sona eklenir.
      const order = new Map([...old.keys()].map((ad, index) => [ad, index]))
      plan.sayfalar.sort((a, b) => (order.get(a.ad) ?? old.size) - (order.get(b.ad) ?? old.size))
    })
    bekleyenleriIsaretle(p, plan)
    yaz(s, `${plan.sayfalar.length} sayfa bulundu.`)
  } catch (error) {
    s.not = message(error)
    s.hata = true
    s.acik = false
    throw error
  } finally {
    s.calisiyor = false
    s.adim = ""
    // Sayfalar bulunurken "Başlat"a basılmış olabilir.
    if (s.acik) void dongu(s)
  }
}

/** Dalı gönderilmiş ama ortama çıkmamış id'ler, kod yeniden okununca kaybolmasın: test yazarken kullanılabilirler. */
function bekleyenleriIsaretle(p: Kit.Proje, plan: Plan) {
  if (p.mod !== "ortam") return
  for (const modul of Object.values(plan.moduller)) {
    if (modul.durum === "ortamda") continue
    for (const ad of modul.sayfalar) {
      const own = Kit.plan(p, ad)
      if (!own) continue
      const ids = new Set(modul.idler)
      const items = own.items.map((item) => (!item.existing && item.proposed && ids.has(item.proposed) ? { ...item, applied: true } : item))
      Settings.writeAtomic(path.join(p.test, "target", "flow", `${ad}-plan.json`), JSON.stringify({ ...own, items }, null, 2) + "\n")
    }
  }
}

// ---- sıradaki iş ----

/** Sayfanın iş kuralları ne durumda. Okunamayan kod "kural yok" sayılmaz; kararı kullanıcı verir. */
function kuralDurumu(p: Kit.Proje, item: Sayfa): "oku" | "okunamadi" | "onay" | "yaz" | "tamam" {
  const rules = Kurallar.oku(p, item.ad)
  if (rules.some((rule) => rule.durum === "taslak")) return "onay"
  if (rules.length === 0 && !item.kuralOkuma) return "oku"
  if (rules.length === 0 && item.kuralOkuma?.hata) return "okunamadi"
  const tested = new Set(item.test[p.mod]?.kurallar ?? [])
  return item.kuralDegisen?.length || rules.some((rule) => rule.durum === "onayli" && !item.kuralNot?.[rule.no] && !tested.has(rule.no)) ? "yaz" : "tamam"
}

/** Sayfanın testi bu akışta en az bu seviyede geçti mi? */
function gecti(p: Kit.Proje, item: Sayfa, seviye: Seviye) {
  const own = item.test[p.mod]
  if (!own) return false
  // Kuralı olmayan ya da kuralları teste çevrilemeyen sayfada bu aşama ana akışla biter.
  if (seviye === "kural") return SEVIYE[own.seviye] >= SEVIYE.ana && kuralDurumu(p, item) === "tamam"
  return SEVIYE[own.seviye] >= SEVIYE[seviye]
}
const seviyeler = (p: Kit.Proje): Seviye[] => (p.derinlik === "kural" ? ["acilis", "ana", "kural"] : p.derinlik === "ana" ? ["acilis", "ana"] : ["acilis"])
const yazildi = (item: Sayfa, seviye: Seviye) => item.yazilan !== undefined && SEVIYE[item.yazilan] >= SEVIYE[seviye]

type Is =
  | { readonly tur: "giris" }
  | { readonly tur: "hazirla"; readonly modul: string }
  | { readonly tur: "kural"; readonly sayfa: Sayfa }
  | { readonly tur: "yaz"; readonly sayfa: Sayfa; readonly seviye: Seviye }
  | { readonly tur: "sayfa"; readonly sayfa: Sayfa; readonly seviye: Seviye }

/** Sayfanın test-id'leri koşmaya hazır değilse neyi beklediği. */
function bekleyen(p: Kit.Proje, plan: Plan, item: Sayfa): "id-onay" | "id-hazirla" | "gonder" | "ortam" | undefined {
  if (p.mod === "lokal") return item.id.eklenebilir > 0 ? "id-onay" : undefined
  const modul = plan.moduller[item.modul]
  if (!modul || !modul.sayfalar.includes(item.ad)) return item.id.eklenebilir > 0 ? "id-hazirla" : undefined
  if (modul.durum === "ortamda") return undefined
  return modul.durum === "hazir" ? "gonder" : "ortam"
}

function siradaki(p: Kit.Proje, plan: Plan): Is | undefined {
  if (!plan.giris.test[p.mod]) return { tur: "giris" }
  const open = plan.sayfalar.filter((item) => item.secili && item.engel?.mod !== p.mod)
  for (const seviye of seviyeler(p)) {
    // Kurallar ana akışlardan önce okunur: siz onaylarken ana akışlar yazılır.
    const read = seviye === "ana" && p.derinlik === "kural" && open.find((item) => kuralDurumu(p, item) === "oku")
    if (read) return { tur: "kural", sayfa: read }
    // Önce hemen koşabilenler; id bekleyen sayfaların testi en son, beklerken yazılır.
    const ready = open.find((item) => !gecti(p, item, seviye) && bekleyen(p, plan, item) === undefined && (seviye !== "kural" || kuralDurumu(p, item) === "yaz"))
    if (ready) return { tur: "sayfa", sayfa: ready, seviye }
  }
  const prepare = open.find((item) => bekleyen(p, plan, item) === "id-hazirla")
  if (prepare) return { tur: "hazirla", modul: prepare.modul }
  // Koşmadan yazılan kural testi kuralın gerçekten işlediğini göstermez; o aşama ortamı bekler.
  for (const seviye of seviyeler(p).filter((item) => item !== "kural")) {
    const write = open.find((item) => ["gonder", "ortam"].includes(bekleyen(p, plan, item) ?? "") && !yazildi(item, seviye))
    if (write) return { tur: "yaz", sayfa: write, seviye }
  }
}

/** Yapacak iş kalmadığında kullanıcıya ne söyleneceği. */
function sonuc(p: Kit.Proje, plan: Plan) {
  const open = plan.sayfalar.filter((item) => item.secili)
  if (open.length === 0) return "Otomatize edilecek sayfaları seçin."
  const left = open.filter((item) => item.engel?.mod !== p.mod && !gecti(p, item, p.derinlik))
  const count = (state: string) => left.filter((item) => bekleyen(p, plan, item) === state).length
  const state = (name: ReturnType<typeof kuralDurumu>) => (p.derinlik === "kural" ? left.filter((item) => kuralDurumu(p, item) === name).length : 0)
  const rules = state("onay")
  const unread = state("okunamadi")
  const stuck = open.filter((item) => item.engel?.mod === p.mod).length
  const parts = [
    count("id-onay") ? `${count("id-onay")} sayfa test-id onayınızı bekliyor` : "",
    count("gonder") ? `${count("gonder")} sayfanın test-id'leri göndermenizi bekliyor` : "",
    count("ortam") ? `${count("ortam")} sayfa test ortamına çıkmayı bekliyor` : "",
    rules ? `${rules} sayfanın iş kuralları onayınızı bekliyor` : "",
    unread ? `${unread} sayfanın iş kuralları okunamadı, Kurallar penceresinde kararınızı bekliyor` : "",
    stuck ? `${stuck} sayfa sizi bekliyor` : "",
  ].filter(Boolean)
  return parts.length ? `${parts.join(", ")}.` : "Seçili bütün sayfalar tamam."
}

// ---- ajan oturumu ----

const izinler = (p: Kit.Proje) => [
  // Ajan bu oturumda yalnızca test dosyası yazar; komut, tarayıcı ve masaüstü kapalıdır, bu yüzden onay istemez.
  ...["edit", "shell", "browser", "desktop", "subagent", "question", "external_directory", "remember", "mcp", "veritabani", "test_otomasyonu", "test_kiti_ozel"].map((action) => ({ action, resource: "*", effect: "deny" as const })),
  { action: "edit", resource: "src/test/*", effect: "allow" as const },
  { action: "test_kiti", resource: "*", effect: "allow" as const },
  // Bu proje için seçtiğiniz test veritabanları; yalnızca okunur.
  ...p.kaynaklar.map((resource) => ({ action: "veritabani", resource, effect: "allow" as const })),
  { action: "read", resource: "*.env", effect: "deny" as const },
]

/** Ajana bir iş verir ve bitmesini bekler. Model yanıt vermezse sürücüyü durdurur. */
async function ajan(s: Surucu, baslik: string, metin: string, onceki?: string) {
  const model = api.model()
  if (!model) throw new Dur("Önce Modeller sayfasından LLM'inizi ekleyin.")
  const id: string =
    onceki ??
    (await cagir("POST", "/api/session", { title: baslik, agent: "test-otomasyonu", model: { providerID: model.id, id: model.model }, location: { directory: s.proje.test }, permissions: izinler(s.proje) })).data.id
  s.oturum = id
  await cagir("POST", `/api/session/${id}/prompt`, { text: metin })
  const until = Date.now() + 60 * 60_000
  for (let idle = 0; idle < 3; ) {
    await sleep(1000)
    if (s.kontrol.signal.aborted || Date.now() > until) {
      await cagir("POST", `/api/session/${id}/interrupt`, {}).catch(() => {})
      if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
      return { id, bitti: false, hata: "" }
    }
    const active = (await cagir("GET", "/api/session/active")).data[id]
    s.izin = Boolean(active) && ((await cagir("GET", `/api/session/${id}/permission`)).data ?? []).length > 0
    idle = active ? 0 : idle + 1
  }
  s.izin = false
  const last = (await cagir("GET", `/api/session/${id}/message?limit=5&order=desc`)).data?.find((item: { type: string }) => item.type === "assistant")
  if (!last || last.error) {
    const reason = String(last?.error?.message ?? "boş yanıt")
    // İş ilerledikten sonra gelen 400 o sohbetin içeriğindendir; öteki sayfalar sürer.
    if (s.ilerledi && /\b400\b/.test(reason)) return { id, bitti: false, hata: `Model yanıt veremedi: ${reason}` }
    // Yanlış anahtar ya da model adı beklemekle düzelmez.
    throw new (/\b(400|401|403|404)\b|unauthorized|not found|unavailable: /i.test(reason) ? Dur : Gecici)(`Model yanıt veremedi: ${reason}`)
  }
  return { id, bitti: true, hata: "" }
}
/** Ajan işi bitiremediyse sayfanın neden beklediği. */
const yarida = (hata: string) => (hata ? { tur: "Model yanıt veremedi", neden: hata } : { tur: "Süre doldu", neden: "Ajan bir saatte bitiremedi." })

const sinif = (ad: string) => ad.split("-").map((part) => part[0]!.toUpperCase() + part.slice(1)).join("")

function girisMetni(p: Kit.Proje) {
  return `Bu test projesinin açılış testini hazırla. Uygulama ${p.mod === "lokal" ? "bu bilgisayarda" : "test ortamında"} çalışıyor; adresi koşuya kendiliğinden veriliyor.

1. test_kiti run (page: "giris") ile koş, sonra screen ile gerçekte hangi ekranın açıldığına bak.
2. Giriş ekranı açılıyorsa, uygulamayı açan metotta (yeni projede pages/AppPage.java, openApp) ${p.kullanici ? "TestUser.name() ve TestUser.password() ile giriş yap. Alanları screen çıktısındaki test-id, id ya da name ile bul" : "giriş gerekir ama test kullanıcısı girilmemiş: problem (missing-info) ile bildir ve bitir"}.
3. Açılış senaryosunun son adımı, uygulamanın her sayfada görünen kendi elemanını (üst menü, başlık) doğrulasın; body görünür demek yetmez. Bu eleman screen çıktısında gerçekten bulunmalı.
4. Yeniden koş; geçince check (page: "giris") ile denetle.

Senaryo @giris etiketini taşısın. Projede açılışı yapan bir adım zaten varsa onu kullan, ikincisini yazma.`
}

const sayfaBilgisi = (item: Sayfa) =>
  `Sayfa: ${item.ad}\nModül: ${item.modul}\nAdres: ${item.rota || "bilinmiyor; menüden gidilir"}${item.parametreli ? " (parametreli: doğrudan açma; listeden ilk kayda tıklayarak git, liste yoksa problem bildir)" : ""}\nTür: ${item.tur ?? "-"}\nKaynak: ${item.dosya}`

const veriMetni = (p: Kit.Proje) =>
  p.kaynaklar.length === 0
    ? ""
    : `\n\nVeritabanı: verinin nasıl göründüğünü veritabani aracıyla okuyabilirsin (${p.kaynaklar.join(", ")}). Testte kayıt aramak ya da yazıldığını doğrulamak için projenin kendi SQL yardımcısı varsa onu, yoksa support paketindeki Database sınıfını kullan: Database.findOne("${p.kaynaklar[0]}", "SELECT ... WHERE KOLON = ?", deger); sonradan yazılan kayıt için Database.waitFor. Yalnızca SELECT çalışır. Müşteri numarası gibi değişebilecek değerleri teste sabit yazma; uygun kaydı koşu sırasında sorguyla bul.`

/** Yarım kalmış ya da takılmış sayfaya dönünce ajana önceki durum anlatılır. */
const devamMetni = (item: Sayfa, geri: ReturnType<typeof Taban.geriKoy>) =>
  geri.konan.length + geri.atlanan.length === 0 && !item.onceki
    ? ""
    : `\n\nBu sayfaya daha önce başlanmıştı${item.onceki ? `; şu sorunda kalındı: ${item.onceki.tur}: ${item.onceki.neden.slice(0, 800)}` : "."}${geri.konan.length ? `\nO zaman yazılan dosyalar yerinde: ${geri.konan.join(", ")}.` : ""}${geri.atlanan.length ? `\nŞu ortak dosyalar bu arada değişti; eski halleri otomasyon/takilan/${item.ad} altında, gereken adımları oradan al: ${geri.atlanan.join(", ")}.` : ""}\nÖnce koşup bugünkü duruma bak. Sorun sürüyorsa yeniden bildir, düzelmişse testi tamamla.`

const silMetni = (nos: readonly string[]) =>
  `Kullanıcı şu kuralları reddetti: ${nos.join(", ")}. Bu numaralarla başlayan senaryoları ve yalnızca onların kullandığı adımları sil.`

function kuralMetni(p: Kit.Proje, item: Sayfa, rules: readonly Kurallar.Kural[], degisen: readonly string[], silinecek: readonly string[]) {
  const ad = sinif(item.ad)
  if (rules.length === 0) return `"${item.ad}" sayfasının iş kuralı testlerini güncelle.\n\n${silMetni(silinecek)}\nÖteki senaryolara dokunma. test_kiti run (page: "${item.ad}") ile koş, geçince check ile denetle.`
  return `"${item.ad}" sayfasının onaylanmış iş kurallarının testlerini yaz.

${sayfaBilgisi(item)}

Kurallar (koddan çıkarıldı, kullanıcı onayladı):
${rules.map(Kurallar.metin).join("\n")}
${degisen.length ? `\nMetni değişen kurallar: ${degisen.join(", ")}. Eski metne göre yazılmış senaryolarını yeni metne göre değiştir.\n` : ""}${silinecek.length ? `\n${silMetni(silinecek)}\n` : ""}
1. test_kiti steps, ids, source ve services (page: "${item.ad}") ile var olan adımları, test-id'leri, sayfanın kodunu ve servis yanıtlarını oku.
2. Her kural için en az bir senaryo yaz. Senaryonun adı kuralın numarasıyla başlasın: "${rules[0]!.no} Limit aşılınca uyarı çıkar". Beklenen sonucu kuraldan al; ekranda gördüğünü kural diye yazma. Sınır değer varsa geçen ve geçmeyen değeri ayrı dene.
3. Kural test verisinde bulunmayan bir duruma bağlıysa sayfanın gördüğü yanıtı değiştir: sayfa açılmadan önce ServiceCalls.change("<adresin bir parçası>", "alan.yolu", değer) ya da ServiceCalls.answerStatus("<adresin bir parçası>", 500). Bu yalnızca ekranın davranışını sınar; sunucunun uyguladığı bir kuralı bununla sınama.
4. Uygulama bir kurala uymuyorsa testi gevşetme: test_kiti rule (kind: "product-bug") ile beklediğini ve gördüğünü bildir, o senaryoyu sil. Ekrandan ya da veritabanından sınanamayan, kayıt silen, toplu işlem yapan ya da onaya gönderen kuralı kind: "not-testable" ile bildir. Sonra öteki kurallarla sürdür.
5. Dosyalar: pages/${ad}Page.java, steps/${ad}Steps.java, features/${item.ad}.feature. Var olan dosyaları genişlet, var olan senaryoları koru.
6. test_kiti run (page: "${item.ad}") ile koş. Düşerse hata satırlarını, screen ve services çıktısını oku, nedenini bul, sonra düzelt. En çok sekiz koşu. Geçince check ile denetle.${veriMetni(p)}`
}

function sayfaMetni(p: Kit.Proje, item: Sayfa, seviye: Seviye, kosulabilir: boolean) {
  const ad = sinif(item.ad)
  const isler =
    seviye === "acilis"
      ? `Yalnızca bir senaryo yaz, @smoke etiketiyle: uygulama açılır, sayfaya gidilir, sayfanın 3-6 ana elemanı görünür. Akış ya da alan doğrulaması yazma; onlar sonraki aşamada.`
      : `Var olan açılış senaryosunu koru. Şunları ekle:
- Ana akış: sayfanın asıl işini bir kez, baştan sona yap ve sonucunu (mesaj, tablo satırı, özet) doğrula.
- Kaynak kodda tanımlı alan kurallarından en önemli bir-üç tanesi: hatalı girişte çıkan mesajı doğrula. Mesajı koddan al, uydurma.
- Liste sayfasıysa arama ya da filtre.
- Ekrandaki veriyi sabit değerle değil, o koşudaki servis yanıtıyla karşılaştır (test_kiti services; testte ServiceCalls.last).
Uydurma ama geçerli biçimde veri kullan. Kayıt silen, toplu işlem yapan ya da onaya gönderen bir adım gerekiyorsa o adımı yazma, problem ile bildir.`
  return `"${item.ad}" sayfasının ${seviye === "acilis" ? "açılış testini" : "ana akış testlerini"} yaz.

${sayfaBilgisi(item)}

1. test_kiti steps, ids ve source (page: "${item.ad}") ile var olan adımları, test-id'leri ve sayfanın kodunu oku. Projedeki var olan bir sayfanın kalıbını izle.
2. ${isler}
3. Dosyalar: pages/${ad}Page.java, steps/${ad}Steps.java, features/${item.ad}.feature. Özelliğin etiketi @${item.ad}. Var olan dosyaları genişlet.
${
  kosulabilir
    ? `4. test_kiti run (page: "${item.ad}") ile koş. Düşerse önce hata satırlarını ve screen çıktısını oku, nedenini bul, sonra düzelt. En çok beş koşu.
5. Geçince check ile denetle.`
    : `4. Bu sayfanın test-id'leri test ortamına henüz çıkmadı: run kullanma. compile ile derle, check ile denetle ve bitir.`
}${seviye === "ana" ? veriMetni(p) : ""}`
}

const onarMetni = (p: Kit.Proje, item: { ad: string }, durum: string, ayrinti: string) => `"${item.ad}" sayfasının testi koşuda geçmedi (${durum}).

${ayrinti}

test_kiti screen (page: "${item.ad}") ile sayfanın gerçek haline${Eye.available() ? ', gerekirse gorsel_incele ile "target/heal/failed-screen.png" görüntüsüne' : ""} bak ve nedenini bul:
- Test yanlışsa src/test altında düzelt ve run ile yeniden koş.
- Sayfanın kendisi yanlış davranıyorsa testi gevşetme; problem (product-bug) ile bildir.
- Tek bir iş kuralına uymuyorsa rule (product-bug) ile bildir, o senaryoyu sil ve ötekilerle sürdür.
- Giriş, veri ya da ortam sorunuysa problem (environment) ile bildir.`

/** Projenin kendi dosyasında yazan test komutu siz onaylamadan çalışmaz; onaydan sonra değişirse yeniden sorulur. */
async function komutDenetle(s: Surucu) {
  const satirlar = await Kit.projeKomutlari(s.proje)
  const iz = Kit.komutIzi(satirlar)
  if (iz === "" || iz === s.proje.komut) return
  s.komut = { iz, satirlar }
  throw new Dur("Bu projenin kendi test komutu var; onaylamadan çalıştırılmaz.")
}
async function testKos(s: Surucu, args: readonly string[], sayfa?: string, sureMs?: number) {
  await komutDenetle(s)
  return kos(s.proje, args, s.kontrol.signal, sayfa, sureMs)
}

/** Sürücünün kendi koşusu: ajanın "geçti" demesi yetmez. */
async function dogrula(s: Surucu, ad: string, kurallar: readonly string[] = []) {
  const args = ["--sayfa", ad, "--json", ...(kurallar.length ? ["--kurallar", kurallar.join(",")] : [])]
  const result = await testKos(s, ["--max", "1", "--tags", `@${ad}`], ad)
  if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
  if (ORTAK[result.durum]) throw ortakSorun(s, result.durum)
  s.ilerledi = true
  if (!result.gecti) return { gecti: false as const, durum: result.durum, ayrinti: Kit.hataSatirlari(s.proje, 4000) || result.cikti.slice(-1500) }
  const check = await kontrol(s, args)
  const refused = check.gecti ? Kurallar.oku(s.proje, ad).filter((rule) => rule.durum === "red" && check.kurallar.includes(rule.no)).map((rule) => rule.no) : []
  return refused.length ? { gecti: false as const, durum: "reddedilen-kural", ayrinti: silMetni(refused) } : check
}

async function kontrol(s: Surucu, args: readonly string[]) {
  const check = await Kit.calistir(s.proje, Kit.uiKok(s.proje), "test-kontrol.mjs", args, s.kontrol.signal, 60_000)
  const { senaryo, sorunlar } = JSON.parse(check.cikti.slice(check.cikti.indexOf("{"))) as { senaryo: { kurallar?: string[] }[]; sorunlar: string[] }
  const kurallar = [...new Set(senaryo.flatMap((item) => item.kurallar ?? []))]
  if (sorunlar.length) return { gecti: false as const, durum: "zayif-test", ayrinti: `Şu sorunlar var:\n- ${sorunlar.join("\n- ")}`, kurallar }
  return { gecti: true as const, senaryo: senaryo.length, kurallar }
}

/** Koşulamayan testin denetimi: derleniyor ve gerçekten bir şey doğruluyor mu. */
async function derlenir(s: Surucu, ad: string) {
  const compiled = await testKos(s, ["--max", "1", "--", "-DskipTests"])
  if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
  if (ORTAK[compiled.durum]) throw ortakSorun(s, compiled.durum)
  if (!compiled.gecti) return { tur: "Test derlenmiyor", neden: Kit.hataSatirlari(s.proje, 1500) || compiled.cikti.slice(-1000) }
  const check = await kontrol(s, ["--sayfa", ad, "--json"])
  return check.gecti ? undefined : { tur: "Eksik test", neden: check.ayrinti }
}

const TUR: Record<string, string> = { "product-bug": "Olası uygulama hatası", "missing-info": "Bilgi gerekiyor", environment: "Ortam ya da veri sorunu" }

/** Bir testi yazdırıp doğrular; en çok iki kez düzelttirir. `kurallar`: senaryosu olması gereken iş kuralları. */
async function yazVeDogrula(s: Surucu, ad: string, baslik: string, ilk: string | undefined, kaydet: (oturum: string) => void, kurallar: () => readonly string[] = () => [], onceki?: string) {
  const id = Kit.sorunAdi(s.proje, ad)
  Kit.sorunlar.delete(id)
  let oturum = onceki
  let text = ilk
  let duzeltme = 0
  for (let round = 0; ; round++) {
    if (text !== undefined) {
      const result = await ajan(s, baslik, text, oturum)
      oturum = result.id
      kaydet(oturum)
      const problem = Kit.sorunlar.get(id)
      if (problem?.tur === "environment") {
        // Ajan kısa bir kesintiyi sorun sanmış olabilir. Kararı programın kendi koşusu verir: uygulama kapalıysa beklenir, geçiyorsa sayfa tamamdır.
        s.adim = `${baslik}: ortam denetleniyor`
        const check = await dogrula(s, ad, kurallar())
        if (check.gecti) return { duzeltme, senaryo: check.senaryo, kurallar: check.kurallar }
      }
      if (problem) return { duzeltme, engel: { tur: TUR[problem.tur] ?? problem.tur, neden: problem.ayrinti } }
      if (!result.bitti) return { duzeltme, engel: yarida(result.hata) }
      s.yazimBitti = baslik
    }
    s.adim = `${baslik}: koşuluyor`
    const check = await dogrula(s, ad, kurallar())
    if (check.gecti) return { duzeltme, senaryo: check.senaryo, kurallar: check.kurallar }
    if (round >= (ilk === undefined ? 3 : 2)) return { duzeltme, engel: { tur: "Test geçmiyor", neden: `${check.durum}\n${check.ayrinti}`.slice(0, 1500) } }
    duzeltme++
    yaz(s, `${ad}: ${check.durum}, düzeltiliyor.`)
    s.adim = `${baslik}: düzeltiliyor`
    text = onarMetni(s.proje, { ad }, check.durum, check.ayrinti)
  }
}

// ---- test projesinin dosyaları ----

const kirli = async (p: Kit.Proje) => {
  const state = await ProjectFiles.gitState(p.test).catch(() => undefined)
  return { depo: state?.depo === true, dosyalar: new Set(state?.dosyalar.map((item) => item.dosya) ?? []) }
}

/** Ajanın yazdığı dosyaları, o an yazılan sayfanın hanesine yazar. */
Kit.yazma.bildir = (oturum, dosyalar) => {
  for (const s of suruculer.values()) if (s.calisiyor && s.oturum === oturum) Taban.yazildi(s.proje, dosyalar)
}

/** Adımın başındaki hali saklar. Program kapanınca yarım kalan başka bir sayfa varsa onun dosyaları kenara konur. */
async function adimBasla(s: Surucu, ad: string) {
  const open = Taban.acik(s.proje)
  // Aynı sayfa kaldığı yerden sürer.
  if (open?.sayfa === ad) return
  if (open && open.sayfa !== "giris") {
    const files = Taban.kenaraAl(s.proje, open.sayfa)
    if (files.length) yaz(s, `${open.sayfa}: yarım kalan ${files.length} dosya kenara kondu.`)
  }
  Taban.al(s.proje, ad, (await kirli(s.proje)).dosyalar)
}

/** Bu adımda yazılanları commit eder; adımdan önce değişmiş duran ya da sizin o sırada düzenlediğiniz dosyalara dokunmaz. */
async function commit(s: Surucu, mesaj: string, ek: readonly string[] = []) {
  const now = await kirli(s.proje)
  const open = Taban.acik(s.proje)
  if (!now.depo || !open) return
  const before = new Set(open.kirli)
  const written = new Set([...Object.keys(open.yazilan), ...open.kurulum])
  const files = [...now.dosyalar].filter((file) => ek.includes(file) || (!before.has(file) && written.has(file)))
  if (files.length === 0) return
  try {
    yaz(s, `Commit: ${(await ProjectFiles.commit(s.proje.test, files, mesaj)).commit}`)
  } catch (error) {
    yaz(s, `Commit atılamadı, dosyalar yerinde duruyor: ${message(error)}`)
  }
}

// ---- işler ----

/** Lokal akış: onaylanan modülün id'leri kullanıcının UI klasörüne eklenir; commit'i kullanıcı atar. */
async function idEkle(s: Surucu, modul: string) {
  const p = s.proje
  s.adim = "Test-id'ler ekleniyor"
  let eklenen = 0
  for (const item of planOku(p).sayfalar.filter((page) => page.secili && (!modul || page.modul === modul) && page.id.eklenebilir > 0)) {
    const file = path.join(p.test, "target", "flow", `${item.ad}-plan.json`)
    const audit = await Kit.calistir(p, p.ui, "audit-testids.mjs", ["--ui", p.ui, "--entry", item.dosya, "--page", item.ad, "--plan", file])
    const apply = audit.kod === 0 ? await Kit.calistir(p, p.ui, "audit-testids.mjs", ["--apply", "--plan", file]) : audit
    if (apply.kod !== 0) throw new OtomasyonError(`${item.ad}: test-id eklenemedi. ${apply.cikti.trim().split("\n").at(-1)?.slice(0, 200)}`)
    const count = Kit.plan(p, item.ad)?.items.filter((other) => other.applied).length ?? 0
    eklenen += count
    planYaz(p, (plan) => plan.sayfalar.forEach((page) => page.ad === item.ad && (page.id = { ...page.id, var: page.id.var + count, eklenebilir: 0 })))
  }
  s.adim = ""
  yaz(s, `${modul || "Bütün modüller"}: ${eklenen} test-id UI klasörüne eklendi.`)
}

async function yap(s: Surucu, is: Is) {
  const p = s.proje
  if (is.tur === "hazirla") {
    const plan = planOku(p)
    s.adim = `${is.modul} modülünün test-id'leri hazırlanıyor`
    const items = plan.sayfalar.filter((item) => item.modul === is.modul && item.secili && item.id.eklenebilir > 0)
    const modul = await UiDepo.hazirla(p, is.modul, items, s.kontrol.signal)
    planYaz(p, (next) => {
      if (modul) next.moduller[is.modul] = modul
      else for (const item of next.sayfalar) if (item.modul === is.modul) item.id = { ...item.id, eklenebilir: 0 }
    })
    yaz(s, modul ? `${is.modul}: ${modul.eklenen} test-id ${modul.dal} dalında hazır, göndermenizi bekliyor.` : `${is.modul}: eklenecek test-id yok.`)
    return
  }
  if (is.tur === "kural") return kurallariOku(s, is.sayfa)
  const depo = (await kirli(p)).depo
  if (depo) {
    const moved = await ProjectFiles.testBranch(p.test).catch((error) => yaz(s, `Dal açılamadı: ${message(error)}`))
    if (moved) yaz(s, `Testler yerel ${moved.dal} dalına commit ediliyor; ${moved.once} dalı değişmez.`)
  }
  await adimBasla(s, is.tur === "giris" ? "giris" : is.sayfa.ad)
  await (is.tur === "giris" ? girisYap(s, depo) : sayfaYap(s, is))
  Taban.kapat(s.proje)
}

async function girisYap(s: Surucu, depo: boolean) {
  const p = s.proje
  s.sayfa = "giris"
  s.adim = "Test projesi hazırlanıyor"
  // Boş klasöre kurulan proje kendi Git deposuyla başlar; dolu klasöre depo açılmaz.
  const empty = !depo && fs.readdirSync(p.test).every((name) => ["otomasyon", "target", "heal-logs", "heal-gunluk.jsonl", "heal-bilesenler.json", "is-kurallari"].includes(name))
  const setup = await iskelet(p, planOku(p), s.kontrol.signal)
  if (empty) await ProjectFiles.init(p.test).catch(() => {})
  if (setup.paket !== p.paket) {
    s.proje = { ...p, paket: setup.paket }
    Kit.kaydet(s.proje)
  }
  Taban.kuruldu(p, setup.yazilan)
  if (setup.yazilan.length) yaz(s, `Test projesi: ${setup.yazilan.length} dosya eklendi.`)
  for (const note of setup.notlar) yaz(s, note)
  s.adim = "Açılış ve giriş testi yazılıyor"
  // Öteki akışta geçmiş bir açılış testi varsa önce olduğu gibi denenir.
  const ready = Object.keys(planOku(p).giris.test).length > 0
  const result = await yazVeDogrula(s, "giris", "Açılış ve giriş testi", ready ? undefined : girisMetni(s.proje), (oturum) => planYaz(p, (plan) => (plan.giris.oturum = oturum)))
  if (result.engel) {
    planYaz(p, (plan) => (plan.giris.engel = { ...result.engel!, mod: p.mod, zaman: now() }))
    throw new Dur(`Açılış testi tamamlanamadı. ${result.engel.tur}: ${result.engel.neden}`)
  }
  planYaz(p, (plan) => {
    delete plan.giris.engel
    plan.giris.test[p.mod] = { seviye: "ana", senaryo: result.senaryo!, zaman: now() }
  })
  yaz(s, "Açılış testi geçti.")
  await commit(s, "Test projesi ve açılış testi")
}

/** Kit yeni bir yardımcı dosya istiyorsa (veritabanı sınıfı gibi) kurulmuş projeye de eklenir. */
async function tamamla(s: Surucu) {
  if (!planOku(s.proje).giris.test[s.proje.mod]) return
  await adimBasla(s, "giris")
  const setup = await iskelet(s.proje, planOku(s.proje), s.kontrol.signal)
  if (setup.yazilan.length) {
    Taban.kuruldu(s.proje, setup.yazilan)
    yaz(s, `Test projesine eklendi: ${setup.yazilan.join(", ")}`)
    await commit(s, "Test projesinin yardımcı dosyaları")
  }
  Taban.kapat(s.proje)
}

async function sayfaYap(s: Surucu, is: Extract<Is, { tur: "yaz" | "sayfa" }>) {
  const p = s.proje
  const level = SEVIYE_ADI[is.seviye]
  const start = Date.now()
  const runs = { ...Kit.sayac }
  const update = (change: (page: Sayfa) => void) =>
    planYaz(p, (plan) => {
      const page = plan.sayfalar.find((other) => other.ad === is.sayfa.ad)
      if (page) change(page)
    })
  const olc = (duzeltme: number) =>
    update((page) => {
      const old = page.olcum ?? { sure: 0, kosu: 0, kosuSure: 0, duzeltme: 0 }
      page.olcum = {
        sure: old.sure + Math.round((Date.now() - start) / 1000),
        kosu: old.kosu + Kit.sayac.kosu - runs.kosu,
        kosuSure: old.kosuSure + Math.round((Kit.sayac.ms - runs.ms) / 1000),
        duzeltme: old.duzeltme + duzeltme,
      }
    })
  /** Takılan sayfanın dosyaları kenara konur: derlenmeyen bir dosya bütün testleri düşürürdü. */
  const takil = (engel: { tur: string; neden: string }) => {
    update((page) => (page.engel = { ...engel, mod: p.mod, zaman: now() }))
    const mine = Taban.elleDegisen(p)
    const files = Taban.kenaraAl(p, is.sayfa.ad)
    if (files.length) yaz(s, `${is.sayfa.ad}: takıldığı için ${files.length} dosyası otomasyon/takilan altına kondu; öteki sayfalar sürüyor.`)
    if (mine.length) yaz(s, `Siz de düzenlediğiniz için yerinde bırakıldı: ${mine.join(", ")}`)
  }
  const item = is.sayfa
  const title = `${item.ad}: ${level}`
  s.sayfa = item.ad
  // Kesintiden önce ajan işini bitirdiyse yalnızca koşulur; yarıda kaldıysa yazdıkları ajana söylenir.
  const written = s.yazimBitti === title && Taban.degisen(p).length > 0
  s.yazimBitti = undefined
  const half = written ? [] : Taban.degisen(p)
  const back = Taban.geriKoy(p, item.ad)
  const again = devamMetni(item, { konan: [...new Set([...half, ...back.konan])], atlanan: back.atlanan })
  const session = (oturum: string) => update((page) => (page.oturum = oturum))
  if (is.tur === "yaz") {
    s.adim = `${title} yazılıyor (test-id'ler ortama çıkınca koşulacak)`
    Kit.sorunlar.delete(Kit.sorunAdi(p, item.ad))
    let reason: { tur: string; neden: string } | undefined
    let onceki: string | undefined
    let metin = sayfaMetni(p, item, is.seviye, false) + again.replace("Önce koşup bugünkü duruma bak. ", "")
    let round = 0
    for (; ; round++) {
      const result = await ajan(s, title, metin, onceki)
      onceki = result.id
      session(result.id)
      const problem = Kit.sorunlar.get(Kit.sorunAdi(p, item.ad))
      reason = problem ? { tur: TUR[problem.tur] ?? problem.tur, neden: problem.ayrinti } : result.bitti ? await derlenir(s, item.ad) : yarida(result.hata)
      if (!reason || problem || !result.bitti || round >= 2) break
      yaz(s, `${item.ad}: ${reason.tur}, düzeltiliyor.`)
      metin = `"${item.ad}" sayfasının testinde düzeltilecek bir şey var (${reason.tur}).\n\n${reason.neden}\n\nsrc/test altında düzelt, compile ve check ile denetle. Sayfa ortama çıkmadığı için run kullanma.`
    }
    olc(round)
    yaz(s, reason ? `${item.ad}: ${reason.tur}` : `${item.ad}: ${level} yazıldı, ortamı bekliyor.`)
    if (reason) return takil(reason)
    update((page) => {
      page.yazilan = is.seviye
      delete page.onceki
    })
    return commit(s, `${item.ad}: ${level} (koşulmadı)`)
  }

  const id = Kit.sorunAdi(p, item.ad)
  Kit.kuralNotlari.delete(id)
  /** Senaryosu olması gereken kurallar: onaylı ve ajanın gerekçesiyle dışarıda bırakmadığı. */
  const required = () => {
    if (is.seviye !== "kural") return []
    const notes = Kit.kuralNotlari.get(id)
    const page = planOku(p).sayfalar.find((other) => other.ad === item.ad)
    if (notes?.size)
      update((next) => {
        for (const [no, note] of notes) next.kuralNot = { ...next.kuralNot, [no]: { tur: note.tur, neden: note.ayrinti, zaman: now() } }
      })
    return Kurallar.oku(p, item.ad).filter((rule) => rule.durum === "onayli" && !page?.kuralNot?.[rule.no] && !notes?.has(rule.no)).map((rule) => rule.no)
  }
  let prompt: string | undefined
  if (written) prompt = undefined
  else if (is.seviye === "kural") {
    // Yalnızca senaryosu olmayan ya da metni değişen kurallar yazdırılır; öteki akışta yazılmış olanlar olduğu gibi koşulur.
    const covered = new Set((await kontrol(s, ["--sayfa", item.ad, "--json"])).kurallar)
    const needed = new Set(required())
    const rules = Kurallar.oku(p, item.ad)
    const changed = (item.kuralDegisen ?? []).filter((no) => needed.has(no) && covered.has(no))
    const missing = rules.filter((rule) => needed.has(rule.no) && (!covered.has(rule.no) || changed.includes(rule.no)))
    const refused = rules.filter((rule) => rule.durum === "red" && covered.has(rule.no)).map((rule) => rule.no)
    if (missing.length || refused.length) prompt = kuralMetni(p, item, missing, changed, refused) + again
    else if (back.atlanan.length) prompt = `"${item.ad}" sayfasının testini tamamla.\n\n${sayfaBilgisi(item)}${again}`
  } else if (!yazildi(item, is.seviye) || again) prompt = sayfaMetni(p, item, is.seviye, true) + again
  s.adim = `${title} ${prompt === undefined ? "koşuluyor" : "yazılıyor"}`
  const result = await yazVeDogrula(s, item.ad, title, prompt, session, required, written ? item.oturum : undefined)
  required()
  olc(result.duzeltme)
  Audit.write("otomasyon", { sayfa: item.ad, seviye: is.seviye, mod: p.mod, sonuc: result.engel ? result.engel.tur : "gecti", sureSn: Math.round((Date.now() - start) / 1000) })
  yaz(s, result.engel ? `${item.ad}: ${result.engel.tur}` : `${item.ad}: ${level} geçti (${result.senaryo} senaryo).`)
  if (result.engel) return takil(result.engel)
  update((page) => {
    delete page.engel
    delete page.onceki
    if (is.seviye === "kural") delete page.kuralDegisen
    page.yazilan = page.yazilan && SEVIYE[page.yazilan] > SEVIYE[is.seviye] ? page.yazilan : is.seviye
    page.test[p.mod] = { seviye: page.yazilan, senaryo: result.senaryo!, zaman: now(), ...(result.kurallar?.length ? { kurallar: result.kurallar } : {}) }
  })
  Taban.takilanSil(p, item.ad)
  await commit(s, `${item.ad}: ${level}`, is.seviye === "kural" ? [`is-kurallari/${item.ad}.md`] : [])
}

/** Sayfanın kodundan ve çağırdığı servislerin kodundan iş kuralı taslakları çıkarır; onayı kullanıcı verir. */
async function kurallariOku(s: Surucu, item: Sayfa) {
  const p = s.proje
  s.sayfa = item.ad
  s.adim = `${item.ad}: iş kuralları koddan okunuyor`
  const out = path.join(p.test, "target", "flow", `${item.ad}-kurallar.json`)
  fs.rmSync(out, { force: true })
  fs.mkdirSync(path.dirname(out), { recursive: true })
  const result = await Kit.calistir(p, Kit.uiKok(p), "kural.mjs", ["--entry", item.dosya, "--butce", "60000", "--json", out], s.kontrol.signal, 60 * DAKIKA)
  if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
  const draft = fs.existsSync(out) ? (JSON.parse(fs.readFileSync(out, "utf8")) as Kurallar.Taslak) : undefined
  const silent = draft !== undefined && draft.failed > 0 && draft.failed === draft.requests
  if (silent) {
    // Model hiç yanıt vermediyse beklenir; ikinci kez aynı sayfada kalındıysa öteki sayfalara geçilir.
    const count = (s.kuralDeneme.get(item.ad) ?? 0) + 1
    s.kuralDeneme.set(item.ad, count)
    if (count < 2) throw new Gecici("Model iş kurallarını okuyamadı.")
  }
  const added = draft ? Kurallar.ekle(p, item.ad, draft) : 0
  const hata = silent ? "Model bu sayfanın kodundan kural çıkaramadı." : draft ? undefined : result.cikti.trim().split("\n").at(-1)?.slice(0, 300) || "Kod okunamadı."
  planYaz(p, (plan) => {
    const page = plan.sayfalar.find((other) => other.ad === item.ad)
    if (page) page.kuralOkuma = { zaman: now(), sunucu: Boolean(draft?.layers?.bff.root || draft?.layers?.be.root), ...(hata ? { hata } : {}) }
  })
  for (const [name, layer] of Object.entries(draft?.layers ?? {})) if (!layer.root && layer.note && p.sunucu[name as "bff" | "be"]) yaz(s, `${name.toUpperCase()} kodu alınamadı: ${layer.note}`)
  yaz(s, hata ? `${item.ad}: iş kuralları okunamadı. ${hata}` : `${item.ad}: ${added} iş kuralı önerildi${draft!.failed ? `; ${draft!.failed} parçada model yanıt vermedi` : ""}.`)
}

/** Biten bütün testleri tek seferde koşar. Düşen sayfa tek başına yeniden denenir; yine düşerse yapılacaklar listesine döner. */
async function topluKos(s: Surucu) {
  const p = s.proje
  const plan = planOku(p)
  const pages = plan.sayfalar.filter((item) => item.secili && item.engel?.mod !== p.mod && item.test[p.mod]).map((item) => item.ad)
  if (!plan.giris.test[p.mod]) throw new Dur("Önce açılış testi geçmeli.")
  const names = ["giris", ...pages]
  const start = Date.now()
  const failed = new Map<string, string[]>()
  let total = 0
  let passed = 0
  for (let at = 0; at < names.length; at += 100) {
    const group = names.slice(at, at + 100)
    s.adim = `Biten testlerin hepsi koşuluyor (${Math.min(at + 100, names.length)} / ${names.length} sayfa)`
    const from = Date.now()
    const result = await testKos(s, ["--max", "1", "--tags", group.map((name) => `@${name}`).join(" or ")], undefined, 6 * 60 * DAKIKA)
    if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
    if (ORTAK[result.durum]) throw ortakSorun(s, result.durum)
    s.ilerledi = true
    const lines = sonuclar(p, from)
    if (lines.length === 0) throw new Dur(`Toplu koşu sonuç vermedi: ${result.durum}. ${Kit.hataSatirlari(p, 600)}`)
    for (const line of lines) {
      total++
      const name = group.find((item) => line.tags.includes(`@${item}`)) ?? "giris"
      if (line.status === "PASSED") passed++
      else failed.set(name, [...(failed.get(name) ?? []), line.name])
    }
  }
  const dusen: { sayfa: string; senaryo: string }[] = []
  let kararsiz = 0
  for (const [name, scenarios] of failed) {
    s.adim = `${name}: tek başına yeniden koşuluyor`
    if ((await dogrula(s, name)).gecti) {
      yaz(s, `${name}: toplu koşuda düştü, tek başına geçti; test kararsız olabilir (${scenarios.join(", ")}).`)
      kararsiz += scenarios.length
    } else dusen.push(...scenarios.map((senaryo) => ({ sayfa: name, senaryo })))
  }
  planYaz(p, (next) => {
    next.toplu = { zaman: now(), mod: p.mod, sayfa: names.length, senaryo: total, gecen: passed, kararsiz, sure: Math.round((Date.now() - start) / 1000), dusen }
    for (const { sayfa } of dusen) {
      if (sayfa === "giris") delete next.giris.test[p.mod]
      for (const item of next.sayfalar) if (item.ad === sayfa) delete item.test[p.mod]
    }
  })
  yaz(s, `Toplu koşu: ${total} senaryodan ${passed} tanesi geçti${kararsiz ? `, ${kararsiz} tanesi yalnızca tek başına geçti` : ""}${dusen.length ? `; düşen sayfalar yeniden ele alınacak: ${[...new Set(dusen.map((item) => item.sayfa))].join(", ")}` : ""}.`)
}

/** Kitin her senaryodan sonra yazdığı sonuç satırları. */
function sonuclar(p: Kit.Proje, from: number) {
  const file = path.join(p.test, "target", "heal", "senaryo-sonuclari.jsonl")
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, "utf8").split(/\r?\n/).flatMap((line) => {
    try {
      const value = JSON.parse(line) as { name: string; status: string; tags: string[]; at: number }
      return value.at >= from ? [value] : []
    } catch {
      return []
    }
  })
}

// ---- lokal uygulama ----

const acikMi = async (url: string) => {
  try {
    // Kapalı uygulama bağlantıyı hemen reddeder; geç gelen yanıt büyük projenin ilk derlemesidir.
    const response = await Egress.siteFetch(url, AbortSignal.timeout(30_000))
    await response.body?.cancel()
    // Önündeki sunucu yanıt verse de uygulama ayakta değil.
    return ![502, 503, 504].includes(response.status)
  } catch (error) {
    if (error instanceof Egress.EgressBlockedError && !/çözülemedi/.test(error.message)) throw new Dur(error.message)
    return false
  }
}

async function uygulamaHazir(s: Surucu) {
  const p = s.proje
  const url = Kit.adres(p)
  if (await acikMi(url)) return
  // Elle başlatılan ilk denemede neden hemen söylenir; iş sürerken ya da gece çıkan kesintide beklenir.
  const Sorun = s.ilerledi || s.gece ? Gecici : Dur
  if (p.mod === "ortam") throw new Sorun(`Test ortamına ulaşılamıyor: ${url}`)
  if (!p.lokal.baslat.trim()) throw new Sorun(`UI çalışmıyor: ${url}. Uygulamayı başlatıp yeniden deneyin ya da ayarlara başlatma komutunu yazın.`)
  uiKapat(s)
  s.adim = "UI projesi başlatılıyor"
  let output = ""
  const env = { ...process.env, BROWSER: "none" }
  for (const name of Object.keys(env)) if (/^(OPENCODE_|KURUM_|ELECTRON_RUN_AS_NODE$)/i.test(name)) delete (env as NodeJS.ProcessEnv)[name]
  s.ui = spawn(p.lokal.baslat, { cwd: p.ui, env, shell: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
  let ended = false
  s.ui.once("error", (error) => ((output += error.message), (ended = true)))
  s.ui.once("close", () => (ended = true))
  for (const stream of [s.ui.stdout, s.ui.stderr]) stream?.setEncoding("utf8").on("data", (chunk: string) => (output = (output + chunk).slice(-4000)))
  for (let i = 0; i < 120 && !ended; i++) {
    if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
    if (await acikMi(url)) return
    await sleep(1000)
  }
  uiKapat(s)
  throw new Sorun(`UI başlatılamadı (${p.lokal.baslat}). ${Audit.mask(output.trim().slice(-400))}`)
}

function uiKapat(s: Surucu) {
  if (s.ui) Kit.sonlandir(s.ui.pid)
  s.ui = undefined
}
process.once("exit", () => {
  for (const s of suruculer.values()) uiKapat(s)
})

// ---- döngü ----

/** Durdurmanın nedeni: kullanıcı değil, gece penceresinin sonu. */
const GECE = "gece"
const SAAT = (ms: number) => new Date(ms).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })

const baskasi = (s: Surucu) => [...suruculer.values()].some((other) => other !== s && other.calisiyor)

/** Uygulama da model de yanıt veriyor mu? Veriyorsa aynı sayfada yinelenen sorun kesinti değildir. */
async function ayakta(s: Surucu) {
  if (!(await acikMi(Kit.adres(s.proje)).catch(() => false))) return false
  const response = await fetch(Kit.gecit.adres, {
    method: "POST",
    headers: { authorization: `Bearer ${Kit.gecit.anahtar}`, "content-type": "application/json" },
    body: JSON.stringify({ messages: [{ role: "user", content: "Yalnızca tamam yaz." }] }),
    signal: AbortSignal.any([s.kontrol.signal, AbortSignal.timeout(2 * DAKIKA)]),
  }).catch(() => undefined)
  return response?.ok === true
}

/** Geçici sorunda bekler; "Şimdi dene" ya da "Durdur" beklemeyi bitirir. */
function bekle(s: Surucu, neden: string, sure: number) {
  // Gece penceresi beklerken biterse beklemenin sonu gelmeden durulur.
  const ms = s.gece ? Math.max(1000, Math.min(sure, s.gece.bitir - Date.now())) : sure
  yaz(s, `${neden} Saat ${SAAT(Date.now() + ms)} olunca yeniden denenecek.`)
  s.adim = ""
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      s.kontrol.signal.removeEventListener("abort", done)
      s.bekleme = undefined
      resolve()
    }
    const timer = setTimeout(done, ms)
    s.bekleme = { neden, bitis: Date.now() + ms, uyandir: done }
    s.kontrol.signal.addEventListener("abort", done, { once: true })
  })
}

async function dongu(s: Surucu) {
  if (s.calisiyor) return
  s.calisiyor = true
  s.hata = false
  s.not = ""
  s.ilerledi = false
  s.komut = undefined
  s.kuralDeneme.clear()
  s.kontrol = new AbortController()
  const start = Date.now()
  let deneme = 0
  let ayni = { sayfa: "", sayi: 0 }
  let hazir = false
  let tamamlandi = false
  let toplandi = false
  try {
    if (s.yenile) await araclariYenile(s)
    for (;;) {
      if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
      // Süren sayfa bitirilir, yenisine başlanmaz.
      if (s.gece && Date.now() >= s.gece.bitir) throw new Dur("Gece çalışmasının süresi doldu.")
      try {
        if (!hazir) {
          await komutDenetle(s)
          await uygulamaHazir(s)
          if (s.proje.mod === "ortam") await yokla(s.proje).catch(() => {})
          // Kesintiden sonra yinelenmez: o sırada açık olan sayfanın dosyaları yerinde kalmalı.
          if (!tamamlandi) await tamamla(s)
          hazir = tamamlandi = true
        }
        for (let ad = s.ekle.shift(); ad !== undefined; ad = s.ekle.shift()) await idEkle(s, ad)
        for (; s.oku.length > 0; s.oku.shift()) {
          const page = planOku(s.proje).sayfalar.find((item) => item.ad === s.oku[0])
          if (page) await kurallariOku(s, page)
        }
        if (s.hepsi) {
          s.sayfa = undefined
          await topluKos(s)
          s.hepsi = false
          deneme = 0
          continue
        }
        const is = siradaki(s.proje, planOku(s.proje))
        // Gece işin sonunda bir kez hepsi birlikte koşulur: sonraki sayfa öncekini bozmuş olabilir.
        if (!is && s.gece && !toplandi && planOku(s.proje).giris.test[s.proje.mod]) {
          toplandi = s.hepsi = true
          continue
        }
        if (!is) break
        s.sayfa = s.oturum = undefined
        await yap(s, is)
        deneme = 0
        ayni = { sayfa: "", sayi: 0 }
      } catch (error) {
        const wait = s.gece ? GECIKME[Math.min(deneme, GECIKME.length - 1)] : GECIKME[deneme]
        if (!(error instanceof Gecici) || s.kontrol.signal.aborted) throw error
        const sayfa = s.sayfa && s.sayfa !== "giris" ? s.sayfa : ""
        s.sayfa = undefined
        ayni = { sayfa, sayi: sayfa && sayfa === ayni.sayfa ? ayni.sayi + 1 : 1 }
        if (sayfa && ayni.sayi >= 3 && (await ayakta(s))) {
          // Bir sayfa bütün geceyi harcamasın.
          planYaz(s.proje, (plan) => {
            const page = plan.sayfalar.find((item) => item.ad === sayfa)
            if (page) page.engel = { tur: "Tamamlanamadı", neden: `Üç denemede de aynı sorun çıktı: ${message(error)}`, mod: s.proje.mod, zaman: now() }
          })
          if (Taban.acik(s.proje)?.sayfa === sayfa) {
            Taban.kenaraAl(s.proje, sayfa)
            Taban.kapat(s.proje)
          }
          yaz(s, `${sayfa}: üç denemede tamamlanamadı, öteki sayfalara geçiliyor.`)
          deneme = 0
          continue
        }
        if (wait === undefined) throw new Dur(`${message(error)} ${deneme} kez yeniden denendi, düzelmedi.`)
        deneme++
        hazir = false
        if (deneme === 1) Haber.ver(s.proje.test, "Test otomasyonu bekliyor", message(error))
        await bekle(s, message(error), wait)
      }
    }
    if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
    const plan = planOku(s.proje)
    s.not = sonuc(s.proje, plan)
    // Her şey bittiyse sürdürülecek iş yoktur.
    s.acik = !s.gece && plan.sayfalar.some((item) => item.secili && !gecti(s.proje, item, s.proje.derinlik))
  } catch (error) {
    s.acik = false
    s.hata = !s.kontrol.signal.aborted && message(error) !== "Gece çalışmasının süresi doldu."
    s.not = s.kontrol.signal.reason === GECE ? "Gece çalışmasının süresi doldu." : message(error)
    yaz(s, s.not)
  } finally {
    // Dosya kilitli ya da plan bozuk olsa da sürücü "çalışıyor" halinde kalmaz; kalsaydı bütün projelerin gecesi dururdu.
    kapanis(s, () => {
      // Yarıda kesilen sayfanın dosyaları kenara konur; sürdürülünce geri gelir.
      const open = Taban.acik(s.proje)
      if (!open || open.sayfa === "giris") return
      Taban.kenaraAl(s.proje, open.sayfa)
      Taban.kapat(s.proje)
    })
    kapanis(s, () => uiKapat(s))
    kapanis(s, () => bitirHaberi(s, start))
    s.calisiyor = false
    s.ekle = []
    s.oku = []
    s.hepsi = false
    s.izin = false
    s.adim = ""
    s.sayfa = s.oturum = s.bekleme = s.gece = undefined
  }
}

function kapanis(s: Surucu, is: () => void) {
  try {
    is()
  } catch (error) {
    s.hata = true
    s.not = `${s.not ? `${s.not} ` : ""}${message(error)}`
    yaz(s, message(error))
  }
}

/** Gece özetini plana yazar ve kullanıcıya haber verir; kendi durdurduğu iş için haber gerekmez. */
function bitirHaberi(s: Surucu, start: number) {
  const since = (time: string | undefined) => time !== undefined && Date.parse(time) >= start
  const { sayfalar } = planOku(s.proje)
  const done = sayfalar.filter((item) => since(item.test[s.proje.mod]?.zaman)).map((item) => item.ad)
  const stuck = sayfalar.filter((item) => since(item.engel?.zaman)).map((item) => item.ad)
  const summary = [done.length ? `${done.length} sayfa geçti` : "", stuck.length ? `${stuck.length} sayfa takıldı` : "", s.not].filter(Boolean).join(". ").replace(/\.\. /g, ". ")
  if (s.gece)
    planYaz(s.proje, (plan) => {
      const own = plan.geceler?.at(-1)
      if (own && !own.bitir) Object.assign(own, { bitir: now(), gecen: done, takilan: stuck, not: s.not })
    })
  if (s.not === "Durduruldu." || (Date.now() - start < 20_000 && !s.hata)) return
  Haber.ver(s.proje.test, s.gece ? "Gece çalışması bitti" : s.hata ? "Test otomasyonu durdu" : /bekliyor\.$/.test(s.not) ? "Test otomasyonu sizi bekliyor" : "Test otomasyonu bitti", summary)
}

// ---- kendiliğinden başlama ----

/** İçinde bulunulan çalışma penceresi; gece yarısını aşan pencere başladığı güne aittir. */
export function pencere(zaman: Kit.Proje["zaman"], simdi = Date.now()) {
  const at = (day: number, clock: string) => {
    const date = new Date(simdi)
    date.setDate(date.getDate() + day)
    const [hour, minute] = clock.split(":").map(Number)
    date.setHours(hour!, minute!, 0, 0)
    return date
  }
  for (const day of [0, -1]) {
    const basla = at(day, zaman.basla)
    const same = at(day, zaman.bitir)
    const bitir = same > basla ? same : at(day + 1, zaman.bitir)
    if (zaman.gunler.includes(basla.getDay() || 7) && +basla <= simdi && simdi < +bitir) return { basla: +basla, bitir: +bitir }
  }
}
/** Bir sonraki başlangıç; ekranda gösterilir. */
export function sonrakiBaslama(zaman: Kit.Proje["zaman"], simdi = Date.now()) {
  for (let day = 0; day < 8; day++) {
    const date = new Date(simdi)
    date.setDate(date.getDate() + day)
    const [hour, minute] = zaman.basla.split(":").map(Number)
    date.setHours(hour!, minute!, 0, 0)
    if (+date > simdi && zaman.gunler.includes(date.getDay() || 7)) return +date
  }
}

setInterval(() => {
  for (const s of suruculer.values())
    // Uzun süren sayfa mesai saatine taşmasın; dosyaları kenara konur, sonraki gece kaldığı yerden sürer.
    if (s.gece && s.calisiyor && Date.now() > s.gece.bitir + 20 * DAKIKA) s.kontrol.abort(GECE)
  for (const p of Kit.projeler()) {
    const w = p.zaman.acik && fs.existsSync(p.test) ? pencere(p.zaman) : undefined
    if (!w) continue
    const s = surucu(p)
    if (s.sonGece === w.basla || s.calisiyor || baskasi(s)) continue
    s.sonGece = w.basla
    try {
      const saved = planOku(p)
      if (saved.sayfalar.length === 0 || saved.durdurulan === w.basla) continue
      denetle(p)
      planYaz(p, (plan) => {
        delete plan.giris.engel
        plan.geceler = [...(plan.geceler ?? []).slice(-29), { basla: now(), gecen: [], takilan: [] }]
      })
      s.gece = w
      s.acik = true
      yaz(s, `Gece çalışması başladı; saat ${SAAT(w.bitir)} olunca yeni sayfaya başlanmayacak.`)
      void dongu(s)
    } catch (error) {
      s.not = message(error)
      s.hata = true
      Haber.ver(p.test, "Gece çalışması başlayamadı", s.not)
    }
  }
}, 15_000).unref()

/** Sırayı başlatmadan tek bir iş yapar: bütün testleri koşmak ya da bir sayfanın kurallarını okumak. */
async function tekIs(s: Surucu, is: (s: Surucu) => Promise<void>) {
  s.calisiyor = true
  s.hata = false
  s.not = ""
  s.ilerledi = false
  s.komut = undefined
  s.kuralDeneme.clear()
  s.kontrol = new AbortController()
  const start = Date.now()
  try {
    if (is === topluKos) {
      await komutDenetle(s)
      await uygulamaHazir(s)
    }
    await is(s)
    s.not = sonuc(s.proje, planOku(s.proje))
  } catch (error) {
    s.hata = !s.kontrol.signal.aborted
    s.not = message(error)
    yaz(s, s.not)
  } finally {
    kapanis(s, () => uiKapat(s))
    kapanis(s, () => bitirHaberi(s, start))
    s.calisiyor = false
    s.adim = ""
    s.sayfa = undefined
    if (s.acik) void dongu(s)
  }
}

/** Test klasörü daha önce açılmışsa araç listesi eskidir; süren sohbetler kesilmeden tazelenir. */
async function araclariYenile(s: Surucu) {
  await Kit.araclariTazele()
  s.yenile = false
}

/** Gönderilen modüller ortama çıktı mı bakar; çıkanın sayfaları koşulabilir olur. */
async function yokla(p: Kit.Proje) {
  const s = surucu(p)
  for (const modul of Object.values(planOku(p).moduller)) {
    if (modul.durum !== "gonderildi" && modul.durum !== "birlesti") continue
    const merged = modul.durum === "birlesti" || (await UiDepo.birlestiMi(p, modul))
    const live = await UiDepo.ortamdaMi(p, modul.idler)
    const durum = live.ortamda ? "ortamda" : merged ? "birlesti" : "gonderildi"
    const not = live.ortamda ? undefined : `${merged ? "Dal birleşti" : "Dal henüz birleşmedi"}; ortamda ${live.toplam} test-id'den ${live.bulunan} tanesi görünüyor (${live.okunan} dosyaya bakıldı).`
    planYaz(p, (plan) => (plan.moduller[modul.ad] = { ...plan.moduller[modul.ad]!, durum, not, zaman: now() }))
    if (durum !== modul.durum) yaz(s, `${modul.ad}: ${durum === "ortamda" ? "test-id'ler test ortamında." : "dal birleşti, ortama çıkması bekleniyor."}`)
  }
}

let yoklaniyor = false
setInterval(async () => {
  if (yoklaniyor) return
  yoklaniyor = true
  try {
    for (const s of suruculer.values()) {
      if (!s.acik || s.calisiyor || s.proje.mod !== "ortam") continue
      await yokla(s.proje).catch((error) => (s.not = message(error)))
      // Yoklama ağda beklerken kullanıcı durdurmuş ya da başka bir proje başlamış olabilir.
      if (s.acik && !s.calisiyor && !baskasi(s) && siradaki(s.proje, planOku(s.proje))) void dongu(s)
    }
  } finally {
    yoklaniyor = false
  }
}, 5 * 60_000).unref()

// ---- arayüzün kullandığı işlemler ----

const surucuBilgi = (p: Kit.Proje) => ({ edge: WebSurucu.anlat("edge", p.tarayici === "edge" ? p.surucu : "").metin, chrome: WebSurucu.anlat("chrome", p.tarayici === "chrome" ? p.surucu : "").metin })

/** Sohbette istenen parolanın kasadaki adı. İstekten sonra kullanıcı ya da veritabanının adresi değiştiyse istek geçersizdir. */
function parolaYeri(istek: Record<string, unknown>) {
  if (istek.tur === "veritabani") {
    const k = Veri.oku().kaynaklar.find((item) => item.ad === text(istek.ad))
    return k && Veri.hesap(k) === text(istek.hesap, 2000) ? Veri.parolaAdi(k) : undefined
  }
  const p = Kit.projeBul(text(istek.klasor))
  return p && p.kullanici === text(istek.ad) ? Kit.parolaAdi(p.test) : undefined
}
export function parolaDurumu(istek: Record<string, unknown>) {
  const yer = parolaYeri(istek)
  return { gecerli: yer !== undefined, kayitli: yer !== undefined && Keys.has(yer) }
}
/** Sohbette yazılan parola yalnızca buradan geçer: modele, günlüğe ve ayar dosyasına girmez. */
export async function parolaYaz(body: Record<string, unknown>) {
  const parola = typeof body.parola === "string" ? body.parola : ""
  if (!parola) throw new OtomasyonError("Parolayı yazın.")
  const yer = parolaYeri(body)
  if (!yer) throw new OtomasyonError("Bu istek eskidi: kullanıcı ya da veritabanının adresi sonradan değişti. Ajan yeniden isteyince o alana yazın.")
  await Keys.set(yer, parola)
}

/** `taze`: sürücü yeniden aranır; kullanıcı dosyayı az önce koymuş olabilir. */
export function durum(folder: string, taze = false) {
  if (taze) for (const tarayici of ["edge", "chrome"] as const) WebSurucu.ara(tarayici, true)
  const p = Kit.projeBul(folder)
  const bulunan = Kit.bulunan()
  if (!p) {
    const inside = (name: string) => fs.existsSync(path.join(folder, name))
    // Açık klasör UI projesiyse testler onun yanına, ayrı bir klasöre kurulur.
    const ui = inside("package.json") && !inside("pom.xml")
    const empty = Kit.bosProje(ui ? path.join(path.dirname(folder), `${path.basename(folder)}-testleri`) : folder)
    const suggestion = ui ? Kit.uiOneri(folder) : undefined
    return { ayar: { ...empty, ui: ui ? folder : "", ...(suggestion ? { lokal: { adres: suggestion.adres, baslat: suggestion.baslat } } : {}) }, kayitli: false, bulunan, surucuBilgi: surucuBilgi(empty), parola: false, veritabanlari: Veri.oku().kaynaklar.map((item) => ({ ad: item.ad, sema: item.sema })) }
  }
  const s = surucu(p)
  const plan = planOku(p)
  return {
    ayar: p,
    kayitli: true,
    bulunan,
    surucuBilgi: surucuBilgi(p),
    veritabanlari: Veri.oku().kaynaklar.map((item) => ({ ad: item.ad, sema: item.sema })),
    parola: Keys.has(Kit.parolaAdi(p.test)),
    plan: {
      giris: plan.giris,
      yontem: plan.yontem,
      moduller: Object.values(plan.moduller),
      toplu: plan.toplu,
      gece: plan.geceler?.at(-1),
      sayfalar: plan.sayfalar.map((item) => {
        const rules = Kurallar.oku(p, item.ad)
        const count = (durum: Kurallar.Durum) => rules.filter((rule) => rule.durum === durum).length
        return {
          ...item,
          bekleyen: bekleyen(p, plan, item),
          tamam: gecti(p, item, p.derinlik),
          kismi: gecti(p, item, "acilis"),
          kural: { taslak: count("taslak"), onayli: count("onayli"), red: count("red"), testli: item.test[p.mod]?.kurallar?.length ?? 0, okunamadi: p.derinlik === "kural" && kuralDurumu(p, item) === "okunamadi" },
          servis: Servis.varMi(p, item.ad),
        }
      }),
    },
    sonraki: p.zaman.acik ? sonrakiBaslama(p.zaman) : undefined,
    surucu: {
      acik: s.acik, calisiyor: s.calisiyor, adim: s.adim, sayfa: s.sayfa, oturum: s.oturum, izin: s.izin, not: s.not, hata: s.hata, ekle: s.ekle, oku: s.oku, gece: s.gece, komut: s.komut,
      bekleme: s.bekleme && { neden: s.bekleme.neden, bitis: s.bekleme.bitis }, gunluk: s.gunluk.slice(-30),
    },
  }
}

/** Kullanım özeti için: her test projesinin sayfaları ve toplamları. */
export const projeler = () =>
  Kit.projeler().flatMap((p) => {
    if (!fs.existsSync(planFile(p))) return []
    const plan = planOku(p)
    const pages = plan.sayfalar.filter((item) => item.secili)
    return [
      {
        klasor: p.test,
        toplam: pages.length,
        tamam: pages.filter((item) => gecti(p, item, p.derinlik)).length,
        senaryo: pages.reduce((sum, item) => sum + (item.test[p.mod]?.senaryo ?? 0), plan.giris.test[p.mod]?.senaryo ?? 0),
        kural: pages.reduce((sum, item) => sum + (item.test[p.mod]?.kurallar?.length ?? 0), 0),
        sure: pages.reduce((sum, item) => sum + (item.olcum?.sure ?? 0), 0),
        toplu: plan.toplu?.mod === p.mod ? plan.toplu : undefined,
        gecisler: pages.flatMap((item) => (item.test[p.mod] ? [Date.parse(item.test[p.mod]!.zaman)] : [])),
      },
    ]
  })

const text = (value: unknown, limit = 500) => String(value ?? "").trim().slice(0, limit)

export async function ayarla(body: Record<string, unknown>) {
  const input = (body.ayar ?? {}) as Record<string, any>
  const test = text(input.test)
  if (!path.isAbsolute(test)) throw new OtomasyonError("Test projesinin klasörünü tam yol olarak yazın.")
  const before = Kit.proje(test)
  if (before && surucu(before).calisiyor) throw new OtomasyonError("Önce çalışan işi durdurun.")
  const empty = Kit.bosProje(test)
  const value: Kit.Proje = {
    test: path.resolve(test),
    mod: input.mod === "ortam" ? "ortam" : "lokal",
    ui: text(input.ui),
    lokal: { adres: text(input.lokal?.adres), baslat: text(input.lokal?.baslat) },
    ortam: { adres: text(input.ortam?.adres), dal: text(input.ortam?.dal) || empty.ortam.dal, alt: text(input.ortam?.alt).replace(/\\/g, "/").replace(/^\/|\/$/g, "") },
    paket: text(input.paket) || empty.paket,
    tarayici: input.tarayici === "chrome" ? "chrome" : "edge",
    surucu: text(input.surucu),
    java: text(input.java),
    maven: text(input.maven),
    mavenAyar: text(input.mavenAyar),
    kullanici: text(input.kullanici, 200),
    derinlik: input.derinlik === "acilis" || input.derinlik === "kural" ? input.derinlik : "ana",
    kaynaklar: Array.isArray(input.kaynaklar) ? input.kaynaklar.map(String).filter((ad) => Veri.oku().kaynaklar.some((item) => item.ad === ad)) : [],
    sunucu: { bff: text(input.sunucu?.bff), be: text(input.sunucu?.be) },
    zaman: before?.zaman ?? empty.zaman,
    ...(before?.komut ? { komut: before.komut } : {}),
  }
  if (!/^[a-z_]\w*(\.[a-z_]\w*)+$/.test(value.paket)) throw new OtomasyonError("Java paketi com.ornek.testler biçiminde olmalı.")
  if (value.ortam.alt.split("/").includes("..")) throw new OtomasyonError("Depo içindeki klasör geçersiz.")
  for (const [label, file] of [["Tarayıcı sürücüsü", value.surucu], ["Java klasörü", value.java], ["Maven", value.maven], ["settings.xml", value.mavenAyar]] as const)
    if (file && !fs.existsSync(file)) throw new OtomasyonError(`${label} bulunamadı: ${file}`)
  for (const code of [value.sunucu.bff, value.sunucu.be]) {
    if (path.isAbsolute(code) && !fs.existsSync(code)) throw new OtomasyonError(`Sunucu kodunun klasörü bulunamadı: ${code}`)
    if (!code || path.isAbsolute(code)) continue
    const [, adres, dal] = /^(.*?)(?:#([^#]*))?$/.exec(code)!
    if (dal !== undefined && !/^(?!-)[\w./-]+$/.test(dal)) throw new OtomasyonError(`Sunucu kodunun dalı geçersiz: ${dal}`)
    await UiDepo.adresDenetle(adres!)
  }
  denetle(value)
  // Arayüz kaydettikten sonra bu klasörü açar.
  fs.mkdirSync(value.test, { recursive: true })
  // Parola kullanıcının kendisine aittir: ad değişince silinir. Yeni kullanıcı eski parolayla denenseydi hesabı kilitlenebilirdi.
  const kullaniciDegisti = before !== undefined && before.kullanici.toLowerCase() !== value.kullanici.toLowerCase()
  if (typeof body.parola === "string" && body.parola) await Keys.set(Kit.parolaAdi(value.test), body.parola)
  else if (body.parola === null || kullaniciDegisti) await Keys.set(Kit.parolaAdi(value.test), undefined)
  Kit.kaydet(value)
  const s = surucu(value)
  // Yeni proje ya da veritabanı seçimi ajanın araç listesini değiştirir.
  s.yenile ||= before === undefined || before.kaynaklar.join() !== value.kaynaklar.join()
  // Sayfalar ve test-id sayıları kaynağa göre değişir; kaynak değiştiyse yeniden okunur.
  const source = (item: Kit.Proje) => JSON.stringify([item.mod, item.ui, item.mod === "ortam" ? item.ortam.dal : ""])
  if (!before || source(before) !== source(value) || planOku(value).sayfalar.length === 0) void kesfet(value).catch(() => {})
  return {}
}

export async function islem(body: Record<string, unknown>) {
  const p = Kit.projeBul(text(body.klasor))
  if (!p) throw new OtomasyonError("Önce test otomasyonu ayarlarını kaydedin.")
  const s = surucu(p)
  const ad = text(body.ad)
  const modul = () => {
    const found = planOku(p).moduller[ad]
    if (!found) throw new OtomasyonError("Modül bulunamadı.")
    return found
  }
  const surdur = () => {
    if (!s.acik || s.calisiyor) return
    if (!baskasi(s)) return void dongu(s)
    // Test ortamı akışı beş dakikada bir yeniden bakar; lokal akışta sıra kullanıcıdadır.
    if (p.mod === "ortam") return
    s.acik = false
    s.not = "Başka bir test projesi çalışıyor; bitince Devam et'e basın."
  }
  const sayfa = () => {
    const found = planOku(p).sayfalar.find((item) => item.ad === ad)
    if (!found) throw new OtomasyonError("Sayfa bulunamadı.")
    return found
  }
  const baskaVar = () => {
    if (baskasi(s)) throw new OtomasyonError("Başka bir test projesi çalışıyor; önce onu durdurun.")
  }
  switch (body.islem) {
    case "kesfet":
      void kesfet(p).catch(() => {})
      return {}
    case "baslat": {
      denetle(p)
      if (!s.calisiyor && planOku(p).sayfalar.length === 0) throw new OtomasyonError("Önce sayfaları bulun.")
      baskaVar()
      WebSurucu.ara(p.tarayici, true)
      // Açılış testi engeli yeniden denemekle açılır.
      planYaz(p, (plan) => delete plan.giris.engel)
      s.acik = true
      void dongu(s)
      return {}
    }
    case "durdur": {
      s.acik = false
      s.kontrol.abort()
      // Gece penceresi içinde durdurulan iş o gece kendiliğinden yeniden başlamaz.
      const w = pencere(p.zaman)
      if (w) {
        s.sonGece = w.basla
        planYaz(p, (plan) => (plan.durdurulan = w.basla))
      }
      return {}
    }
    case "mod": {
      if (s.calisiyor) throw new OtomasyonError("Önce çalışan işi durdurun.")
      const next = { ...p, mod: ad === "ortam" ? ("ortam" as const) : ("lokal" as const) }
      denetle(next)
      Kit.kaydet(next)
      s.acik = false
      s.not = ""
      s.proje = next
      // Id sayıları kaynağa göre değişir: lokal klasör ile test ortamının dalı aynı olmayabilir.
      if (planOku(p).sayfalar.length) void kesfet(next).catch(() => {})
      return {}
    }
    case "sec": {
      const names = new Set(Array.isArray(body.sayfalar) ? body.sayfalar.map(String) : [])
      planYaz(p, (plan) => plan.sayfalar.forEach((item) => (names.has(item.ad) ? (item.secili = body.secili === true) : undefined)))
      return {}
    }
    case "adres": {
      const rota = adresOku(body.rota)
      if (s.calisiyor && s.sayfa === ad) throw new OtomasyonError("Bu sayfa şu an yazılıyor; bitince ya da durdurunca değiştirin.")
      planYaz(p, (plan) => {
        const page = plan.sayfalar.find((item) => item.ad === ad)
        if (!page) throw new OtomasyonError("Sayfa bulunamadı.")
        adresle(page, rota)
        page.rotaElle = true
      })
      surdur()
      return {}
    }
    case "sayfa-ekle": {
      const root = Kit.uiKok(p)
      const file = path.resolve(root, text(body.dosya, 400).replace(/^"|"$/g, ""))
      const dosya = path.relative(root, file).replace(/\\/g, "/")
      if (dosya.startsWith("..") || path.isAbsolute(dosya) || !/\.[jt]sx?$/.test(dosya) || !fs.existsSync(file))
        throw new OtomasyonError("Sayfanın dosyası UI projesinde bulunamadı. Yolu projenin kök klasörüne göre yazın, örneğin src/pages/LimitPage.tsx")
      const rota = adresOku(body.rota)
      const pages = planOku(p).sayfalar
      const same = pages.find((item) => item.dosya === dosya)
      if (same) throw new OtomasyonError(`Bu sayfa listede var: ${same.ad}`)
      const name = sayfaAdi(dosya, pages.map((item) => item.ad))
      const planFile = path.join(p.test, "target", "flow", `${name}-plan.json`)
      const audit = await Kit.calistir(p, root, "audit-testids.mjs", ["--ui", root, "--entry", dosya, "--page", name, "--plan", planFile], undefined, 120_000)
      if (audit.kod !== 0) throw new OtomasyonError(`Sayfa okunamadı. ${audit.cikti.trim().split("\n").at(-1)?.slice(0, 200)}`)
      const items = Kit.plan(p, name)?.items ?? []
      const open = items.filter((item) => !item.existing)
      const parts = rota.split("/").filter((part) => part && !part.startsWith(":"))
      planYaz(p, (plan) =>
        plan.sayfalar.push({
          ad: name,
          modul: (parts.length > 1 ? parts[0]! : "genel").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "genel",
          rota,
          dosya,
          parametreli: rota.includes("/:"),
          rotaElle: true,
          elle: true,
          secili: true,
          id: { toplam: items.length, var: items.length - open.length, eklenebilir: open.filter((item) => item.apply).length, elle: open.filter((item) => !item.apply).length },
          test: {},
        }),
      )
      yaz(s, `${name} sayfası elle eklendi.`)
      surdur()
      return { ad: name }
    }
    case "sayfa-sil":
      if (s.calisiyor && s.sayfa === ad) throw new OtomasyonError("Bu sayfa şu an yazılıyor; bitince ya da durdurunca kaldırın.")
      planYaz(p, (plan) => (plan.sayfalar = plan.sayfalar.filter((item) => item.ad !== ad || !item.elle)))
      return {}
    case "one-al":
      planYaz(p, (plan) => plan.sayfalar.sort((a, b) => Number(b.ad === ad) - Number(a.ad === ad)))
      return {}
    case "yeniden":
      planYaz(p, (plan) => {
        const page = plan.sayfalar.find((item) => item.ad === ad)
        if (!page?.engel) return
        page.onceki = { tur: page.engel.tur, neden: page.engel.neden }
        delete page.engel
      })
      surdur()
      return {}
    case "simdi-dene":
      s.bekleme?.uyandir()
      return {}
    case "komut-onay": {
      // Yalnızca gösterilen hali onaylanır; dosya bu arada değiştiyse yenisi gösterilir.
      const satirlar = await Kit.projeKomutlari(p)
      const iz = Kit.komutIzi(satirlar)
      s.komut = iz === "" || iz === text(body.iz) ? undefined : { iz, satirlar }
      if (iz === "" || s.komut) throw new OtomasyonError("Projenin test komutu bu arada değişti; yeniden bakın.")
      const next = { ...Kit.proje(p.test)!, komut: iz }
      Kit.kaydet(next)
      s.proje = next
      if (!s.calisiyor) Object.assign(s, { not: "Projenin test komutu onaylandı; başlatabilirsiniz.", hata: false })
      Audit.write("otomasyon", { islem: "komut-onay", komut: satirlar.map(([name, item]) => `${name}=${item}`).join("; ").slice(0, 500) })
      return {}
    }
    case "hepsini-kos":
      if (!planOku(p).giris.test[p.mod]) throw new OtomasyonError("Henüz geçen bir test yok.")
      baskaVar()
      s.hepsi = true
      if (!s.calisiyor) {
        // Yalnızca koşar; bekleyen sayfaları yazmaya başlamaz.
        void tekIs(s, topluKos)
        s.hepsi = false
      }
      return {}
    case "kural-goster":
      sayfa()
      return { kurallar: Kurallar.oku(p, ad), kod: Kurallar.kod(p, ad), notlar: sayfa().kuralNot ?? {}, okuma: sayfa().kuralOkuma, testli: sayfa().test[p.mod]?.kurallar ?? [], dosya: Kurallar.dosya(p, ad) }
    case "kural-karar": {
      sayfa()
      if (s.calisiyor && s.sayfa === ad) throw new OtomasyonError("Bu sayfa şu an yazılıyor; bitince onaylayın.")
      const changed = new Set(Kurallar.karar(p, ad, Array.isArray(body.kurallar) ? (body.kurallar as Record<string, unknown>[]) : []))
      planYaz(p, (plan) => {
        const page = plan.sayfalar.find((item) => item.ad === ad)!
        const written = new Set(page.kuralDegisen)
        for (const mod of ["lokal", "ortam"] as const) {
          const own = page.test[mod]
          if (!own?.kurallar || changed.size === 0) continue
          for (const no of own.kurallar) if (changed.has(no)) written.add(no)
          // Metni değişen kuralın eski testi artık o kuralı sınamaz.
          page.test[mod] = { ...own, kurallar: own.kurallar.filter((no) => !changed.has(no)) }
        }
        if (written.size) page.kuralDegisen = [...written]
        for (const no of changed) delete page.kuralNot?.[no]
        // Kod okunamadıysa ve kullanıcı kural eklemeden onayladıysa bu sayfa kuralsızdır.
        if (page.kuralOkuma?.hata) page.kuralOkuma = { zaman: now(), ...(page.kuralOkuma.sunucu ? { sunucu: true } : {}) }
      })
      const rules = Kurallar.oku(p, ad)
      Audit.write("otomasyon", { islem: "kural-onay", sayfa: ad, onayli: rules.filter((item) => item.durum === "onayli").length, red: rules.filter((item) => item.durum === "red").length })
      surdur()
      return {}
    }
    case "kural-not-sil":
      planYaz(p, (plan) => delete plan.sayfalar.find((item) => item.ad === ad)?.kuralNot?.[text(body.no, 10)])
      surdur()
      return {}
    case "kural-oku":
      sayfa()
      if (s.calisiyor) {
        if (!s.oku.includes(ad)) s.oku.push(ad)
        return { sirada: true }
      }
      baskaVar()
      denetle(p)
      void tekIs(s, () => kurallariOku(s, sayfa()))
      return {}
    case "servisler":
      sayfa()
      return { uclar: Servis.uclar(p, ad).map(({ yanit, ...item }) => ({ ...item, yanit: yanit?.slice(0, 20_000) })) }
    case "zaman": {
      const input = (body.zaman ?? {}) as Record<string, unknown>
      const clock = (value: unknown) => {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text(value, 5))) throw new OtomasyonError("Saati 20:00 biçiminde yazın.")
        return text(value, 5)
      }
      const zaman = { acik: input.acik === true, basla: clock(input.basla), bitir: clock(input.bitir), gunler: (Array.isArray(input.gunler) ? input.gunler.map(Number) : []).filter((day) => day >= 1 && day <= 7) }
      if (zaman.basla === zaman.bitir) throw new OtomasyonError("Başlama ve bitiş saati farklı olmalı.")
      if (zaman.acik && zaman.gunler.length === 0) throw new OtomasyonError("En az bir gün seçin.")
      const next = { ...p, zaman }
      Kit.kaydet(next)
      s.proje = next
      // Ayar değişince içinde bulunulan pencere yeniden değerlendirilir; süren gece ikinci kez başlatılmaz.
      s.sonGece = s.gece ? pencere(zaman)?.basla : undefined
      planYaz(p, (plan) => delete plan.durdurulan)
      return { sonraki: zaman.acik ? sonrakiBaslama(zaman) : undefined }
    }
    case "rapor":
      return Rapor.hazirla(p, planOku(p), (item) => gecti(p, item, p.derinlik))
    case "id-ekle":
      if (p.mod !== "lokal") throw new OtomasyonError("Bu işlem lokal akış içindir.")
      // İş sürerken verilen onay, elindeki sayfa bitince uygulanır: test koşarken UI kodu değişmez.
      if (s.calisiyor) {
        if (!s.ekle.includes(ad)) s.ekle.push(ad)
        return { sirada: true }
      }
      await idEkle(s, ad)
      surdur()
      return {}
    case "id-goster": {
      if (p.mod === "ortam") return { fark: await UiDepo.fark(p, modul()) }
      const pages = planOku(p).sayfalar.filter((item) => item.secili && item.modul === ad && item.id.eklenebilir > 0)
      return { idler: pages.flatMap((page) => (Kit.plan(p, page.ad)?.items ?? []).filter((item) => !item.existing && !item.applied && item.apply).map((item) => ({ sayfa: page.ad, dosya: item.file, satir: item.line, eleman: item.tag, id: item.proposedExpr ?? item.proposed ?? "" }))) }
    }
    case "gonder": {
      const current = modul()
      if (current.durum !== "hazir") throw new OtomasyonError("Bu modül zaten gönderildi.")
      const sent = await UiDepo.gonder(p, current)
      planYaz(p, (plan) => (plan.moduller[ad] = sent))
      Audit.write("otomasyon", { islem: "gonder", modul: ad, dal: sent.dal })
      yaz(s, `${ad}: ${sent.dal} dalı gönderildi. Pull request'i açıp test ortamının dalına birleştirin.`)
      return { modul: sent }
    }
    case "yokla":
      await yokla(p)
      surdur()
      return {}
    case "ortamda":
      modul()
      planYaz(p, (plan) => (plan.moduller[ad] = { ...plan.moduller[ad]!, durum: "ortamda", not: "Ortama çıktığını siz bildirdiniz.", zaman: now() }))
      surdur()
      return {}
  }
  throw new OtomasyonError("Bilinmeyen işlem.")
}

// Sohbetteki test_otomasyonu aracı ekranla aynı işlevleri kullanır.
Kit.yonetim.bagli = { durum, ayarla, islem }
