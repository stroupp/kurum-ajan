export * as Otomasyon from "./otomasyon"

import { Eye } from "@opencode/core/kurum/eye"
import { Kit } from "@opencode/core/kurum/kit"
import { kos } from "@opencode/core/kurum/test-tool"
import { Audit } from "@opencode/util/kurum/audit"
import { Egress } from "@opencode/util/kurum/egress"
import { Keys } from "@opencode/util/kurum/keys"
import { Settings } from "@opencode/util/kurum/settings"
import { spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { ProjectFiles } from "./files"
import { UiDepo } from "./ui-depo"

/**
 * Projeyi sayfa sayfa otomatize eden sürücü. Sırayı, koşuyu ve "bitti" kararını model değil bu kod verir:
 * her sayfa temiz bir sohbette yazılır, testi sürücü ayrıca kendisi koşar, geçmeyen sayfa tamam sayılmaz.
 * İlerleme test projesindeki `otomasyon/plan.json` dosyasındadır; yarıda kalan iş kaldığı sayfadan sürer.
 */

type Seviye = "acilis" | "ana"
const SEVIYE: Record<Seviye, number> = { acilis: 1, ana: 2 }

interface Gecen {
  readonly seviye: Seviye
  readonly senaryo: number
  readonly zaman: string
}

export interface Sayfa {
  readonly ad: string
  modul: string
  rota: string
  dosya: string
  tur?: string
  zorluk?: string
  parametreli?: boolean
  secili: boolean
  id: { toplam: number; var: number; eklenebilir: number; elle: number }
  /** Testi yazılmış en ileri seviye; koşup geçtiği `test` alanındadır. */
  yazilan?: Seviye
  test: { lokal?: Gecen; ortam?: Gecen }
  engel?: { readonly tur: string; readonly neden: string; readonly mod: Kit.Mod; readonly zaman: string }
  oturum?: string
}

interface Plan {
  surum: 1
  yontem?: string
  yonlendirme?: "yol" | "hash"
  giris: Pick<Sayfa, "test" | "engel" | "oturum">
  sayfalar: Sayfa[]
  moduller: Record<string, UiDepo.Modul>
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

const now = () => new Date().toISOString()
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// ---- uygulamanın kendi API'si ----

const api = { adres: "", parola: "", model: (): { id: string; model: string } | undefined => undefined }
export function bagla(adres: string, parola: string, model: () => { id: string; model: string } | undefined) {
  Object.assign(api, { adres, parola, model })
  Kit.gecit.adres = `${adres}/api/kurum/kit-llm/chat/completions`
}
async function cagir(method: string, yol: string, body?: unknown): Promise<any> {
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
}
const suruculer = new Map<string, Surucu>()
function surucu(p: Kit.Proje) {
  const id = Kit.key(p.test)
  const found = suruculer.get(id) ?? { proje: p, acik: false, calisiyor: false, adim: "", izin: false, not: "", hata: false, kontrol: new AbortController(), gunluk: [], ekle: [] }
  found.proje = p
  suruculer.set(id, found)
  return found
}
function yaz(s: Surucu, metin: string) {
  s.gunluk.push({ zaman: now(), metin })
  if (s.gunluk.length > 200) s.gunluk.splice(0, s.gunluk.length - 200)
}

/** Düzeltilmeden hiçbir sayfanın ilerleyemeyeceği sorun: sayfa suçlanmaz, sürücü durur. */
class Dur extends Error {}
const ORTAK: Record<string, string> = {
  "uygulama-acilmiyor": "Uygulama açılmıyor. Adresi ve uygulamanın çalıştığını kontrol edin.",
  "tarayici-baslamadi": "Tarayıcı sürücüsü başlamadı. Ayarlardan tarayıcınızla aynı sürümdeki sürücünün (msedgedriver.exe ya da chromedriver.exe) yolunu verin.",
  "bagimlilik-indirilemedi": "Maven bağımlılıkları indiremedi. Ayarlardan kurumun settings.xml dosyasını verin.",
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
  const result = await Kit.calistir(p, Kit.uiKok(p), "iskelet.mjs", ["--paket", p.paket, "--tarayici", p.tarayici, "--yonlendirme", plan.yonlendirme ?? "yol"], sinyal, 60_000)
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
        const base = {
          ad: item.ad, modul: item.modul, rota: item.rota, dosya: item.dosya, tur: item.tur, zorluk: item.zorluk, parametreli: item.parametreli,
          id: item.id ?? { toplam: 0, var: 0, eklenebilir: 0, elle: 0 },
        }
        return before
          ? { ...before, ...base }
          : { ...base, secili: !item.hata && item.tur !== "giriş", test: {}, ...(item.hata ? { engel: { tur: "okunamadi", neden: item.hata, mod: p.mod, zaman: now() } } : {}) }
      })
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

const gecti = (item: Pick<Sayfa, "test">, mod: Kit.Mod, seviye: Seviye) => SEVIYE[item.test[mod]?.seviye ?? "acilis"] >= SEVIYE[seviye] && item.test[mod] !== undefined
const seviyeler = (p: Kit.Proje): Seviye[] => (p.derinlik === "ana" ? ["acilis", "ana"] : ["acilis"])
const yazildi = (item: Sayfa, seviye: Seviye) => item.yazilan !== undefined && SEVIYE[item.yazilan] >= SEVIYE[seviye]

type Is =
  | { readonly tur: "giris" }
  | { readonly tur: "hazirla"; readonly modul: string }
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
    // Önce hemen koşabilenler; id bekleyen sayfaların testi en son, beklerken yazılır.
    const waiting = open.filter((item) => !gecti(item, p.mod, seviye))
    const ready = waiting.find((item) => bekleyen(p, plan, item) === undefined)
    if (ready) return { tur: "sayfa", sayfa: ready, seviye }
  }
  const prepare = open.find((item) => bekleyen(p, plan, item) === "id-hazirla")
  if (prepare) return { tur: "hazirla", modul: prepare.modul }
  for (const seviye of seviyeler(p)) {
    const write = open.find((item) => ["gonder", "ortam"].includes(bekleyen(p, plan, item) ?? "") && !yazildi(item, seviye))
    if (write) return { tur: "yaz", sayfa: write, seviye }
  }
}

