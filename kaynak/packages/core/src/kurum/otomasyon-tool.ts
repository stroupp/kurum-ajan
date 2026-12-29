export * as OtomasyonTool from "./otomasyon-tool.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import fs from "node:fs"
import path from "node:path"
import { Location } from "../location.js"
import { Permission } from "../permission.js"
import { Kit } from "./kit.js"
import { Veri } from "./veri.js"
import { WebSurucu } from "./web-surucu.js"

/**
 * Test otomasyonunun sohbetten kurulması ve yönetilmesi. Kit programın içindedir; burada yalnızca ekrandaki formla aynı
 * ayarlar yapılır. Her değişiklik kullanıcının onayıyla kaydedilir, parola hiçbir zaman modele sorulmaz: sonuçtaki
 * `metadata.parola` arayüzde korumalı bir alan açar.
 */

export const name = "test_otomasyonu"

const description = `Sets up and controls this program's built-in UI test automation (Selenide + Cucumber tests for a React project). The test kit is part of the program: nothing else has to be installed, no MCP server and no extension.
Always call status first. It shows the settings, what was found on this computer, what is still missing, the pages and the progress.
- status {project?}
- setup {flow?, ui?, url?, start_command?, branch?, subfolder?, test_folder?, user?, depth?, databases?, bff?, be?, browser?, driver?, java?, maven?, maven_settings?, clear?} : saves the fields you give; the others keep their value or get a sensible default. An empty value means "not given"; to remove a saved value name its field in clear. Then the pages are read from the UI code. flow "lokal": the application runs on this computer. flow "ortam": it runs in the test environment and test ids go there on their own branch
- pages {select?, deselect?, first?, page + route?, file + route?} : lists the pages; select and deselect take page names or ["*"]; page + route corrects an address; file + route adds a page that was not found
- start, stop, run_all : starts or stops writing the tests, or runs all finished tests once. The work goes on by itself after start: tell the user and end your turn, do not poll
- retry {page} : tries a blocked page again
- schedule {enabled, from?, to?, days?} : works by itself in these hours, days 1 (Monday) to 7
- database {name, address?, schema?, user?, tns?, jdbc_driver?} : adds a read-only Oracle TEST database and lets this project read it; with only name it tries the connection
- report : status report for managers
Ask the user only for what status calls missing, in one question. Never ask for a password and never accept one in the chat: when one is needed the user gets a protected field under this tool's result. Adding test ids to the UI code, sending them to Bitbucket and approving business rules are decisions the user makes on the "Test otomasyonu" screen (test tube icon); say which button is waiting.`

/** setup ile kaldırılabilen ayarlar. */
const SILINEBILIR = ["start_command", "subfolder", "user", "databases", "bff", "be", "driver", "java", "maven", "maven_settings"] as const
const text = (about: string) => Schema.optionalKey(Schema.String).annotate({ description: about })
export const Input = Schema.Struct({
  action: Schema.Literals(["status", "setup", "pages", "start", "stop", "run_all", "retry", "schedule", "database", "report"]).annotate({ description: "What to do" }),
  project: text("Folder of the test project or its UI project; the open folder when left out"),
  flow: Schema.optionalKey(Schema.Literals(["lokal", "ortam"])).annotate({ description: "setup: where the application runs" }),
  ui: text("setup: folder of the React project; for flow ortam its Git address is also fine"),
  url: text("setup: address of the application in this flow"),
  start_command: text("setup, lokal: command that starts the UI project, such as npm start"),
  branch: text("setup, ortam: branch that is deployed to the test environment"),
  subfolder: text("setup, ortam: folder of the UI project inside its repository"),
  test_folder: text("setup: folder of the test project; created when missing"),
  user: text("setup: name of the test user for the login page. database: database user"),
  depth: Schema.optionalKey(Schema.Literals(["acilis", "ana", "kural"])).annotate({ description: "setup: acilis = only that pages open, ana = also main flows, kural = also approved business rules" }),
  databases: Schema.optionalKey(Schema.Array(Schema.String)).annotate({ description: "setup: names of the test databases this project may read" }),
  bff: text("setup: BFF code for business rules, folder or Git address#branch"),
  be: text("setup: backend code for business rules, folder or Git address#branch"),
  browser: Schema.optionalKey(Schema.Literals(["edge", "chrome"])),
  driver: text("setup: path of msedgedriver.exe or chromedriver.exe"),
  java: text("setup: JDK 17+ folder"),
  maven: text("setup: path of mvn.cmd"),
  maven_settings: text("setup: path of settings.xml"),
  clear: Schema.optionalKey(Schema.Array(Schema.Literals(SILINEBILIR))).annotate({ description: 'setup: saved values to remove, such as ["user"]' }),
  select: Schema.optionalKey(Schema.Array(Schema.String)),
  deselect: Schema.optionalKey(Schema.Array(Schema.String)),
  first: text("pages: page to do first"),
  page: text("pages, retry: page name"),
  route: text("pages: address inside the application, such as /limits/detail"),
  file: text("pages: source file of a page that was not found"),
  enabled: Schema.optionalKey(Schema.Boolean),
  from: text("schedule: such as 20:00"),
  to: text("schedule: such as 07:00"),
  days: Schema.optionalKey(Schema.Array(Schema.Number)),
  name: text("database: short name, such as limit"),
  address: text("database: server:1521/service or a tnsnames.ora name"),
  schema: text("database: schema name"),
  tns: text("database: path of tnsnames.ora"),
  jdbc_driver: text("database: path of the ojdbc jar"),
})
type Input = typeof Input.Type