/** Yapacak iş kalmadığında kullanıcıya ne söyleneceği. */
function sonuc(p: Kit.Proje, plan: Plan) {
  const open = plan.sayfalar.filter((item) => item.secili)
  if (open.length === 0) return "Otomatize edilecek sayfaları seçin."
  const count = (state: string) => open.filter((item) => !item.engel && !gecti(item, p.mod, p.derinlik) && bekleyen(p, plan, item) === state).length
  const parts = [
    count("id-onay") ? `${count("id-onay")} sayfa test-id onayınızı bekliyor` : "",
    count("gonder") ? `${count("gonder")} sayfanın test-id'leri göndermenizi bekliyor` : "",
    count("ortam") ? `${count("ortam")} sayfa test ortamına çıkmayı bekliyor` : "",
    open.filter((item) => item.engel?.mod === p.mod).length ? `${open.filter((item) => item.engel?.mod === p.mod).length} sayfa sizi bekliyor` : "",
  ].filter(Boolean)
  return parts.length ? `${parts.join(", ")}.` : "Seçili bütün sayfalar tamam."
}

// ---- ajan oturumu ----

const izinler = () => [
  // Ajan bu oturumda yalnızca test dosyası yazar; komut, tarayıcı ve masaüstü kapalıdır, bu yüzden onay istemez.
  ...["edit", "shell", "browser", "desktop", "subagent", "question", "external_directory", "remember"].map((action) => ({ action, resource: "*", effect: "deny" as const })),
  { action: "edit", resource: "src/test/*", effect: "allow" as const },
  { action: "test_kiti", resource: "*", effect: "allow" as const },
  { action: "read", resource: "*.env", effect: "deny" as const },
]

/** Ajana bir iş verir ve bitmesini bekler. Model yanıt vermezse sürücüyü durdurur. */
async function ajan(s: Surucu, baslik: string, metin: string, onceki?: string) {
  const model = api.model()
  if (!model) throw new Dur("Önce Modeller sayfasından LLM'inizi ekleyin.")
  const id: string =
    onceki ??
    (await cagir("POST", "/api/session", { title: baslik, agent: "test-otomasyonu", model: { providerID: model.id, id: model.model }, location: { directory: s.proje.test }, permissions: izinler() })).data.id
  s.oturum = id
  await cagir("POST", `/api/session/${id}/prompt`, { text: metin })
  const until = Date.now() + 60 * 60_000
  for (let idle = 0; idle < 3; ) {
    await sleep(1000)
    if (s.kontrol.signal.aborted || Date.now() > until) {
      await cagir("POST", `/api/session/${id}/interrupt`, {}).catch(() => {})
      if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
      return { id, bitti: false }
    }
    const active = (await cagir("GET", "/api/session/active")).data[id]
    s.izin = Boolean(active) && ((await cagir("GET", `/api/session/${id}/permission`)).data ?? []).length > 0
    idle = active ? 0 : idle + 1
  }
  s.izin = false
  const last = (await cagir("GET", `/api/session/${id}/message?limit=5&order=desc`)).data?.find((item: { type: string }) => item.type === "assistant")
  if (!last || last.error) throw new Dur(`Model yanıt veremedi: ${last?.error?.message ?? "boş yanıt"}`)
  return { id, bitti: true }
}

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

function sayfaMetni(p: Kit.Proje, item: Sayfa, seviye: Seviye, kosulabilir: boolean) {
  const ad = sinif(item.ad)
  const isler =
    seviye === "acilis"
      ? `Yalnızca bir senaryo yaz, @smoke etiketiyle: uygulama açılır, sayfaya gidilir, sayfanın 3-6 ana elemanı görünür. Akış ya da alan doğrulaması yazma; onlar sonraki aşamada.`
      : `Var olan açılış senaryosunu koru. Şunları ekle:
- Ana akış: sayfanın asıl işini bir kez, baştan sona yap ve sonucunu (mesaj, tablo satırı, özet) doğrula.
- Kaynak kodda tanımlı alan kurallarından en önemli bir-üç tanesi: hatalı girişte çıkan mesajı doğrula. Mesajı koddan al, uydurma.
- Liste sayfasıysa arama ya da filtre.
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
}`
}

const onarMetni = (p: Kit.Proje, item: { ad: string }, durum: string, ayrinti: string) => `"${item.ad}" sayfasının testi koşuda geçmedi (${durum}).

${ayrinti}

test_kiti screen (page: "${item.ad}") ile sayfanın gerçek haline${Eye.available() ? ', gerekirse gorsel_incele ile "target/heal/failed-screen.png" görüntüsüne' : ""} bak ve nedenini bul:
- Test yanlışsa src/test altında düzelt ve run ile yeniden koş.
- Sayfanın kendisi yanlış davranıyorsa testi gevşetme; problem (product-bug) ile bildir.
- Giriş, veri ya da ortam sorunuysa problem (environment) ile bildir.`

/** Sürücünün kendi koşusu: ajanın "geçti" demesi yetmez. */
async function dogrula(s: Surucu, ad: string) {
  const args = ["--sayfa", ad, "--json"]
  const result = await kos(s.proje, ["--max", "1", "--tags", `@${ad}`], s.kontrol.signal)
  if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
  if (ORTAK[result.durum]) throw new Dur(ORTAK[result.durum]!)
  if (!result.gecti) return { gecti: false as const, durum: result.durum, ayrinti: Kit.hataSatirlari(s.proje, 4000) || result.cikti.slice(-1500) }
  return kontrol(s, args)
}

async function kontrol(s: Surucu, args: readonly string[]) {
  const check = await Kit.calistir(s.proje, Kit.uiKok(s.proje), "test-kontrol.mjs", args, s.kontrol.signal, 60_000)
  const { senaryo, sorunlar } = JSON.parse(check.cikti.slice(check.cikti.indexOf("{"))) as { senaryo: unknown[]; sorunlar: string[] }
  if (sorunlar.length) return { gecti: false as const, durum: "zayif-test", ayrinti: `Şu sorunlar var:\n- ${sorunlar.join("\n- ")}` }
  return { gecti: true as const, senaryo: senaryo.length }
}

/** Koşulamayan testin denetimi: derleniyor ve gerçekten bir şey doğruluyor mu. */
async function derlenir(s: Surucu, ad: string) {
  const compiled = await kos(s.proje, ["--max", "1", "--", "-DskipTests"], s.kontrol.signal)
  if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
  if (ORTAK[compiled.durum]) throw new Dur(ORTAK[compiled.durum]!)
  if (!compiled.gecti) return { tur: "Test derlenmiyor", neden: Kit.hataSatirlari(s.proje, 1500) || compiled.cikti.slice(-1000) }
  const check = await kontrol(s, ["--sayfa", ad, "--json"])
  return check.gecti ? undefined : { tur: "Eksik test", neden: check.ayrinti }
}

const TUR: Record<string, string> = { "product-bug": "Olası uygulama hatası", "missing-info": "Bilgi gerekiyor", environment: "Ortam ya da veri sorunu" }