interface Sayfa {
  readonly ad: string
  readonly modul: string
  readonly rota: string
  readonly secili: boolean
  readonly tamam: boolean
  readonly kismi: boolean
  readonly bekleyen?: string
  readonly engel?: { readonly tur: string; readonly neden: string; readonly mod: string }
}
interface Durum {
  readonly ayar: Kit.Proje
  readonly kayitli: boolean
  readonly bulunan: { readonly java: string; readonly maven: string }
  readonly parola: boolean
  readonly plan?: { readonly sayfalar: readonly Sayfa[] }
  readonly sonraki?: number
  readonly surucu?: { readonly acik: boolean; readonly calisiyor: boolean; readonly adim: string; readonly not: string; readonly hata: boolean; readonly bekleme?: { readonly neden: string } }
}
/** Arayüzde korumalı alanla istenen parola. */
interface Parola {
  readonly tur: "kullanici" | "veritabani"
  readonly ad: string
  readonly klasor?: string
  readonly hesap?: string
}
interface Sonuc {
  readonly content: string
  readonly parola?: readonly Parola[]
}

const DERINLIK = { acilis: "yalnızca açılış testi", ana: "açılış testi ve ana akışlar", kural: "ana akışlar ve onaylanan iş kuralları" }
const GUN = ["pazartesi", "salı", "çarşamba", "perşembe", "cuma", "cumartesi", "pazar"]
const gunler = (days: readonly number[]) => (days.join() === "1,2,3,4,5" ? "hafta içi" : days.length === 7 ? "her gün" : days.map((day) => GUN[day - 1]).join(", "))
const saatler = (zaman: Kit.Proje["zaman"]) => (zaman.acik ? `${gunler(zaman.gunler)} ${zaman.basla}-${zaman.bitir}` : "kapalı")
const adresle = (value: string) => {
  const url = value.trim()
  return /^https?:\/\//i.test(url) ? url : `${/^(localhost|127\.|\[::1\])/i.test(url) ? "http" : "https"}://${url}`
}
const saat = (value: string) => {
  const [, hour, minute] = /^(\d{1,2})[:.](\d{2})$/.exec(value) ?? []
  if (hour === undefined || Number(hour) > 23 || Number(minute) > 59) throw new ToolFailure({ message: `Saat 20:00 biçiminde olmalı: ${value}` })
  return `${hour.padStart(2, "0")}:${minute}`
}
const testProjesi = (folder: string) => ["pom.xml", "build.gradle", "build.gradle.kts"].some((file) => fs.existsSync(path.join(folder, file)))

const YOLLAR = ["project", "ui", "test_folder", "bff", "be", "driver", "java", "maven", "maven_settings", "tns", "jdbc_driver", "file"] as const
const GIT_ADRESI = /^(?:https?|ssh):\/\/|^[\w.-]+@[\w.-]+:/i
/** `\\sunucu\paylasim`; aygıt yolları (`\\?\`, `\\.\`) paylaşım sayılmaz. */
const paylasim = (value: string) => /^[\\/]{2}([^\\/?.][^\\/]*)[\\/]+([^\\/]+)/.exec(value)?.slice(1, 3).join("\\").toLowerCase()

/**
 * Boş alanları atar (modeller kullanmadıkları alanı çoğu kez boş gönderir) ve yolları açık klasöre göre tamamlar. Ağ yoluna
 * bakmak bile Windows'u o sunucuya bağlar; bu yüzden modelin verdiği ağ yolu, onay kartından önce hiç denenmeden reddedilir.
 */
function duzelt(input: Input, directory: string): Input {
  const out: Record<string, unknown> = Object.fromEntries(Object.entries(input).map(([field, value]) => [field, typeof value === "string" ? value.trim() : value]).filter(([, value]) => value !== undefined && value !== ""))
  const own = paylasim(directory)
  for (const field of YOLLAR) {
    const value = out[field]
    if (typeof value !== "string" || GIT_ADRESI.test(value)) continue
    if (/^[\\/]{2}/.test(value) && (own === undefined || paylasim(value) !== own)) throw new ToolFailure({ message: `Ağ yolu sohbetten verilemez: ${value}. Kullanıcı isterse bunu "Test otomasyonu" ekranındaki formdan kendisi yazar.` })
    // Sayfa dosyası UI projesinin köküne göredir.
    if (field !== "file") out[field] = path.resolve(directory, value)
  }
  return out as Input
}

/**
 * Sürücü bu ayarlardaki komutu ve programları kendisi çalıştırır; ajanın komut yasakları burada geçmez. Bu yüzden sohbetten
 * yalnızca projenin kendi betiği ve gerçekten o araca ait yollar kabul edilir; başkasını kullanıcı formdan yazar.
 */
function programDenetle(input: Input) {
  const form = 'Kullanıcı isterse bunu "Test otomasyonu" ekranındaki formdan kendisi yazar.'
  const command = input.start_command
  if (command && !/^(?:npm|yarn|pnpm)(?:\.cmd)? (?:start|dev|serve|run [\w:.-]+)(?: -- [\w:.=/ -]+)?$/i.test(command)) throw new ToolFailure({ message: `Başlatma komutu olarak yalnızca projenin betiği verilebilir ("npm start", "npm run dev" gibi). ${form}` })
  const names: readonly [string, string | undefined, RegExp][] = [
    ["maven", input.maven, /^mvnw?(?:\.cmd|\.bat)?$/i],
    ["driver", input.driver, /^(?:msedgedriver|chromedriver)[\w.-]*\.exe$/i],
    ["maven_settings", input.maven_settings, /^[\w.-]+\.xml$/i],
    ["tns", input.tns, /^tnsnames\.ora$/i],
    ["jdbc_driver", input.jdbc_driver, /^ojdbc[\w.-]*\.jar$/i],
  ]
  for (const [field, value, pattern] of names) if (value && !pattern.test(path.basename(value))) throw new ToolFailure({ message: `${field} için beklenen dosya bu değil: ${value}. ${form}` })
  const java = input.java
  if (java && !["javac.exe", "javac"].some((file) => fs.existsSync(path.join(java, "bin", file)))) throw new ToolFailure({ message: `Bu klasörde JDK yok (bin\\javac.exe bulunamadı): ${java}` })
}

/** Test klasörü söylenmediyse: açık klasör bir Cucumber test projesiyse o, değilse UI projesinin yanında yeni bir klasör. */
function testKlasoru(folder: string, ui: string) {
  if (Kit.hazirProje(folder)) return folder
  if (path.isAbsolute(ui)) return `${path.resolve(ui).replace(/\.git$/i, "")}-testleri`
  const repo = ui.replace(/[\\/]+$/, "").split(/[\\/:]/).at(-1)?.replace(/\.git$/i, "").replace(/[^\w.-]+/g, "-") || "uygulama"
  const empty = !fs.existsSync(folder) || fs.readdirSync(folder).length === 0
  return empty ? folder : path.join(folder, `${repo}-testleri`)
}

/** Kaydetmek için şart olanlar ve kaydettikten sonra işi durduracaklar. */
function eksikler(a: Kit.Proje, d: Pick<Durum, "bulunan" | "parola">, akisBelli: boolean) {
  const sart: string[] = []
  const sonra: string[] = []
  if (!a.ui) sart.push("ui: React (UI) projesinin klasörü. Uygulama test ortamında çalışacaksa Git adresi de olur")
  if (!akisBelli) sart.push('flow: uygulama bu bilgisayarda mı açılacak ("lokal"), yoksa test ortamında mı ("ortam")')
  if (akisBelli && a.mod === "ortam" && !a.ortam.adres) sart.push("url: test ortamının adresi")
  if (!a.java && !d.bulunan.java) sonra.push("java: JDK 17 ya da üstü bulunamadı; klasörü gerekli")
  if (!a.maven && !d.bulunan.maven && !fs.existsSync(path.join(a.test, "mvnw.cmd"))) sonra.push("maven: Maven bulunamadı; mvn.cmd yolu gerekli")
  const driver = WebSurucu.anlat(a.tarayici, a.surucu)
  if (!driver.tamam) sonra.push(`driver: ${driver.metin}`)
  if (a.kullanici && !d.parola) sonra.push(`${a.kullanici} kullanıcısının parolası girilmedi; kullanıcı aşağıda açılan korumalı alana yazmalı`)
  for (const k of Veri.oku().kaynaklar) if (a.kaynaklar.includes(k.ad) && !Veri.parolaVar(k)) sonra.push(`"${k.ad}" veritabanının parolası girilmedi; kullanıcı aşağıda açılan korumalı alana yazmalı`)
  return { sart, sonra }
}
const veriParolasi = (k: Veri.Kaynak): Parola => ({ tur: "veritabani", ad: k.ad, hesap: Veri.hesap(k) })
const parolalar = (a: Kit.Proje, d: Pick<Durum, "parola" | "kayitli">): Parola[] => [
  ...(d.kayitli && a.kullanici && !d.parola ? [{ tur: "kullanici" as const, ad: a.kullanici, klasor: a.test }] : []),
  ...Veri.oku().kaynaklar.filter((k) => a.kaynaklar.includes(k.ad) && !Veri.parolaVar(k)).map(veriParolasi),
]

type Satir = readonly [string, string]
const projeSatiri = (test: string): Satir => [fs.existsSync(test) ? "Test projesi" : "Test projesi (oluşturulacak)", test]
/** Ayarların okunur listesi; onay kartında ve durumda aynı adlar geçer. `mod`: hangi akışın alanları yazılsın. */
function liste(a: Kit.Proje, mod: Kit.Mod = a.mod): Satir[] {
  return (
    [
      ["UI projesi", a.ui],
      ["Akış", a.mod === "lokal" ? "Lokal: uygulama bu bilgisayarda çalışır" : "Test ortamı"],
      ["Adres", mod === "lokal" ? a.lokal.adres : a.ortam.adres],
      ["Başlatma komutu", mod === "lokal" ? a.lokal.baslat : ""],
      ["Test ortamına çıkan dal", mod === "ortam" ? a.ortam.dal : ""],
      ["Depo içindeki klasör", mod === "ortam" ? a.ortam.alt : ""],
      ["Test kullanıcısı", a.kullanici],
      ["Derinlik", DERINLIK[a.derinlik]],
      ["Test veritabanları", a.kaynaklar.join(", ")],
      ["Sunucu kodu (BFF)", a.sunucu.bff],
      ["Sunucu kodu (BE)", a.sunucu.be],
      ["Tarayıcı", a.tarayici === "edge" ? "Edge" : "Chrome"],
      ["Tarayıcı sürücüsü", a.surucu],
      ["Java", a.java],
      ["Maven", a.maven],
      ["Maven settings.xml", a.mavenAyar],
    ] as Satir[]
  ).filter(([, value]) => value)
}
const AKISIN = ["Adres", "Başlatma komutu", "Test ortamına çıkan dal", "Depo içindeki klasör"]
/** Kartta yazacak farklar: değişenler, eklenenler ve silinenler. Akış değişince yeni akışın bütün alanları yazılır. */
function farklar(once: Kit.Proje | undefined, next: Kit.Proje): Satir[] {
  const before = new Map(once ? liste(once, next.mod).filter(([label]) => once.mod === next.mod || !AKISIN.includes(label)) : [])
  const after = new Map(liste(next))
  return [...[...after].filter(([label, value]) => before.get(label) !== value), ...[...before].filter(([label]) => !after.has(label)).map(([label, value]): Satir => [label, `silinecek (şimdiki: ${value})`])]
}