/** Bir testi yazdırıp doğrular; en çok iki kez düzelttirir. */
async function yazVeDogrula(s: Surucu, ad: string, baslik: string, ilk: string | undefined, kaydet: (oturum: string) => void) {
  const id = Kit.sorunAdi(s.proje, ad)
  Kit.sorunlar.delete(id)
  let oturum: string | undefined
  let text = ilk
  for (let round = 0; ; round++) {
    if (text !== undefined) {
      const result = await ajan(s, baslik, text, oturum)
      oturum = result.id
      kaydet(oturum)
      const problem = Kit.sorunlar.get(id)
      if (problem) return { engel: { tur: TUR[problem.tur] ?? problem.tur, neden: problem.ayrinti } }
      if (!result.bitti) return { engel: { tur: "Süre doldu", neden: "Ajan bir saatte bitiremedi." } }
    }
    s.adim = `${baslik}: koşuluyor`
    const check = await dogrula(s, ad)
    if (check.gecti) return { senaryo: check.senaryo }
    if (round >= (ilk === undefined ? 3 : 2)) return { engel: { tur: "Test geçmiyor", neden: `${check.durum}\n${check.ayrinti}`.slice(0, 1500) } }
    yaz(s, `${ad}: ${check.durum}, düzeltiliyor.`)
    s.adim = `${baslik}: düzeltiliyor`
    text = onarMetni(s.proje, { ad }, check.durum, check.ayrinti)
  }
}

// ---- test projesinin commit'leri ----

const kirli = async (p: Kit.Proje) => {
  const state = await ProjectFiles.gitState(p.test).catch(() => undefined)
  return { depo: state?.depo === true, dosyalar: new Set(state?.dosyalar.map((item) => item.dosya) ?? []) }
}

/** Yalnızca bu adımda değişen dosyaları commit eder; kullanıcının önceden yarım bıraktığı dosyalara dokunmaz. */
async function commit(s: Surucu, once: Awaited<ReturnType<typeof kirli>>, mesaj: string) {
  if (!once.depo) return
  const files = [...(await kirli(s.proje)).dosyalar].filter((file) => !once.dosyalar.has(file) && !/^(otomasyon\/|engeller\.md$)/.test(file))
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
  let once = await kirli(p)
  if (once.depo) {
    const moved = await ProjectFiles.testBranch(p.test).catch((error) => yaz(s, `Dal açılamadı: ${message(error)}`))
    if (moved) yaz(s, `Testler yerel ${moved.dal} dalına commit ediliyor; ${moved.once} dalı değişmez.`)
  }
  if (is.tur === "giris") {
    s.sayfa = "giris"
    s.adim = "Test projesi hazırlanıyor"
    // Boş klasöre kurulan proje kendi Git deposuyla başlar; dolu klasöre depo açılmaz.
    const empty = !once.depo && fs.readdirSync(p.test).every((name) => ["otomasyon", "target", "heal-logs", "heal-gunluk.jsonl", "heal-bilesenler.json"].includes(name))
    const setup = await iskelet(p, planOku(p), s.kontrol.signal)
    if (empty) {
      const opened = await ProjectFiles.init(p.test).then(() => true, () => false)
      if (opened) once = { depo: true, dosyalar: new Set() }
    }
    if (setup.paket !== p.paket) {
      s.proje = { ...p, paket: setup.paket }
      Kit.kaydet(s.proje)
    }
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
    return commit(s, once, "Test projesi ve açılış testi")
  }
  const item = is.sayfa
  const level = is.seviye === "acilis" ? "açılış testi" : "ana akış testleri"
  const title = `${item.ad}: ${level}`
  s.sayfa = item.ad
  const update = (change: (page: Sayfa) => void) =>
    planYaz(p, (plan) => {
      const page = plan.sayfalar.find((other) => other.ad === item.ad)
      if (page) change(page)
    })
  const session = (oturum: string) => update((page) => (page.oturum = oturum))
  if (is.tur === "yaz") {
    s.adim = `${title} yazılıyor (test-id'ler ortama çıkınca koşulacak)`
    Kit.sorunlar.delete(Kit.sorunAdi(p, item.ad))
    let reason: { tur: string; neden: string } | undefined
    let onceki: string | undefined
    let metin = sayfaMetni(p, item, is.seviye, false)
    for (let round = 0; ; round++) {
      const result = await ajan(s, title, metin, onceki)
      onceki = result.id
      session(result.id)
      const problem = Kit.sorunlar.get(Kit.sorunAdi(p, item.ad))
      reason = problem ? { tur: TUR[problem.tur] ?? problem.tur, neden: problem.ayrinti } : result.bitti ? await derlenir(s, item.ad) : { tur: "Süre doldu", neden: "Ajan bir saatte bitiremedi." }
      if (!reason || problem || !result.bitti || round >= 2) break
      yaz(s, `${item.ad}: ${reason.tur}, düzeltiliyor.`)
      metin = `"${item.ad}" sayfasının testinde düzeltilecek bir şey var (${reason.tur}).\n\n${reason.neden}\n\nsrc/test altında düzelt, compile ve check ile denetle. Sayfa ortama çıkmadığı için run kullanma.`
    }
    update((page) => {
      if (reason) page.engel = { ...reason, mod: p.mod, zaman: now() }
      else page.yazilan = is.seviye
    })
    yaz(s, reason ? `${item.ad}: ${reason.tur}` : `${item.ad}: ${level} yazıldı, ortamı bekliyor.`)
    return reason ? undefined : commit(s, once, `${item.ad}: ${level} (koşulmadı)`)
  }
  s.adim = `${title} ${yazildi(item, is.seviye) ? "koşuluyor" : "yazılıyor"}`
  const result = await yazVeDogrula(s, item.ad, title, yazildi(item, is.seviye) ? undefined : sayfaMetni(p, item, is.seviye, true), session)
  update((page) => {
    if (result.engel) page.engel = { ...result.engel, mod: p.mod, zaman: now() }
    else {
      delete page.engel
      page.yazilan = page.yazilan && SEVIYE[page.yazilan] > SEVIYE[is.seviye] ? page.yazilan : is.seviye
      page.test[p.mod] = { seviye: page.yazilan, senaryo: result.senaryo!, zaman: now() }
    }
  })
  Audit.write("otomasyon", { sayfa: item.ad, seviye: is.seviye, mod: p.mod, sonuc: result.engel ? result.engel.tur : "gecti" })
  yaz(s, result.engel ? `${item.ad}: ${result.engel.tur}` : `${item.ad}: ${level} geçti (${result.senaryo} senaryo).`)
  if (!result.engel) await commit(s, once, `${item.ad}: ${level}`)
}