function sayfaDurumu(item: Sayfa, mod: Kit.Mod) {
  if (!item.secili) return "seçili değil"
  if (item.engel?.mod === mod) return `takıldı: ${item.engel.tur}`
  if (item.tamam) return "tamam"
  if (item.bekleyen) return { "id-onay": "test-id onayı bekliyor", "id-hazirla": "sırada", gonder: "Bitbucket'a gönderme onayı bekliyor", ortam: "test ortamına çıkmayı bekliyor" }[item.bekleyen] ?? "sırada"
  return item.kismi ? "bir bölümü geçti" : "sırada"
}

function durumYazisi(d: Durum, folder: string) {
  const a = d.ayar
  const lines = [`Test kiti programın içinde hazır (sürüm ${Kit.surum}); ayrıca kurulacak bir şey yok.`]
  const { sart, sonra } = eksikler(a, d, d.kayitli)
  if (d.kayitli) lines.push(`\nKayıtlı ayarlar:\n${[projeSatiri(a.test), ...liste(a)].map(([label, value]) => `- ${label}: ${value}`).join("\n")}\n- Kendiliğinden başlama: ${saatler(a.zaman)}`)
  else {
    const suggestion = a.ui ? Kit.uiOneri(a.ui) : undefined
    lines.push(
      `\nBu klasör için test otomasyonu henüz kurulmadı: ${folder}`,
      ...(a.ui ? [`Açık klasör bir UI projesi. Testler için önerilen klasör: ${a.test}`] : Kit.hazirProje(folder)
          ? ["Açık klasör hazır bir Cucumber test projesi. Kit kendiliğinden bağlı: test_kiti aracıyla testler koşulur, kırılan seçici onarılır; bunun için kurulum gerekmez. Yeni sayfaların testini yazdırmak için UI projesi de gerekir (setup)."]
          : testProjesi(folder)
            ? ["Açık klasör bir Java projesi ama Cucumber testi görünmüyor. Testler buraya eklenecekse test_folder ile bu klasörü ver; Gradle projesinde heal.config.json içine testCommand ve tagArgument yazılmalı."]
            : []),
      ...(suggestion ? [`package.json'a göre başlatma komutu "${suggestion.baslat}", adres ${suggestion.adres}${suggestion.kesin ? "" : " (tahmin)"}.`] : []),
    )
    const others = Kit.projeler().map((item) => item.test)
    if (others.length) lines.push(`Kurulmuş başka test projeleri (project ile verilir): ${others.join(", ")}`)
  }
  lines.push(
    `\nBu bilgisayarda bulunanlar:\n- Java: ${a.java || d.bulunan.java || "yok"}\n- Maven: ${a.maven || d.bulunan.maven || "yok"}\n- Tarayıcı sürücüsü: ${WebSurucu.anlat(a.tarayici, a.surucu).metin}`,
    `- Tanımlı test veritabanları: ${Veri.oku().kaynaklar.map((item) => item.ad).join(", ") || "yok (isteğe bağlı)"}`,
  )
  if (sart.length) lines.push(`\nKurmak için kullanıcıdan öğrenilecekler:\n${sart.map((item) => `- ${item}`).join("\n")}\n- user: uygulama giriş istiyorsa test kullanıcısının adı (parolası değil)`)
  if (sonra.length) lines.push(`\nTestler koşmadan önce tamamlanacaklar:\n${sonra.map((item) => `- ${item}`).join("\n")}`)
  const pages = d.plan?.sayfalar ?? []
  if (d.kayitli) {
    const chosen = pages.filter((item) => item.secili)
    lines.push(`\nSayfalar: ${pages.length} bulundu, ${chosen.length} seçili, ${chosen.filter((item) => item.tamam).length} tamam, ${chosen.filter((item) => item.engel?.mod === a.mod).length} takıldı.`)
    lines.push(d.surucu?.bekleme ? `Çalışıyor, bekliyor: ${d.surucu.bekleme.neden}` : d.surucu?.calisiyor ? `Çalışıyor: ${d.surucu.adim || "hazırlanıyor"}` : `Çalışmıyor.${d.surucu?.not ? ` ${d.surucu.not}` : ""}`)
  }
  return lines.join("\n")
}