// ---- lokal uygulama ----

const acikMi = async (url: string) => {
  try {
    await (await Egress.siteFetch(url, AbortSignal.timeout(8000))).body?.cancel()
    return true
  } catch (error) {
    if (error instanceof Egress.EgressBlockedError && !/çözülemedi/.test(error.message)) throw new Dur(error.message)
    return false
  }
}

async function uygulamaHazir(s: Surucu) {
  const p = s.proje
  const url = Kit.adres(p)
  if (await acikMi(url)) return
  if (p.mod === "ortam") throw new Dur(`Test ortamına ulaşılamıyor: ${url}`)
  if (!p.lokal.baslat.trim()) throw new Dur(`UI çalışmıyor: ${url}. Uygulamayı başlatıp yeniden deneyin ya da ayarlara başlatma komutunu yazın.`)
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
  throw new Dur(`UI başlatılamadı (${p.lokal.baslat}). ${Audit.mask(output.trim().slice(-400))}`)
}

function uiKapat(s: Surucu) {
  if (s.ui) Kit.sonlandir(s.ui.pid)
  s.ui = undefined
}
process.once("exit", () => {
  for (const s of suruculer.values()) uiKapat(s)
})

// ---- döngü ----

async function dongu(s: Surucu) {
  if (s.calisiyor) return
  s.calisiyor = true
  s.hata = false
  s.not = ""
  s.kontrol = new AbortController()
  try {
    if (s.yenile) await araclariYenile(s)
    await uygulamaHazir(s)
    for (;;) {
      if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
      for (let ad = s.ekle.shift(); ad !== undefined; ad = s.ekle.shift()) await idEkle(s, ad)
      const is = siradaki(s.proje, planOku(s.proje))
      if (!is) break
      s.sayfa = s.oturum = undefined
      await yap(s, is)
    }
    const plan = planOku(s.proje)
    s.not = sonuc(s.proje, plan)
    // Her şey bittiyse sürdürülecek iş yoktur.
    s.acik = plan.sayfalar.some((item) => item.secili && !gecti(item, s.proje.mod, s.proje.derinlik))
  } catch (error) {
    s.acik = false
    s.hata = !(error instanceof Dur && message(error) === "Durduruldu.")
    s.not = message(error)
    yaz(s, s.not)
  } finally {
    uiKapat(s)
    s.calisiyor = false
    s.ekle = []
    s.izin = false
    s.adim = ""
    s.sayfa = s.oturum = undefined
  }
}

/** Araçları yenilemek süren sohbetleri keser; onlar bitene kadar beklenir. */
async function araclariYenile(s: Surucu) {
  while (Object.keys((await cagir("GET", "/api/session/active")).data).length > 0) {
    if (s.kontrol.signal.aborted) throw new Dur("Durduruldu.")
    s.adim = "Süren sohbetin bitmesi bekleniyor"
    await sleep(1000)
  }
  await cagir("POST", "/api/location/reload")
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
      if (siradaki(s.proje, planOku(s.proje))) void dongu(s)
    }
  } finally {
    yoklaniyor = false
  }
}, 5 * 60_000).unref()

// ---- arayüzün kullandığı işlemler ----

export function durum(folder: string) {
  const p = Kit.projeBul(folder)
  const bulunan = Kit.bulunan()
  if (!p) {
    const inside = (name: string) => fs.existsSync(path.join(folder, name))
    // Açık klasör UI projesiyse testler onun yanına, ayrı bir klasöre kurulur.
    const ui = inside("package.json") && !inside("pom.xml")
    const empty = Kit.bosProje(ui ? path.join(path.dirname(folder), `${path.basename(folder)}-testleri`) : folder)
    return { ayar: { ...empty, ui: ui ? folder : "" }, kayitli: false, bulunan, parola: false }
  }
  const s = surucu(p)
  const plan = planOku(p)
  return {
    ayar: p,
    kayitli: true,
    bulunan,
    parola: Keys.has(Kit.parolaAdi(p.test)),
    plan: {
      giris: plan.giris,
      yontem: plan.yontem,
      moduller: Object.values(plan.moduller),
      sayfalar: plan.sayfalar.map((item) => ({ ...item, bekleyen: bekleyen(p, plan, item), tamam: gecti(item, p.mod, p.derinlik), kismi: gecti(item, p.mod, "acilis") })),
    },
    surucu: { acik: s.acik, calisiyor: s.calisiyor, adim: s.adim, sayfa: s.sayfa, oturum: s.oturum, izin: s.izin, not: s.not, hata: s.hata, ekle: s.ekle, gunluk: s.gunluk.slice(-30) },
  }
}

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
    derinlik: input.derinlik === "acilis" ? "acilis" : "ana",
  }
  if (!/^[a-z_]\w*(\.[a-z_]\w*)+$/.test(value.paket)) throw new OtomasyonError("Java paketi com.ornek.testler biçiminde olmalı.")
  if (value.ortam.alt.split("/").includes("..")) throw new OtomasyonError("Depo içindeki klasör geçersiz.")
  for (const [label, file] of [["Tarayıcı sürücüsü", value.surucu], ["Java klasörü", value.java], ["Maven", value.maven], ["settings.xml", value.mavenAyar]] as const)
    if (file && !fs.existsSync(file)) throw new OtomasyonError(`${label} bulunamadı: ${file}`)
  denetle(value)
  // Arayüz kaydettikten sonra bu klasörü açar.
  fs.mkdirSync(value.test, { recursive: true })
  if (typeof body.parola === "string" && body.parola) await Keys.set(Kit.parolaAdi(value.test), body.parola)
  if (body.parola === null) await Keys.set(Kit.parolaAdi(value.test), undefined)
  Kit.kaydet(value)
  const s = surucu(value)
  s.yenile ||= before === undefined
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
    if (s.acik && !s.calisiyor) void dongu(s)
  }
  switch (body.islem) {
    case "kesfet":
      void kesfet(p).catch(() => {})
      return {}
    case "baslat": {
      denetle(p)
      if (!s.calisiyor && planOku(p).sayfalar.length === 0) throw new OtomasyonError("Önce sayfaları bulun.")
      if ([...suruculer.values()].some((other) => other !== s && other.calisiyor)) throw new OtomasyonError("Başka bir test projesi çalışıyor; önce onu durdurun.")
      // Açılış testi engeli yeniden denemekle açılır.
      planYaz(p, (plan) => delete plan.giris.engel)
      s.acik = true
      void dongu(s)
      return {}
    }
    case "durdur":
      s.acik = false
      s.kontrol.abort()
      return {}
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
    case "one-al":
      planYaz(p, (plan) => plan.sayfalar.sort((a, b) => Number(b.ad === ad) - Number(a.ad === ad)))
      return {}
    case "yeniden":
      planYaz(p, (plan) => plan.sayfalar.forEach((item) => item.ad === ad && delete item.engel))
      surdur()
      return {}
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