function sayfaListesi(d: Durum) {
  const pages = d.plan?.sayfalar ?? []
  if (pages.length === 0) return d.surucu?.calisiyor ? "Sayfalar bulunuyor; birazdan yeniden bakın." : `Sayfa bulunamadı. ${d.surucu?.not ?? ""}`
  return `${pages.length} sayfa (ad | adres | modül | durum):\n${pages.slice(0, 300).map((item) => `${item.ad} | ${item.rota || "-"} | ${item.modul} | ${sayfaDurumu(item, d.ayar.mod)}`).join("\n")}${pages.length > 300 ? `\n... (${pages.length - 300} sayfa daha)` : ""}`
}

/** Sürücü bir işe başladıysa bitmesi ya da süre dolması beklenir. `kisa`: başlatılmış çalışma beklenmez, yalnızca sayfaların bulunması gibi kısa işler. */
async function bitince(oku: () => Durum, sure: number, signal: AbortSignal, kisa = false) {
  const end = Date.now() + sure
  for (;;) {
    const d = oku()
    if (!d.surucu?.calisiyor || (kisa && d.surucu.acik) || Date.now() > end || signal.aborted) return d
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
}

export const Plugin = {
  id: "kurum.tool.test-otomasyonu",
  effect: Effect.fn("KurumOtomasyonTool.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service
    const location = yield* Location.Service
    // Yeni kaydedilen proje ya da veritabanı, süren sohbetler kesilmeden bu klasörün araç listesine girer.
    yield* Effect.acquireRelease(
      Effect.sync(() => Kit.aracTazele(() => Effect.runPromise(ctx.tool.reload()))),
      (birak) => Effect.sync(birak),
    )
    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false, permission: name },
          description,
          input: Input,
          execute: (ham: Input, context) =>
            Effect.gen(function* () {
              const y = Kit.yonetim.bagli
              if (!y) return yield* Effect.fail(new ToolFailure({ message: "Test otomasyonu yalnızca Kurum Ajan'ın arayüzü açıkken yönetilebilir." }))
              const input = duzelt(ham, location.directory)
              programDenetle(input)
              const folder = input.project ?? location.directory
              const oku = () => y.durum(folder) as Durum
              const sor = (kapsam: string, ayar: readonly Satir[], kalici = false) =>
                permission.assert({ action: name, resources: [kapsam], ...(kalici ? { save: [kapsam] } : {}), metadata: { ayar }, ...Permission.invocation(context) })
              /**
               * Kartta hangi test projesi olduğu hep yazar; "hep izin ver" (`kalici`) de yalnızca o projeyi kapsar. Komut ve program
               * yolu içeren ayarlarda "hep izin ver" sunulmaz.
               */
              const izin = (test: string, ayar: readonly Satir[], kalici = false) => sor(`${input.action} ${Kit.key(test)}`, [projeSatiri(test), ...ayar], kalici)
              const yap = <A>(is: (signal: AbortSignal) => Promise<A>) =>
                Effect.tryPromise({ try: is, catch: (error) => new ToolFailure({ message: error instanceof Error ? error.message : String(error) }) })
              const son = (d: Durum, test: string, once = ""): Sonuc => ({ content: `${once}${once ? "\n\n" : ""}${durumYazisi(d, test)}`, parola: parolalar(d.ayar, d) })

              const run = Effect.gen(function* () {
                // Kullanıcı sürücüyü az önce koymuş olabilir.
                const d = y.durum(folder, ["status", "setup", "start"].includes(input.action)) as Durum
                const kayitli = () => {
                  if (!d.kayitli) throw new ToolFailure({ message: `Bu klasör için test otomasyonu kurulmamış: ${folder}. Önce status, sonra setup kullan.` })
                }
                const islem = (body: Record<string, unknown>) => yap(() => y.islem({ klasor: d.ayar.test, ...body }))
                /**
                 * Testleri koşturan işlerin onayı. Projenin kendi dosyasında henüz onaylanmamış bir test komutu varsa kartta yazar ve
                 * "hep izin ver" denmiş olsa da sorulur.
                 */
                const kosmaIzni = Effect.fnUntraced(function* (ayar: readonly Satir[]) {
                  const satirlar = yield* Effect.promise(() => Kit.projeKomutlari(d.ayar))
                  const iz = Kit.komutIzi(satirlar)
                  if (iz === "" || iz === d.ayar.komut) return yield* izin(d.ayar.test, ayar, true)
                  yield* sor(`${input.action} komut ${iz}`, [projeSatiri(d.ayar.test), ...ayar, ...satirlar])
                  yield* islem({ islem: "komut-onay", iz })
                })
                switch (input.action) {
                  case "status":
                    return son(d, folder)
                  case "setup": {
                    const test = input.test_folder ?? (d.kayitli ? d.ayar.test : testKlasoru(folder, input.ui ?? d.ayar.ui))
                    const own = Kit.proje(test) ? yield* yap((signal) => bitince(() => y.durum(test) as Durum, 15_000, signal, true)) : d
                    // Bu test klasörü başka bir yerden kurulmuşsa ayarları korunur, yalnızca söylenenler değişir.
                    const base = Kit.proje(test)
                    if (base && own.surucu?.calisiyor) return yield* Effect.fail(new ToolFailure({ message: "Bu test projesi şu an çalışıyor. Ayar değişecekse kullanıcıya sor, stop ile durdur, sonra setup kullan." }))
                    const a = base ?? { ...d.ayar, test }
                    const sil = new Set<string>(input.clear)
                    const metin = (field: (typeof SILINEBILIR)[number], value: string | undefined, old: string) => (sil.has(field) ? "" : (value ?? old))
                    const ui = input.ui ?? a.ui
                    const mod = input.flow ?? a.mod
                    const suggestion = !base && mod === "lokal" && path.isAbsolute(ui) ? Kit.uiOneri(ui) : undefined
                    const next: Kit.Proje = {
                      ...a,
                      mod,
                      ui,
                      // Seçilmeyen akışın alanları kartta yazmaz; bu yüzden değişmez, yeni projede de boş kalır.
                      lokal: mod === "lokal" ? { adres: input.url ? adresle(input.url) : (suggestion?.adres ?? a.lokal.adres), baslat: metin("start_command", input.start_command, suggestion?.baslat ?? a.lokal.baslat) } : (base?.lokal ?? { adres: "", baslat: "" }),
                      ortam: mod === "ortam" ? { adres: input.url ? adresle(input.url) : a.ortam.adres, dal: input.branch ?? a.ortam.dal, alt: metin("subfolder", input.subfolder, a.ortam.alt) } : (base?.ortam ?? Kit.bosProje(test).ortam),
                      kullanici: metin("user", input.user, a.kullanici),
                      derinlik: input.depth ?? a.derinlik,
                      kaynaklar: sil.has("databases") ? [] : input.databases?.length ? input.databases.map((item) => item.trim().toLowerCase()) : a.kaynaklar,
                      sunucu: { bff: metin("bff", input.bff, a.sunucu.bff), be: metin("be", input.be, a.sunucu.be) },
                      tarayici: input.browser ?? a.tarayici,
                      surucu: metin("driver", input.driver, a.surucu),
                      java: metin("java", input.java, a.java),
                      maven: metin("maven", input.maven, a.maven),
                      mavenAyar: metin("maven_settings", input.maven_settings, a.mavenAyar),
                    }
                    const unknown = next.kaynaklar.filter((item) => !Veri.oku().kaynaklar.some((k) => k.ad === item))
                    if (unknown.length) return yield* Effect.fail(new ToolFailure({ message: `Tanımlı olmayan veritabanı: ${unknown.join(", ")}. Önce database ile ekle.` }))
                    const { sart } = eksikler(next, own, base !== undefined || input.flow !== undefined)
                    if (sart.length) return { content: `Kaydedilmedi. Önce şunları kullanıcıya tek soruda sor:\n${sart.map((item) => `- ${item}`).join("\n")}` }
                    const changes = farklar(base, next)
                    if (base && changes.length === 0) return son(own, test, "Bu ayarlar zaten kayıtlı.")
                    const eskiParola = base && own.parola && base.kullanici.toLowerCase() !== next.kullanici.toLowerCase()
                    yield* izin(test, [...changes, ...(eskiParola ? [["Kayıtlı parola", next.kullanici ? `silinecek; ${next.kullanici} için yenisi istenir` : "silinecek"] as const] : [])])
                    // Kart beklerken kullanıcı formdan kaydetmiş olabilir; onun değişikliği ezilmez.
                    const iz = (value: Kit.Proje | undefined) => JSON.stringify({ ...value, zaman: undefined })
                    if (iz(Kit.proje(test)) !== iz(base)) return yield* Effect.fail(new ToolFailure({ message: "Onay beklenirken ayarlar başka yerden değişti; kaydedilmedi. status ile yeniden bak, gerekiyorsa setup'ı yinele." }))
                    yield* yap(() => y.ayarla({ ayar: next }))
                    yield* Effect.promise(() => Kit.araclariTazele())
                    const after = yield* yap((signal) => bitince(() => y.durum(test) as Durum, 90_000, signal))
                    const ignored = mod === "ortam" && input.start_command ? "\nstart_command yalnızca lokal akışta kullanılır; kaydedilmedi." : mod === "lokal" && (input.branch || input.subfolder) ? "\nbranch ve subfolder yalnızca test ortamı akışında kullanılır; kaydedilmedi." : ""
                    return { content: `Kaydedildi.${ignored}\n\n${durumYazisi(after, test)}\n\n${sayfaListesi(after)}\n\nSıradaki adım: sayfaları kullanıcıya kısaca özetle, hepsiyle mi yoksa bir bölümüyle mi başlanacağını sor.`, parola: parolalar(after.ayar, after) }
                  }
                  case "pages": {
                    kayitli()
                    const pages = d.plan?.sayfalar ?? []
                    const names = (list: readonly string[] | undefined) => {
                      if (!list) return []
                      if (list.includes("*")) return pages.map((item) => item.ad)
                      const missing = list.filter((item) => !pages.some((page) => page.ad === item))
                      if (missing.length) throw new ToolFailure({ message: `Listede olmayan sayfa: ${missing.join(", ")}. Adları pages çıktısındaki gibi yaz.` })
                      return [...list]
                    }
                    const [select, deselect, first] = [names(input.select), names(input.deselect), names(input.first ? [input.first] : undefined)[0]]
                    const fix = input.page && input.route ? names([input.page])[0] : undefined
                    const add = !fix && input.file && input.route ? input.file : undefined
                    const changes: Satir[] = [
                      ...(select.length ? [["Otomatize edilecek", input.select!.includes("*") ? `bütün sayfalar (${select.length})` : select.join(", ")] as const] : []),
                      ...(deselect.length ? [["Çıkarılacak", input.deselect!.includes("*") ? "ötekilerin hepsi" : deselect.join(", ")] as const] : []),
                      ...(first ? [["Öne alınacak", first] as const] : []),
                      ...(fix ? [["Adresi düzeltilecek", `${fix}: ${input.route}`] as const] : []),
                      ...(add ? [["Eklenecek sayfa", `${add} (${input.route})`] as const] : []),
                    ]
                    if (changes.length === 0) return { content: sayfaListesi(d) }
                    yield* izin(d.ayar.test, changes, true)
                    // Önce çıkarma: "yalnızca şu sayfalar" isteği deselect ["*"] ve select ile verilir.
                    if (deselect.length) yield* islem({ islem: "sec", sayfalar: deselect, secili: false })
                    if (select.length) yield* islem({ islem: "sec", sayfalar: select, secili: true })
                    if (fix) yield* islem({ islem: "adres", ad: fix, rota: input.route })
                    if (add) yield* islem({ islem: "sayfa-ekle", dosya: add, rota: input.route })
                    if (first) yield* islem({ islem: "one-al", ad: first })
                    return { content: `Kaydedildi.\n${sayfaListesi(oku())}` }
                  }
                  case "start": {
                    kayitli()
                    const need = parolalar(d.ayar, d)
                    if (need.length) return { content: "Başlatılmadı: parola gerekli. Kullanıcı aşağıdaki korumalı alana yazınca haber verilir; şimdi turunu bitir.", parola: need }
                    // Sayfalar bulunurken de "çalışıyor" görünür; o sırada başlatılırsa bulma bitince sürer.
                    if (d.surucu?.calisiyor && d.surucu.acik) return { content: `Zaten çalışıyor: ${d.surucu.adim}` }
                    const pages = d.plan?.sayfalar ?? []
                    yield* kosmaIzni([["Başlatılacak", pages.length ? `${pages.filter((item) => item.secili && !item.tamam).length} sayfanın testleri yazılıp koşulacak` : "bulunan bütün sayfaların testleri yazılıp koşulacak"]])
                    yield* islem({ islem: "baslat" })
                    // Ayar hatası ilk saniyelerde belli olur; kullanıcı onu hemen duysun.
                    const after = yield* yap((signal) => bitince(oku, 6_000, signal))
                    const driver = WebSurucu.anlat(d.ayar.tarayici, d.ayar.surucu)
                    return { content: after.surucu?.calisiyor ? `Başladı; kendi kendine sürüyor. İlerleme "Test otomasyonu" ekranında (soldaki tüp simgesi).${driver.tamam ? "" : ` Dikkat: ${driver.metin}.`} Kullanıcıya bunu söyle ve turunu bitir; durumu tekrar tekrar sorma.` : `Çalışmıyor. ${after.surucu?.not ?? ""}` }
                  }
                  case "stop":
                    kayitli()
                    yield* izin(d.ayar.test, [["Durdurulacak", d.surucu?.adim || "süren çalışma"]], true)
                    yield* islem({ islem: "durdur" })
                    return { content: "Durduruldu. Yarım kalan sayfa saklandı; start ile kaldığı yerden sürer." }
                  case "run_all":
                    kayitli()
                    yield* kosmaIzni([["Koşulacak", "biten bütün testler, birlikte"]])
                    yield* islem({ islem: "hepsini-kos" })
                    return { content: "Biten testlerin hepsi koşuluyor. Sonuç Test otomasyonu ekranındaki Rapor'da ve report çıktısında yazar. Bekleme, turunu bitir." }
                  case "retry": {
                    kayitli()
                    const page = d.plan?.sayfalar.find((item) => item.ad === input.page)
                    if (!page?.engel) return yield* Effect.fail(new ToolFailure({ message: `"${input.page ?? ""}" adında takılmış bir sayfa yok.` }))
                    yield* izin(d.ayar.test, [["Yeniden denenecek", page.ad]], true)
                    yield* islem({ islem: "yeniden", ad: page.ad })
                    return { content: `${page.ad} sıraya alındı.${oku().surucu?.calisiyor ? "" : " Çalışmıyorsa start ile başlat."}` }
                  }
                  case "schedule": {
                    kayitli()
                    const old = d.ayar.zaman
                    if (input.days?.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) return yield* Effect.fail(new ToolFailure({ message: "days 1 (pazartesi) ile 7 (pazar) arasındaki günlerdir." }))
                    const zaman = { acik: input.enabled ?? true, basla: input.from ? saat(input.from) : old.basla, bitir: input.to ? saat(input.to) : old.bitir, gunler: input.days?.length ? [...new Set(input.days)].sort() : old.gunler }
                    yield* kosmaIzni([["Kendiliğinden başlama", saatler(zaman)]])
                    yield* islem({ islem: "zaman", zaman })
                    return { content: `Kaydedildi: ${saatler(zaman)}.${zaman.acik ? " Bilgisayar açık ve uyanık, Kurum Ajan da açık kalmalı; ekran kilitlenebilir." : ""}` }
                  }
                  case "report": {
                    kayitli()
                    const report = (yield* islem({ islem: "rapor" })) as { metin: string; dosya: string }
                    return { content: `${report.metin}\n\nYazdırılabilir rapor: ${report.dosya}` }
                  }
                  case "database": {
                    const ad = input.name?.toLowerCase()
                    if (!ad) return yield* Effect.fail(new ToolFailure({ message: "database için name gerekli" }))
                    const all = Veri.oku()
                    const old = all.kaynaklar.find((item) => item.ad === ad)
                    if ([input.address, input.schema, input.user, input.tns, input.jdbc_driver].every((item) => item === undefined)) {
                      if (!old) return yield* Effect.fail(new ToolFailure({ message: `"${ad}" adlı veritabanı yok. Eklemek için address, schema ve user gerekli; kullanıcıya sor.` }))
                      if (!Veri.parolaVar(old)) return { content: `"${ad}" için parola girilmemiş; kullanıcı aşağıdaki korumalı alana yazmalı.`, parola: [veriParolasi(old)] }
                      const answer = yield* yap((signal) => Veri.dene(old, signal))
                      return { content: `"${ad}" veritabanına bağlanıldı (${answer.ms} ms)${answer.tablo === undefined ? "" : `, ${answer.tablo} tablo görünüyor`}.` }
                    }
                    // Başka sürücülerin adresi program da çalıştırabilir (H2'nin INIT seçeneği gibi).
                    if (/^jdbc:(?!oracle:thin:@)/i.test(input.address ?? "")) return yield* Effect.fail(new ToolFailure({ message: "Sohbetten yalnızca Oracle adresi eklenir: sunucu:1521/servis, tnsnames.ora adı ya da jdbc:oracle:thin:@ ile başlayan adres." }))
                    const next: Veri.Kaynak = { ad, adres: input.address ?? old?.adres ?? "", sema: input.schema ?? old?.sema ?? "", kullanici: input.user ?? old?.kullanici ?? "" }
                    const missing = [next.adres ? "" : "address", next.sema ? "" : "schema", next.kullanici ? "" : "user"].filter(Boolean)
                    if (missing.length) return { content: `Kaydedilmedi. Kullanıcıya sor: ${missing.join(", ")}.` }
                    // Yeni veritabanı açık projeye de bağlanır; ayrıca setup gerekmez. Var olanın seçimine dokunulmaz.
                    const bagla = !old && d.kayitli && !d.surucu?.calisiyor
                    const genel = { tns: input.tns ?? all.tns, surucu: input.jdbc_driver ?? all.surucu, java: all.java }
                    yield* sor(`database ${ad}`, [
                      ["Test veritabanı", old ? `${ad} (kayıtlı, değişecek)` : ad],
                      ["Adres", next.adres],
                      ["Şema", next.sema],
                      ["Kullanıcı", next.kullanici],
                      ...(input.tns ? [["tnsnames.ora (bütün veritabanları için)", input.tns] as const] : []),
                      ...(input.jdbc_driver ? [["JDBC sürücüsü (bütün veritabanları için)", input.jdbc_driver] as const] : []),
                      ...(bagla ? [["Okuyabilecek test projesi", d.ayar.test] as const] : []),
                    ])
                    yield* yap(async () => {
                      // Önce denetlenir: geçersiz veritabanı yüzünden ortak ayarlar yarım değişmesin.
                      await Veri.denetle(next, { ...all, ...genel }, false).catch((error) => {
                        // Üretime benzeyen adı yalnızca kullanıcının kendisi, Ayarlar'da onaylayabilir.
                        throw error instanceof Veri.UretimError ? new Error(`${error.message} Sohbetten eklenmez; gerçekten test veritabanıysa kullanıcı Ayarlar, Veritabanı sayfasından eklemeli.`) : error
                      })
                      if (input.tns || input.jdbc_driver) Veri.genelKaydet(genel)
                      await Veri.kaydet(next, old?.ad, undefined, false, true)
                    })
                    const p = bagla ? Kit.proje(d.ayar.test) : undefined
                    const baglandi = p !== undefined && (yield* yap(() => y.ayarla({ ayar: { ...p, kaynaklar: [...new Set([...p.kaynaklar, ad])] } }).then(() => true, () => false)))
                    yield* Effect.promise(() => Kit.araclariTazele())
                    const saved = Veri.kaynak(ad)
                    const note = !old && d.kayitli && !baglandi ? ` Test projesi şu an çalıştığı için bu veritabanı ona bağlanmadı; durunca setup {databases: ${JSON.stringify([...d.ayar.kaynaklar, ad])}} kullan.` : ""
                    return Veri.parolaVar(saved)
                      ? { content: `"${ad}" kaydedildi.${note} Bağlantıyı denemek için database {name: "${ad}"} kullan.` }
                      : { content: `"${ad}" kaydedildi.${note} Kullanıcı parolasını aşağıdaki korumalı alana yazınca bağlantı denenebilir; şimdi turunu bitir.`, parola: [veriParolasi(saved)] }
                  }
                }
              })
              const result: Sonuc = yield* run
              return { content: result.content, ...(result.parola?.length ? { metadata: { parola: result.parola } } : {}) }
            }).pipe(
              Effect.catchDefect((defect) => (defect instanceof ToolFailure ? Effect.fail(defect) : Effect.die(defect))),
              Effect.mapError((error) => (error instanceof ToolFailure ? error : new ToolFailure({ message: error instanceof Error ? error.message : String(error) }))),
            ),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
