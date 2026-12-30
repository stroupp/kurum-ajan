export * as Dallar from "./dallar"

import { Audit } from "@opencode/util/kurum/audit"
import { GuardProxy } from "@opencode/util/kurum/proxy"
import { Settings } from "@opencode/util/kurum/settings"
import fs from "node:fs"
import path from "node:path"
import { Anlik } from "./anlik"
import { ProjectFiles } from "./files"
import { calistir, Git, GitHatasi, listesi, oku, satirlar } from "./git"
import { Otomasyon } from "./otomasyon"
import { UiDepo } from "./ui-depo"

/**
 * Git panelinin dal işlemleri. Yalnızca kullanıcının düğmeleriyle çalışır; ajanın git komutlarından ayrıdır.
 * Kaybolabilecek bir iş sessizce silinmez: zorla geçiş, zorla gönderme ve ana dala gönderme yoktur; commit edilmemiş
 * değişiklikler için kullanıcıya sorulur, silinen dalın commit numarası geri verilir.
 */

const { FileError } = ProjectFiles

/**
 * Dosyaları ya da dalları değiştiren komut. Süre sınırı yoktur: yarıda öldürülen git depoyu kilitli ve dosyaları yarım bırakır.
 * Depodaki `.lfsconfig` bu sırada büyük dosyaları başka bir sunucudan isteyebilir; istekler ağ kilidinden geçer.
 */
const degistir = async (d: Depo, args: readonly string[], secenek: Git.Secenek = {}) => {
  const vekil = `http://127.0.0.1:${await GuardProxy.port()}`
  // Git'in vekil ayarı ortam değişkeninden, adrese özel olanı da genel ayardan önce gelir; hepsi değiştirilir.
  const ayarlar = await (d.vekiller ??= oku(d.kok, "config", "--name-only", "--get-regexp", "^http\\..*proxy$").then((text) => satirlar(text).filter((ad) => !ad.includes("=")), () => []))
  const yerel = "localhost,127.0.0.1,::1"
  const ortam = { HTTP_PROXY: vekil, HTTPS_PROXY: vekil, http_proxy: vekil, https_proxy: vekil, NO_PROXY: yerel, no_proxy: yerel, ...secenek.ortam }
  return calistir(d.kok, [...["http.proxy", ...ayarlar].flatMap((ad) => ["-c", `${ad}=${vekil}`]), ...args], { sure: 0, kanca: true, ...secenek, ortam })
}
/**
 * Dosyaları değiştiren iş; başarısız olursa klasör ve git'in kayıtları önceki hale döner. `dokunur` işin değiştirebileceği
 * bütün yollar, `kaynaklar` dosyaları alabileceği commit'lerdir.
 */
const geriAlinabilir = <T>(d: Depo, dokunur: Iterable<string>, kaynaklar: readonly string[], is: (anlik: Anlik.Anlik) => Promise<T>) => Anlik.dene(d, (args, ek) => degistir(d, args, ek), dokunur, kaynaklar, is)
/** Uzak depoyla konuşan komut; yarıda kesilmesi yereli bozmaz. */
const uzakla = (d: Depo, args: readonly string[]) => calistir(d.kok, args, { sure: 600_000, kanca: true })

/** "Your local changes to the following files would be overwritten" listesindeki dosyalar. */
const ustuneYazilacak = (text: string) => (/would (?:be (?:overwritten|removed)|lose untracked files)/i.test(text) ? satirlar(text).flatMap((line) => (line.startsWith("\t") ? [line.trim()] : [])) : [])
const saydir = (files: readonly string[], sinir = 5) => files.slice(0, sinir).join(", ") + (files.length > sinir ? ` ve ${files.length - sinir} dosya daha` : "")
const ustuneYazilacakti = (files: readonly string[]) => `Klasörünüzdeki şu dosyaların üstüne yazılacaktı: ${saydir(files)}. Adlarını değiştirip ya da taşıyıp yeniden deneyin.`
const UZAKTA_YENI = "Uzak depoda sizde olmayan commit var. Önce Çek'e basın."

function anlat(text: string) {
  const files = ustuneYazilacak(text)
  if (files.length) return ustuneYazilacakti(files)
  if (/dubious ownership/i.test(text)) return "Git bu klasöre güvenmiyor, çünkü sahibi başka bir kullanıcı. Terminalde bir kez şunu çalıştırın: git config --global --add safe.directory \"<proje klasörü>\""
  if (/could not read (?:Username|Password)|Authentication failed|terminal prompts disabled|Permission denied \(|\b(?:401|403)\b/i.test(text)) return "Git girişi yapılamadı. Bu depoya bir kez terminalden erişip girişinizi kaydedin (git ls-remote)."
  if (/tell me who you are|empty ident|no email was given/i.test(text)) return "Git'te adınız ve e-postanız tanımlı değil. git config --global user.name ve user.email ile girin."
  const kilit = /Unable to create '([^']+\.lock)': File exists/i.exec(text)?.[1]
  if (kilit) return `Bu depoda başka bir Git işlemi sürüyor. Birkaç dakika sonra da böyleyse ve başka Git programı açık değilse şu dosyayı silin: "${path.resolve(kilit)}".`
  if (/could not write index|unable to write (?:new )?index/i.test(text)) return "Git'in dizin dosyası (.git\\index) başka bir programda açık. Kapatıp yeniden deneyin."
  const acik = /failed to remove (.+?): |unable to unlink (?:old )?'([^']+)'/i.exec(text)
  if (acik) return `Şu dosya başka bir programda açık: ${acik[1] ?? acik[2]}. Kapatıp yeniden deneyin.`
  if (/non-fast-forward|fetch first|\[rejected\]/i.test(text)) return UZAKTA_YENI
  if (/remote rejected|hook declined/i.test(text)) return `Uzak depo kabul etmedi: ${satirlar(text).filter((line) => /^remote:\s*\S/.test(line)).map((line) => line.slice(7).trim()).join(" ").slice(0, 400) || "gerekçe yazılmadı"}`
  if (/cannot lock ref|exists; cannot create/i.test(text)) return "Bu ad var olan bir dalın adıyla çakışıyor (örneğin \"a\" varken \"a/b\" açılamaz)."
  if (/Not possible to fast-forward/i.test(text)) return "Git ayarınız (merge.ff=only) ayrılmış iki dalın birleştirilmesine izin vermiyor."
  if (/unrelated histories|no merge base/i.test(text)) return "Bu iki dalın ortak geçmişi yok; birleştirilemez."
  if (/resolve your current index|needs merge|unmerged files|not concluded/i.test(text)) return "Önce çakışan dosyaları çözüp commit edin."
  if (/lfs/i.test(text) && /smudge|batch response|download/i.test(text)) return "Depodaki büyük dosyalar (LFS) sunucusundan alınamadı. Sunucu iç ağda değilse bağlantıya izin verilmez."
  const suzgec = /external filter '([^']+)' failed|(?:smudge|clean) filter '?([^' ]+)'? failed/i.exec(text)
  if (suzgec) return `Deponun dosya süzgeci çalışmadı: ${(suzgec[1] ?? suzgec[2])!.slice(0, 80)}.`
  if (/used by worktree|checked out at/i.test(text)) return "Bu dal başka bir çalışma klasöründe (worktree) açık."
  if (/timed out/i.test(text)) return "Git işlemi zamanında bitmedi."
  if (/Could not resolve host|unable to access|Could not read from remote|Connection (?:refused|reset|timed out)|does not appear to be a git repository/i.test(text)) return "Uzak depoya ulaşılamadı. Ağ bağlantınızı ve depo adresini kontrol edin."
  const lines = satirlar(text).filter((line) => !/^(?:hint:|Created autostash|Applied autostash|Not committing merge|git \S+: \d+$)/.test(line))
  if (!lines.length) return "Deponun bir kancası (hook) işlemi reddetti ya da hata verdi."
  return (lines.find((line) => /^(?:fatal|error):/i.test(line)) ?? lines.at(-1)!).slice(0, 300)
}
function mesaji(error: unknown): string {
  const { code, path: file } = error as NodeJS.ErrnoException
  if (file && /^(?:EBUSY|EPERM|EACCES)$/.test(code ?? "")) return `Şu dosya başka bir programda açık ya da yazmaya kapalı: ${file}. Kapatıp yeniden deneyin.`
  if (error instanceof Anlik.Okunamadi) return `Şu dosya okunamıyor, başka bir programda açık olabilir: ${error.message}. Kapatıp yeniden deneyin.`
  return error instanceof GitHatasi ? anlat(error.message) : error instanceof Error ? error.message : String(error)
}

function cevir(error: unknown): never {
  if (error instanceof Anlik.Geri) {
    const { kalan } = error
    const adlar = saydir(kalan?.dosyalar ?? [])
    const sonuc = !kalan
      ? ["Dosyalarınız işlemden önceki halinde."]
      : [
          {
            acik: `Şunlar bu sırada değişti ya da başka programda açık, olduğu gibi bırakıldı: ${adlar}.`,
            karisti: `Aynı anda başka bir Git programı da çalıştığı için geri dönülmedi${adlar && `; şunlar değişmiş olabilir: ${adlar}`}.`,
            yarim: adlar ? `Önceki hale dönüş tamamlanamadı; şunları kontrol edin: ${adlar}.` : "Dosyalarınız yerine döndü ama Git'in kayıtları dönemedi; hazırladığınız (staged) değişiklikleri kontrol edin.",
          }[kalan.durum],
          kalan.klasor && `Önceki hallerinin kopyası: "${kalan.klasor}".`,
          kalan.kenarda && (adlar || kalan.durum === "karisti" ? "Değişiklikleriniz kenarda duruyor; panelden geri getirebilirsiniz." : "Kenarda da bir kopyaları duruyor."),
        ]
    const neden = mesaji(error.neden)
    throw new FileError([/[.!?]$/.test(neden) ? neden : `${neden}.`, ...sonuc].filter(Boolean).join(" "), error.neden instanceof FileError ? error.neden.status : 400)
  }
  if (error instanceof FileError) throw error
  if (error instanceof GitHatasi && /not a git repository/i.test(error.message)) throw new FileError("Bu klasör bir Git deposu değil.")
  throw new FileError(mesaji(error))
}

interface Depo {
  /** Açık proje; deponun alt klasörü olabilir. */
  readonly root: string
  readonly kok: string
  readonly git: string
  readonly ortak: string
  /** Projenin depo içindeki yeri ("arayuz/"); kökteyse boştur. */
  readonly on: string
  /** Git'in vekil sunucu ayarlarının adları; ilk gerektiğinde okunur. */
  vekiller?: Promise<string[]>
}

async function depo(root: string): Promise<Depo> {
  if (!root || !path.isAbsolute(root) || !fs.existsSync(root)) throw new FileError("Önce bir proje klasörü seçin.")
  const [kok, git, ortak, on = ""] = satirlar(await oku(root, "rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir", "--show-prefix"))
  if (!kok || !git || !ortak) throw new FileError("Bu klasör bir Git deposu değil.")
  return { root, kok: path.resolve(kok), git: path.resolve(git), ortak: path.resolve(root, ortak), on }
}

const dosyaOku = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8")
  } catch {
    return ""
  }
}
const bilgi = (file: string) => fs.lstatSync(file, { throwIfNoEntry: false })
/** Dosya, klasör ya da kopuk bağlantı; hiçbiri yoksa false. */
const duruyor = (file: string) => bilgi(file) !== undefined
/** Windows'ta dal adları dosya adıdır: harf büyüklüğü farklı iki ad aynı yere yazılır. */
const ayni = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Uzak depoların varsayılan dalları ("origin/develop"); klonlanırken ya da ilk yenilemede öğrenilir. */
const varsayilanlar = async (d: Depo) => satirlar(await oku(d.kok, "for-each-ref", "--format=%(symref:lstrip=2)", "refs/remotes/*/HEAD"))
const anaMi = (ad: string, varsayilan: readonly string[]) => ProjectFiles.anaDal(ad) || varsayilan.some((item) => ayni(item.slice(item.indexOf("/") + 1), ad))

const TURLER = [
  ["merge", "MERGE_HEAD"],
  ["am", "rebase-apply/applying"],
  ["rebase", "rebase-merge"],
  ["rebase", "rebase-apply"],
  ["cherry-pick", "CHERRY_PICK_HEAD"],
  ["revert", "REVERT_HEAD"],
] as const
/** Yarıda duran birleştirme ya da benzeri işlem. */
const suren = (d: Depo) => TURLER.find(([, file]) => duruyor(path.join(d.git, file)))?.[0]
const catisanlar = async (d: Depo) => listesi((await calistir(d.kok, ["diff", "--name-only", "--diff-filter=U", "-z"])).out)
const simdiki = (d: Depo) => oku(d.kok, "branch", "--show-current")

interface Kenar {
  readonly no: string
  readonly zaman: string
  /** Bırakıldığı dal. Birleştirmenin kenara koyup geri veremediği kayıtta yazmaz. */
  readonly dal: string | undefined
  readonly mesaj: string
  readonly sira: number
}
/** Kenara konanlar; sıra değişebildiği için işlemler commit numarasıyla yapılır. */
async function kenar(d: Depo): Promise<Kenar[]> {
  return satirlar(await oku(d.kok, "stash", "list", "--format=%H%x1f%cI%x1f%gs")).map((line, sira) => {
    const [no = "", zaman = "", metin = ""] = line.split("\x1f")
    const [, dal, mesaj = metin] = /^(?:WIP on|On) ([^:]+): (.*)$/.exec(metin) ?? []
    return { no, zaman, dal: dal === "(no branch)" ? "" : dal, mesaj, sira }
  })
}
/** Git'in birleştirme sürerken sakladığı commit edilmemiş değişiklikler. */
const saklanan = (d: Depo) => oku(d.kok, "rev-parse", "--verify", "--quiet", "MERGE_AUTOSTASH").catch(() => "")
const sonKenar = (d: Depo) => oku(d.kok, "rev-parse", "--verify", "--quiet", "refs/stash").catch(() => "")

/** Bu dalda bırakılanlar; dalı artık olmayanlar kaybolmasın diye her dalda gösterilir. */
async function gosterilecek(d: Depo, dal: string) {
  const hepsi = await kenar(d)
  const baska = [...new Set(hepsi.flatMap((item) => (item.dal && !ayni(item.dal, dal) ? [item.dal] : [])))]
  const duran = new Set(baska.length ? satirlar(await oku(d.kok, "for-each-ref", "--format=%(refname:lstrip=2)", ...baska.map((ad) => `refs/heads/${ad}`))) : [])
  return hepsi.flatMap(({ no, zaman, mesaj, dal: ad }) => (ad === undefined || ayni(ad, dal) ? [{ no, zaman, mesaj }] : ad && duran.has(ad) ? [] : [{ no, zaman, mesaj, sahip: ad }]))
}

/** Panelin üst bölümü: dal, uzak depoya göre yeri, yarıda duran işlem ve kenardakiler. Yalnızca okur. */
export async function durum(root: string) {
  const state = await ProjectFiles.gitState(root).catch((error) => {
    throw new FileError(anlat(error instanceof Error ? error.message : String(error)))
  })
  if (!state.depo) return state
  const d = await depo(root)
  const is = suren(d)
  // Panel sık yenilenir; gereken bütün başvurular tek komutla okunur.
  const refs = satirlar(await oku(root, "for-each-ref", "--format=%(refname)%1f%(objectname)%1f%(symref:lstrip=2)", "refs/remotes/*/HEAD", "refs/stash", ...(state.dal ? [`refs/heads/${state.dal}`] : []))).map((line) => line.split("\x1f"))
  const bul = (ad: string) => refs.find(([ref]) => ref === ad)?.[1]
  return {
    ...state,
    ...(state.dal ? {} : { ayrik: await oku(root, "rev-parse", "--short", "HEAD").catch(() => "") }),
    // Geçmiş yalnızca bu değişince yeniden alınır.
    bas: (state.dal && bul(`refs/heads/${state.dal}`)) || (await oku(root, "rev-parse", "--verify", "--quiet", "HEAD").catch(() => "")),
    ana: Boolean(state.dal) && anaMi(state.dal, refs.flatMap(([, , symref]) => (symref ? [symref] : []))),
    uzakVar: /^\s*\[remote "/m.test(dosyaOku(path.join(d.ortak, "config"))),
    ...(is ? { suren: await surenDurum(d, is) } : {}),
    kenar: bul("refs/stash") ? await gosterilecek(d, state.dal) : [],
  }
}

async function surenDurum(d: Depo, tur: (typeof TURLER)[number][0]) {
  const files = await catisanlar(d)
  return {
    tur,
    catisan: files.flatMap((file) => (file.startsWith(d.on) ? [file.slice(d.on.length)] : [])),
    // Proje deponun alt klasörüyse çakışma dışarıda da olabilir; düzenleyici orayı açamaz.
    disarida: files.flatMap((file) => (file.startsWith(d.on) ? [] : [path.join(d.kok, file)])),
    saklanan: tur === "merge" ? Boolean(await saklanan(d)) : duruyor(path.join(d.git, "rebase-merge", "autostash")),
  }
}

const DAL_ALANLARI = ["%(refname:lstrip=2)", "%(objectname:short)", "%(committerdate:iso-strict)", "%(contents:subject)"]
const sayi = (text: string, ad: "ahead" | "behind") => Number(new RegExp(`${ad} (\\d+)`).exec(text)?.[1] ?? 0)
/** Tire ile başlayan ad git'e seçenek gibi gider; elle hazırlanmış bir depoda olabilir. */
const tireli = (ad: string) => /(?:^|\/)-/.test(ad)
/** Dal penceresindeki listeler; en son değişen üsttedir. */
export async function liste(root: string) {
  const d = await depo(root).catch(cevir)
  const refs = async (nerede: string, sinir: number, ...ek: string[]) =>
    satirlar(await oku(root, "for-each-ref", "--sort=-committerdate", `--count=${sinir}`, `--format=${[...DAL_ALANLARI, ...ek].join("%1f")}`, nerede))
      .map((line) => line.split("\x1f"))
      .filter(([ad = ""]) => !tireli(ad))
  const [yerel, uzak, varsayilan, simdi, kenarda] = await Promise.all([
    refs("refs/heads", 1000, "%(upstream:lstrip=2)", "%(upstream:track,nobracket)"),
    refs("refs/remotes", 3000, "%(symref)"),
    varsayilanlar(d),
    simdiki(d),
    kenar(d),
  ])
  const izlenen = new Set(yerel.map((item) => item[4]))
  const birakilan = new Set(kenarda.map((item) => item.dal))
  return {
    yerel: yerel.map(([ad = "", no, zaman, mesaj, izledigi, iz = ""]) => ({
      ad, no, zaman, mesaj, uzak: izledigi, onde: sayi(iz, "ahead"), geride: sayi(iz, "behind"), kopuk: iz === "gone", simdi: ayni(ad, simdi), ana: anaMi(ad, varsayilan), birakilan: birakilan.has(ad),
    })),
    uzak: uzak.filter(([ad = "", , , , symref]) => !symref && !izlenen.has(ad)).map(([ad, no, zaman, mesaj]) => ({ ad, no, zaman, mesaj })),
    varsayilan: varsayilan.find((item) => item.startsWith("origin/")) ?? varsayilan[0],
  }
}

const NO = /^[0-9a-f]{7,64}$/
const sayfa = 30
/** Bulunulan dalın commit'leri; `gonderilmedi`, hiçbir uzak dalda bulunmayanlardır. */
export async function gecmis(root: string, atla = 0) {
  await depo(root).catch(cevir)
  const text = await oku(root, "log", "--format=%H%x1f%h%x1f%an%x1f%aI%x1f%D%x1f%s", `--max-count=${sayfa + 1}`, `--skip=${Math.max(0, Math.trunc(atla) || 0)}`).catch((error) => {
    if (/does not have any commits|unknown revision|bad default revision/i.test(String(error))) return ""
    return cevir(error)
  })
  const uzakVar = text && (await oku(root, "for-each-ref", "--count=1", "--format=%(refname)", "refs/remotes"))
  const yeni = new Set(uzakVar ? satirlar(await oku(root, "rev-list", "--max-count=2000", "HEAD", "--not", "--remotes")) : [])
  const hepsi = satirlar(text).map((line) => {
    const [no = "", kisa, yazar, zaman, isaret = "", mesaj] = line.split("\x1f")
    return { no, kisa, yazar, zaman, mesaj, gonderilmedi: yeni.has(no), isaret: isaret.split(", ").filter((item) => item && !item.startsWith("HEAD") && !item.endsWith("/HEAD")) }
  })
  return { commitler: hepsi.slice(0, sayfa), dahasi: hepsi.length > sayfa }
}

/** Bir commit'in değiştirdiği dosyalar; birleştirmede ilk ebeveyne göre. */
export async function commit(root: string, no: string) {
  if (!NO.test(no)) throw new FileError("Commit numarası geçersiz.")
  try {
    const { on } = await depo(root)
    const [, ebeveyn] = (await oku(root, "rev-list", "--parents", "--max-count=1", no)).split(" ")
    const alan = (await calistir(root, ["diff-tree", "-r", "-z", "-M", "--no-commit-id", "--name-status", ...(ebeveyn ? [ebeveyn, no] : ["--root", no])])).out.split("\0")
    const dosyalar: { dosya: string; eski?: string; durum: string; disarida?: boolean }[] = []
    for (let i = 0; i < alan.length - 1; ) {
      const kod = alan[i++]!
      const eski = /^[RC]/.test(kod) ? alan[i++]! : undefined
      const yol = alan[i++]!
      const disarida = !yol.startsWith(on)
      const kisalt = (value: string) => (value.startsWith(on) ? value.slice(on.length) : value)
      dosyalar.push({ dosya: disarida ? yol : kisalt(yol), ...(eski ? { eski: kisalt(eski) } : {}), durum: { A: "yeni", C: "yeni", D: "silindi", R: "tasindi" }[kod[0]!] ?? "degisti", ...(disarida ? { disarida } : {}) })
    }
    return { dosyalar: dosyalar.slice(0, 1000), toplam: dosyalar.length, onceki: ebeveyn ?? "", mesaj: await oku(root, "show", "-s", "--format=%B", no) }
  } catch (error) {
    return cevir(error)
  }
}

// ---- işlemler ----

const icinde = (dis: string, ic: string) => {
  const gercek = (folder: string) => (fs.existsSync(folder) ? fs.realpathSync.native(folder) : folder)
  const fark = path.relative(gercek(dis), gercek(ic))
  return !fark.startsWith("..") && !path.isAbsolute(fark)
}

/** Ajan ya da test otomasyonu aynı depoda yazarken dosyalar altından değiştirilmez. */
async function bosMu(d: Depo) {
  const buDepo = (folder: unknown) => typeof folder === "string" && folder !== "" && (icinde(d.kok, folder) || icinde(folder, d.kok))
  if (Otomasyon.calisanKlasorler().some(buDepo)) throw new FileError("Test otomasyonu bu depoda çalışıyor. Bitmesini bekleyin ya da durdurun.", 409)
  const active = Object.keys((await Otomasyon.cagir("GET", "/api/session/active")).data ?? {})
  const folders = await Promise.all(active.map((id) => Otomasyon.cagir("GET", `/api/session/${encodeURIComponent(id)}`).then((item) => item.data?.location?.directory, () => undefined)))
  if (folders.some(buDepo)) throw new FileError("Ajan bu depoda çalışıyor. Bitmesini bekleyin ya da durdurun.", 409)
}

async function dalda(d: Depo) {
  const ad = await simdiki(d)
  if (!ad) throw new FileError("Bir dalda değilsiniz. Önce bir dala geçin ya da buradan yeni dal açın.")
  return ad
}
const varMi = (d: Depo, ref: string) => calistir(d.kok, ["show-ref", "--verify", "--quiet", ref]).then(() => true, () => false)
const uzaklar = async (d: Depo) => satirlar(await oku(d.kok, "remote")).filter((ad) => !ad.startsWith("-"))
const yerelDallar = async (d: Depo) => satirlar(await oku(d.kok, "for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads"))
/** Commit edilmemiş dosyalar; yok sayılanlar hariç, bütün depoda. */
const degisenler = async (d: Depo) => listesi((await calistir(d.kok, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=normal"])).out).map((line) => line.slice(3))
/** İki yer arasında (ya da bir yerle çalışma klasörü arasında) değişen dosyalar. */
const farklilar = async (d: Depo, ...args: string[]) => listesi((await calistir(d.kok, ["diff", "--name-only", "--no-renames", "-z", ...args])).out)

const surmesin = (d: Depo) => {
  if (suren(d)) throw new FileError("Yarıda duran bir birleştirme var. Önce onu bitirin ya da vazgeçin.")
}

let gitSurumu: Promise<number> | undefined
/** 2.31 → 231. `--autostash` birleştirmede 2.27 ile geldi. */
function surum(d: Depo) {
  gitSurumu ??= oku(d.kok, "--version").then((text) => {
    const [, major = "0", minor = "0"] = /(\d+)\.(\d+)/.exec(text) ?? []
    return Number(major) * 100 + Number(minor)
  })
  gitSurumu.catch(() => (gitSurumu = undefined))
  return gitSurumu
}

/** "a/b/c.txt" → "a", "a/b" */
const ustleri = (file: string) => file.split("/").slice(0, -1).map((_, i, hepsi) => hepsi.slice(0, i + 1).join("/"))
/** Uzun dosya listelerini komut satırı sınırına sığacak parçalara böler. */
function parcalar(files: readonly string[]) {
  const out: string[][] = []
  let boy = Infinity
  for (const file of files) {
    if (boy + file.length > 20_000) {
      out.push([])
      boy = 0
    }
    out.at(-1)!.push(file)
    boy += file.length + 3
  }
  return out
}
/** Dosyaları bir commit'teki halleriyle çalışma klasörüne yazar; hazırlanmış değişikliklere dokunmaz. */
async function yerineKoy(d: Depo, kaynak: string, files: readonly string[]) {
  for (const parca of parcalar(files)) await degistir(d, ["--literal-pathspecs", "restore", `--source=${kaynak}`, "--worktree", "--", ...parca])
}
const eksikler = (d: Depo, files: Iterable<string>) => [...files].filter((file) => !duruyor(path.join(d.kok, file)))

/** Commit'i olmayan depoda HEAD yerine boş ağaç. */
const taban = async (d: Depo) => (await oku(d.kok, "rev-parse", "--verify", "--quiet", "HEAD").catch(() => "")) || (await calistir(d.kok, ["mktree"])).out.trim()
const izlenmeyenler = async (d: Depo, ...args: string[]) => listesi((await calistir(d.kok, ["--literal-pathspecs", "ls-files", "--others", "--exclude-standard", "-z", ...args])).out)

/** Git'in içeriğini değil bağlantının gösterdiği klasörü sakladığı, geri gelince gerçek klasöre dönüşecek yollar. */
async function baglantisiz(d: Depo) {
  const bakilan = new Map<string, boolean>()
  const baglanti = (klasor: string): string | undefined => {
    if (klasor === ".") return
    if (!bakilan.has(klasor)) bakilan.set(klasor, Boolean(bilgi(path.join(d.kok, klasor))?.isSymbolicLink()))
    return bakilan.get(klasor) ? klasor : baglanti(path.posix.dirname(klasor))
  }
  for (const file of await izlenmeyenler(d)) {
    const klasor = baglanti(path.posix.dirname(file))
    if (klasor) throw new FileError(`${klasor} başka bir klasöre bağlantı; bu dalda bırakılamaz. "Yanımda götür"ü seçin ya da klasörü .gitignore'a ekleyin.`)
  }
}

/** Kenara koyunca klasörden kalkacak bütün dosyalar: değişenler, yeniler ve git'in değişikliğini görmediği ya da saklamadığı ama sileceği dosyalar. */
async function birakilacaklar(d: Depo) {
  const { isaretli } = await Anlik.dizin(d)
  const degisen = await farklilar(d, await taban(d))
  const klasorOlan = degisen.filter((file) => bilgi(path.join(d.kok, file))?.isDirectory())
  const icindeki = klasorOlan.length ? await izlenmeyenler(d, "--ignored", "--", ...klasorOlan.slice(0, 200)) : []
  return [...new Set([...degisen, ...(await izlenmeyenler(d)), ...isaretli, ...icindeki])].filter((file) => !file.endsWith("/"))
}

/**
 * Commit edilmemiş her şeyi kenara koyar; koyacak bir şey yoksa false. Klasörden kalkan her dosyanın içeriği kayıtta aranır:
 * biri bile yoksa (yok sayılan, "değişmedi say" denen) iş geri alınır.
 */
async function kenaraKoy(d: Depo, anlik: Anlik.Anlik, files: readonly string[]) {
  const icerik = await Anlik.numaralar(d, files)
  // "git add -N" ile yalnızca adı eklenmiş dosyayı git kenara koyamaz.
  for (const parca of parcalar(await farklilar(d, "--diff-filter=A"))) await degistir(d, ["--literal-pathspecs", "add", "--", ...parca])
  const once = await sonKenar(d)
  await degistir(d, ["stash", "push", "--quiet", "--include-untracked", "-m", "Kurum Ajan dal değiştirirken kenara koydu"])
  const no = await sonKenar(d)
  if (no === once) return false
  anlik.kaynaklar.push(no, `${no}^3`)
  const kayit = [await Anlik.agac(d, no), await Anlik.agac(d, `${no}^3`)]
  const kayip = anlik.degisenler().filter((file) => icerik.has(file) && !kayit.some((agaci) => icerik.get(file)!.includes(agaci.get(file) ?? "")))
  if (kayip.length) throw new FileError(`Git şu dosyaların bu bilgisayardaki halini saklayamıyor, silinirdi: ${saydir(kayip)}. Önce başka yere taşıyın ya da "Yanımda götür"ü seçin.`)
  return true
}

/** Kenardaki kaydın, bulunulan yere uygulanınca dokunacağı dosyalar. Klasör adı bu arada değiştiyse git değişikliği yeni yerine yazar. */
async function kenarinYollari(d: Depo, no: string) {
  const temel = [...(await farklilar(d, `${no}^1`, no)), ...(await farklilar(d, `${no}^1`, `${no}^2`))]
  const sonuc = (await surum(d)) >= 240 ? await birlesmis(d, no, `${no}^1`).catch(() => undefined) : undefined
  if (sonuc) return { yollar: [...temel, ...(await farklilar(d, "HEAD", sonuc))], sonuc: [sonuc] }
  const tasinan = listesi((await calistir(d.kok, ["diff", "--name-only", "-M", "--diff-filter=R", "-z", `${no}^1`, "HEAD"])).out)
  return { yollar: [...temel, ...tasinan], sonuc: [] }
}

/** Kenardakini geri koyar. Dönen liste, çakışma işareti yazılan dosyalardır; o zaman kopyası kenarda kalır. */
async function kenardanAl(d: Depo, no: string, yer: string): Promise<string[]> {
  if ((await catisanlar(d)).length) throw new FileError("Önce çakışan dosyaları çözüp commit edin.")
  const yeniler = await Anlik.agac(d, `${no}^3`)
  const { yollar, sonuc } = await kenarinYollari(d, no)
  // Bir dosyanın yerine aynı adlı klasör konmuşsa git bunu kayda yazmaz; geri getirirken klasörü açamayıp durur.
  const kirliler = new Set(await farklilar(d, "HEAD"))
  const ustDosyalar = [...new Set([...yeniler.keys()].flatMap(ustleri))].filter((file) => !kirliler.has(file) && bilgi(path.join(d.kok, file))?.isFile())
  const al = (silinecek: readonly string[], ...ek: string[]) =>
    geriAlinabilir(d, [...yollar, ...yeniler.keys(), ...ustDosyalar], [no, `${no}^2`, `${no}^3`, ...sonuc], async () => {
      for (const file of [...silinecek, ...ustDosyalar]) {
        fs.chmodSync(path.join(d.kok, file), 0o666)
        fs.rmSync(path.join(d.kok, file))
      }
      try {
        await degistir(d, ["stash", "pop", "--quiet", ...ek, yer])
        return []
      } catch (error) {
        const catisma = await catisanlar(d)
        if (!catisma.length) throw error
        // Eski Git, çakışma olunca yeni dosyaları geri koymaz.
        await yerineKoy(d, `${no}^3`, eksikler(d, yeniler.keys()))
        return catisma
      }
    })
  // Hazırlanmış (staged) olanlar da eski haline döner; olmuyorsa yalnızca dosyalar geri gelir.
  const dene = (silinecek: readonly string[]) => al(silinecek, "--index").catch((error: Error) => (/conflicts in index|without --index/i.test(error.message) ? al(silinecek) : Promise.reject(error)))
  try {
    return await dene([])
  } catch (error) {
    if (!(error instanceof Anlik.Geri) || error.kalan) throw error
    const kirli = ustuneYazilacak(error.message)
    if (kirli.length) throw new FileError(`Şu dosyalarda commit edilmemiş değişikliğiniz var: ${saydir(kirli)}. Önce onları commit edin.`)
    // Git, klasörde duran yeni dosyanın içeriği aynı olsa da durur.
    const duran = satirlar(error.message).flatMap((line) => /^(?:error: )?(.+) already exists, no checkout$/.exec(line)?.[1] ?? [])
    if (!duran.length) throw error
    const simdi = await Anlik.numaralar(d, duran)
    const farkli = duran.filter((file) => !simdi.get(file)?.includes(yeniler.get(file) ?? ""))
    if (farkli.length) throw new FileError(`Şu dosyalar klasörünüzde zaten var ve kenardakinden farklı: ${saydir(farkli)}. Adlarını değiştirip yeniden deneyin.`)
    return dene(duran)
  }
}

/**
 * Çalışma klasörünü değiştiren geçişler. Commit edilmemiş değişiklik varsa kullanıcı seçer: yanında götürür ya da bu dalda
 * kenara koyar. Yanında götürülemeyen dosyalar geri bildirilir; hiçbir durumda üstüne yazılmaz.
 * `hedef`, dosyaların geleceği commit'tir; bulunulan yerden dal açılırken verilmez.
 */
async function gecis(d: Depo, body: Record<string, unknown>, yeniDal: string, args: readonly string[], hedef?: string) {
  const once = await simdiki(d)
  // Bir dalda olmadan atılan commit'lere, başka yere geçince hiçbir listeden ulaşılamaz.
  if (hedef && !once) {
    const no = await oku(d.kok, "rev-parse", "HEAD")
    const adet = Number(await oku(d.kok, "rev-list", "--count", "HEAD", "--not", "--branches", "--remotes", "--tags"))
    if (adet > 0 && body.sahipsiz !== no) return { sahipsiz: { sayi: adet, no } }
  }
  const dosyalar = await degisenler(d)
  if (dosyalar.length && body.degisiklik !== "gotur" && body.degisiklik !== "birak") return { sor: { sayi: dosyalar.length, dosyalar: dosyalar.slice(0, 8) } }
  const birak = dosyalar.length > 0 && body.degisiklik === "birak"
  if (birak) await baglantisiz(d)
  const birakilan = birak ? await birakilacaklar(d) : []
  const dokunur = [...(hedef ? await farklilar(d, await taban(d), hedef) : []), ...birakilan]
  try {
    const kenara = await geriAlinabilir(d, dokunur, hedef ? [hedef] : [], async (anlik) => {
      const konan = birak && (await kenaraKoy(d, anlik, birakilan))
      try {
        // Git, yok sayılan dosyaların (örneğin yerel ayar dosyası) üstüne sormadan yazar; seçenek bunu durdurur.
        await degistir(d, ["switch", "--quiet", "--no-overwrite-ignore", ...args])
      } catch (error) {
        // Geçiş tamamlandı, yalnızca post-checkout kancası hata verdi.
        if (once === yeniDal || (await simdiki(d)) !== yeniDal) throw error
      }
      return konan
    })
    return { dal: yeniDal, kenara }
  } catch (error) {
    const engel = !birak && error instanceof Anlik.Geri && !error.kalan ? ustuneYazilacak(error.message) : []
    if (engel.length) return { engel }
    throw error
  }
}

/**
 * Yeni dalın adını var olan dalların klasörlerine uydurur: "ozellik/a" varken "Ozellik/b", Windows'ta aynı klasöre yazılır ve
 * git onu bazen bir adla, bazen ötekiyle görür.
 */
function uydur(ad: string, dallar: readonly string[]) {
  let parca = ad.split("/")
  for (let i = 1; i < parca.length; i++) {
    const on = `${parca.slice(0, i).join("/")}/`
    const duran = dallar.find((item) => ayni(item.slice(0, on.length), on))
    if (duran) parca = [...duran.split("/").slice(0, i), ...parca.slice(i)]
  }
  return parca.join("/")
}

async function gec(d: Depo, body: Record<string, unknown>) {
  surmesin(d)
  const ad = String(body.ad ?? "")
  if (!body.uzak) {
    if (!(await varMi(d, `refs/heads/${ad}`))) throw new FileError("Bu dal artık yok.")
    return gecis(d, body, ad, ["--no-guess", ad], `refs/heads/${ad}`)
  }
  const remote = (await uzaklar(d)).filter((item) => ad.startsWith(`${item}/`)).sort((a, b) => b.length - a.length)[0]
  if (!remote || !(await varMi(d, `refs/remotes/${ad}`))) throw new FileError("Bu dal uzak depoda artık yok.")
  const dallar = await yerelDallar(d)
  const yerel = uydur(ad.slice(remote.length + 1), dallar)
  // Aynı adlı yerel dal varsa ona geçilir; içinde uzaktakinden farklı commit'ler olabilir.
  const duran = dallar.find((item) => ayni(item, yerel))
  return duran ? gecis(d, body, duran, ["--no-guess", duran], `refs/heads/${duran}`) : gecis(d, body, yerel, ["--no-guess", "-c", yerel, "--track", `refs/remotes/${ad}`], `refs/remotes/${ad}`)
}

/** Dalı uzaktaki karşılığına bağlar. */
async function bagla(d: Depo, dal: string, remote: string, hedef: string) {
  await degistir(d, ["config", `branch.${dal}.remote`, remote])
  await degistir(d, ["config", `branch.${dal}.merge`, `refs/heads/${hedef}`])
}

async function ac(d: Depo, body: Record<string, unknown>) {
  const istenen = String(body.ad ?? "").trim()
  if (!istenen) throw new FileError("Yeni dalın adını yazın.")
  if (istenen === "HEAD" || !(await calistir(d.kok, ["check-ref-format", `refs/heads/${istenen}`]).then(() => true, () => false)))
    throw new FileError("Dal adı geçersiz. Boşluk, iki nokta üst üste, soru işareti, yıldız ve arka arkaya iki nokta kullanılamaz.")
  const dallar = await yerelDallar(d)
  const ad = uydur(istenen, dallar)
  const mevcut = dallar.find((item) => ayni(item, ad))
  if (mevcut) throw new FileError(`Bu adda bir dal zaten var: ${mevcut}`)
  const nereden = String(body.nereden ?? "")
  // Silinen dalı geri getirme: bulunulan dal değişmez.
  if (NO.test(nereden) && body.gec === false) {
    await degistir(d, ["branch", "--no-track", ad, nereden])
    const remote = await uzakAdi(d, ad).catch(() => "")
    if (remote && (await varMi(d, `refs/remotes/${remote}/${ad}`))) await bagla(d, ad, remote, ad)
    return { acildi: ad }
  }
  surmesin(d)
  const kaynak = nereden && (await varMi(d, `refs/heads/${nereden}`)) ? `refs/heads/${nereden}` : nereden && (await varMi(d, `refs/remotes/${nereden}`)) ? `refs/remotes/${nereden}` : undefined
  if (nereden && !kaynak) throw new FileError("Başlangıç dalı bulunamadı.")
  // İzleme kurulmaz: yoksa ana daldan açılan dal, uzaktaki ana dala bağlı görünür.
  // Bulunulan yerden açılan dalda dosyalar değişmez; sorulacak bir şey yoktur.
  return gecis(d, kaynak ? body : { degisiklik: "gotur" }, ad, ["--no-track", "-c", ad, ...(kaynak ? [kaynak] : [])], kaynak)
}

/** İlk çağrı ne kaybolacağını söyler; ikincisi kullanıcının gördüğü commit'te (`no`) duran dalı siler. */
async function sil(d: Depo, body: Record<string, unknown>) {
  const ad = String(body.ad ?? "")
  if (!(await varMi(d, `refs/heads/${ad}`))) throw new FileError("Bu dal artık yok.")
  if (ayni(ad, await simdiki(d))) throw new FileError("Bulunduğunuz dal silinemez. Önce başka bir dala geçin.")
  if (anaMi(ad, await varsayilanlar(d))) throw new FileError("Ana dallar buradan silinmez.")
  const no = await oku(d.kok, "rev-parse", `refs/heads/${ad}`)
  if (body.no !== no) {
    const birlesmemis = Number(await oku(d.kok, "rev-list", "--count", `refs/heads/${ad}`, "--not", `--exclude=${ad}`, "--branches", "--remotes", "--tags"))
    return { onizleme: { no, birlesmemis, kenarda: (await kenar(d)).some((item) => item.dal === ad) } }
  }
  await degistir(d, ["branch", "--quiet", "-D", ad])
  return { silindi: ad, no }
}

/** Birleştirmenin vereceği sonuç, dosyalara dokunmadan hesaplanır; Git 2.38'den eskisi bunu yapamaz. */
async function birlesmis(d: Depo, ref: string, ortak?: string) {
  if ((await surum(d)) < 238) return
  const out = await calistir(d.kok, ["merge-tree", "--write-tree", "--no-messages", ...(ortak ? [`--merge-base=${ortak}`] : []), "HEAD", ref]).then(
    (sonuc) => sonuc.out,
    // Çakışma varken de ağaç yazılır, yalnızca çıkış kodu 1'dir.
    (error) => (error instanceof GitHatasi && /^[0-9a-f]{40,64}\b/.test(error.out) ? error.out : Promise.reject(error)),
  )
  return out.split(/\s/)[0]
}

/**
 * Birleştirmenin yazacağı, klasörde ise git'in izlemediği bir dosya olarak duranlar. Git, yok sayılan dosyanın üstüne sormadan
 * yazar; `--no-overwrite-ignore` yalnızca ileri sarmada işe yarar. İçeriği aynı olan dosya kayıp değildir; birleştirmeden
 * vazgeçilirse geri konur.
 */
async function ezilecekler(d: Depo, ref: string, sonuc: string | undefined) {
  const yazilan = await farklilar(d, "--diff-filter=d", ...(sonuc ? ["HEAD", sonuc] : [`HEAD...${ref}`]))
  // Gelen "a/b" için "a" adlı bir dosya da engeldir.
  const duran = yazilan.flatMap((file) => [...ustleri(file).filter((ust) => bilgi(path.join(d.kok, ust))?.isFile()), ...(duruyor(path.join(d.kok, file)) ? [file] : [])])
  if (!duran.length) return { ezilecek: [], ayniOlan: [] }
  const izlenen = new Set(listesi((await calistir(d.kok, ["ls-files", "-z"])).out).flatMap((file) => [file, ...ustleri(file)]).map((file) => file.toLowerCase()))
  const izlenmeyen = [...new Set(duran)].filter((file) => !izlenen.has(file.toLowerCase()))
  const gelen = await Anlik.agac(d, sonuc ?? ref)
  const simdi = await Anlik.numaralar(d, izlenmeyen)
  const ayniOlan = izlenmeyen.filter((file) => simdi.get(file)?.includes(gelen.get(file) ?? ""))
  return { ezilecek: izlenmeyen.filter((file) => !ayniOlan.includes(file)), ayniOlan }
}
/** Birleştirmeden önce de aynı içerikle duran, izlenmeyen dosyalar; vazgeçince git onları siler. */
const ayniKaydi = (d: Depo) => path.join(d.git, "kurum-ajan-ayni.json")

/**
 * Git, birleştirmeden önce kenara aldığı değişiklikleri sonunda geri koyar. Yeni halle çakışırsa dosyalara çakışma işareti
 * yazar ve kopyayı kenarda bırakır; çıkış kodu yine 0'dır.
 */
async function geriKonamayan(d: Depo, onceki: string) {
  if ((await sonKenar(d)) === onceki) return {}
  return { kenarda: await catisanlar(d) }
}

const commitVar = (d: Depo) => oku(d.kok, "rev-parse", "--verify", "--quiet", "HEAD").then(() => true, () => false)
const COMMIT_YOK = "Bu dalda henüz commit yok. Dal penceresinden uzaktaki dala geçin."

/** Birleştirmeyi yapar; çakışma hata değil, sürdürülecek bir durumdur. */
async function birlestirme(d: Depo, ref: string, mesaj: string) {
  if (!(await commitVar(d))) throw new FileError(COMMIT_YOK)
  if ((await catisanlar(d)).length) throw new FileError("Önce çakışan dosyaları çözüp commit edin.")
  const eskiGit = (await surum(d)) < 227
  if (eskiGit && (await degisenler(d)).length) throw new FileError("Commit edilmemiş değişiklikleriniz var. Önce commit edin.")
  const gelen = Number(await oku(d.kok, "rev-list", "--count", `HEAD..${ref}`))
  if (!gelen) return { gelen }
  // Ayrılmış dallarda birleştirme commit'i atılır; ad ve e-posta yoksa git bunu iş başladıktan sonra söyler.
  if (Number(await oku(d.kok, "rev-list", "--count", `${ref}..HEAD`))) await oku(d.kok, "var", "GIT_COMMITTER_IDENT")
  const sonuc = await birlesmis(d, ref)
  const { ezilecek, ayniOlan } = await ezilecekler(d, ref, sonuc)
  if (ezilecek.length) throw new FileError(ustuneYazilacakti(ezilecek))
  // Git, değişiklikleri saklarken izlenmesi bırakılmış dosyanın yerel halinin üstüne son commit'tekini yazar.
  const birakilmis = (await farklilar(d, "--cached", "--diff-filter=D", "HEAD")).filter((file) => duruyor(path.join(d.kok, file)))
  // Yalnızca harf büyüklüğü değiştirilmiş ad: git birleştirirken eskisini geri getirir, dizinde iki ad kalır.
  const dizinde = new Set(birakilmis.length ? [...(await Anlik.dizin(d)).icerik.keys()].map((file) => file.toLowerCase()) : [])
  const harfi = birakilmis.filter((file) => dizinde.has(file.toLowerCase()))
  if (harfi.length) throw new FileError(`Şu dosyaların adında yalnızca büyük/küçük harfi değiştirdiniz ama henüz commit etmediniz: ${saydir(harfi)}. Önce commit edin.`)
  if (birakilmis.length) throw new FileError(`Şu dosyaların izlenmesini bıraktınız ama henüz commit etmediniz: ${saydir(birakilmis)}. Önce commit edin.`)
  const dokunur = [...(await farklilar(d, "HEAD", sonuc ?? ref)), ...(await farklilar(d, "HEAD"))]
  const kenarOnce = await sonKenar(d)
  const catisma = await geriAlinabilir(d, dokunur, [ref, ...(sonuc ? [sonuc] : [])], async () => {
    try {
      await degistir(d, ["merge", ...(sonuc ? [] : ["--no-overwrite-ignore"]), ...(eskiGit ? [] : ["--autostash"]), "-m", mesaj, ref])
      return []
    } catch (error) {
      const files = suren(d) === "merge" ? await catisanlar(d) : []
      if (!files.length) throw error
      return files
    }
  })
  if (!catisma.length) return { gelen, ...(await geriKonamayan(d, kenarOnce)) }
  if (ayniOlan.length) fs.writeFileSync(ayniKaydi(d), JSON.stringify({ gelen: await oku(d.kok, "rev-parse", ref), dosyalar: ayniOlan }))
  return { catisma, gelen }
}

async function birlestir(d: Depo, body: Record<string, unknown>) {
  surmesin(d)
  const dal = await dalda(d)
  const ad = String(body.ad ?? "")
  const ref = `refs/${body.uzak ? "remotes" : "heads"}/${ad}`
  if (!(await varMi(d, ref))) throw new FileError("Bu dal artık yok.")
  if (!body.uzak && ayni(ad, dal)) throw new FileError("Bir dal kendisiyle birleştirilemez.")
  return birlestirme(d, ref, `Merge ${body.uzak ? "remote-tracking " : ""}branch '${ad}' into ${dal}`)
}

/** Yalnızca bu bilgisayardaki ya da iç ağdaki depoya bağlanılır. Büyük dosyalar (LFS) ayrı bir sunucuda olabilir; o da denetlenir. */
async function uzakDenetle(d: Depo, remote: string, push = false) {
  const adresler = satirlar(await oku(d.kok, "remote", "get-url", ...(push ? ["--push"] : []), "--all", remote))
  if (!adresler.length) throw new FileError("Uzak deponun adresi tanımlı değil.")
  for (const adres of adresler) await UiDepo.sunucuDenetle(adres, d.kok)
  const LFS = "^(lfs\\.(push)?url|remote\\..*\\.lfs(push)?url)$"
  const lfs = await Promise.all([[], ["--file", path.join(d.kok, ".lfsconfig")]].map((yer) => oku(d.kok, "config", ...yer, "--get-regexp", LFS).catch(() => "")))
  for (const adres of lfs.flatMap(satirlar).map((line) => line.slice(line.indexOf(" ") + 1))) if (UiDepo.sunucu(adres)) await UiDepo.sunucuDenetle(adres, d.kok)
  return adresler
}

/** Dalın bağlı olduğu uzak depo; bağlı değilse `origin`, o da yoksa tek uzak depo. */
async function uzakAdi(d: Depo, dal: string) {
  const bagli = await oku(d.kok, "config", "--get", `branch.${dal}.remote`).catch(() => "")
  const hepsi = await uzaklar(d)
  const ad = hepsi.includes(bagli) ? bagli : hepsi.includes("origin") ? "origin" : hepsi.length === 1 ? hepsi[0] : undefined
  if (!ad) throw new FileError(hepsi.length ? "Birden çok uzak depo var; hangisinin kullanılacağı belli değil." : "Bu depo bir uzak depoya bağlı değil.")
  return ad
}

async function getir(d: Depo) {
  const remote = await uzakAdi(d, await simdiki(d))
  await uzakDenetle(d, remote)
  await uzakla(d, ["fetch", "--quiet", "--prune", "--no-recurse-submodules", remote])
  // Klonlanmadan kurulan depoda varsayılan dal bilinmez; panel ana dalı buradan tanır.
  if (!(await varsayilanlar(d)).some((item) => item.startsWith(`${remote}/`))) await uzakla(d, ["remote", "set-head", remote, "--auto"]).catch(() => {})
  return {}
}

async function cek(d: Depo) {
  surmesin(d)
  const dal = await dalda(d)
  if (!(await commitVar(d))) throw new FileError(COMMIT_YOK)
  const remote = await uzakAdi(d, dal)
  await getir(d)
  const ust = () => oku(d.kok, "rev-parse", "--symbolic-full-name", "@{upstream}").catch(() => "")
  let ref = await ust()
  if (!ref.startsWith("refs/remotes/")) {
    // Aynı adlı dal uzakta varsa ona bağlanır; başkası sizden önce göndermiş olabilir.
    if (!(await varMi(d, `refs/remotes/${remote}/${dal}`))) {
      const bagli = await oku(d.kok, "config", "--get", `branch.${dal}.merge`).catch(() => "")
      throw new FileError(bagli ? "Bu dal uzak depodan silinmiş; birleştirilmiş olabilir." : "Bu dal uzak depoda yok. Önce Gönder'e basın.")
    }
    await bagla(d, dal, remote, dal)
    ref = await ust()
  }
  // İndirme uzun sürmüş olabilir; dosyalar yalnızca çalışan bir iş yokken değiştirilir.
  await bosMu(d)
  return birlestirme(d, ref, `Merge remote-tracking branch '${ref.slice("refs/remotes/".length)}' into ${dal}`)
}

const ANA_DAL = "uygulamadan gönderilmez. Yeni bir dal açıp onu gönderin, sonra pull request açın."
/**
 * Dalın uzak depodaki commit'i; orada yoksa undefined. Varsayılan dal yereldeki kayda bakılarak anlaşılmaz: hiç yazılmamış ya
 * da eskimiş olabilir. Bu yüzden her göndermeden önce, çekme adresinden ayrı olabilen gönderme adresine sorulur; öğrenilemiyorsa
 * gönderilmez.
 */
async function uzaktaki(d: Depo, adres: string, hedef: string) {
  const lines = satirlar((await uzakla(d, ["ls-remote", "--symref", adres, "HEAD", `refs/heads/${hedef}`])).out).map((line) => line.split("\t"))
  const varsayilan = lines.find(([deger, ad]) => ad === "HEAD" && deger?.startsWith("ref: refs/heads/"))?.[0]?.slice("ref: refs/heads/".length)
  const bas = lines.find(([deger, ad]) => ad === "HEAD" && !deger?.startsWith("ref:"))?.[0]
  const no = lines.find(([, ad]) => ad === `refs/heads/${hedef}`)?.[0]
  if (varsayilan && ayni(varsayilan, hedef)) throw new FileError(`${hedef} uzak deponun ana dalı; ${ANA_DAL}`)
  if (!varsayilan && bas && bas === no) throw new FileError(`Uzak deponun ana dalı öğrenilemedi, ${hedef} o olabilir; ${ANA_DAL}`)
  return no
}

/** İlk çağrı gönderilecekleri gösterir; ikincisi kullanıcının gördüğü commit'i (`no`) gönderir. */
async function gonder(d: Depo, body: Record<string, unknown>) {
  surmesin(d)
  const dal = await dalda(d)
  if (anaMi(dal, await varsayilanlar(d))) throw new FileError(`${dal} ana dal; ${ANA_DAL}`)
  const remote = await uzakAdi(d, dal)
  const adresler = await uzakDenetle(d, remote, true)
  // Yerel ad uzaktakinden yalnızca harf büyüklüğüyle ayrılıyorsa uzaktaki adına gönderilir; yoksa orada ikinci bir dal açılırdı.
  const bagli = (await oku(d.kok, "config", "--get", `branch.${dal}.merge`).catch(() => "")).replace(/^refs\/heads\//, "")
  const hedef = ayni(bagli, dal) ? bagli : dal
  const no = await oku(d.kok, "rev-parse", "HEAD")
  const duranlar: (string | undefined)[] = []
  for (const adres of adresler) {
    const duran = await uzaktaki(d, adres, hedef)
    if (duran && !(await calistir(d.kok, ["merge-base", "--is-ancestor", duran, no]).then(() => true, () => false))) throw new FileError(UZAKTA_YENI)
    duranlar.push(duran)
  }
  const uzakNo = duranlar[0]
  const aralik = uzakNo ? [`${uzakNo}..${no}`] : [no, "--not", `--remotes=${remote}`]
  const adet = Number(await oku(d.kok, "rev-list", "--count", ...aralik))
  if (body.no === undefined) {
    const commitler = satirlar(await oku(d.kok, "log", "--format=%h%x1f%s", "--max-count=20", ...aralik)).map((line) => line.split("\x1f"))
    return { onizleme: { yer: adresler.map(UiDepo.gorunen).join(" ve "), dal: hedef, yeni: !uzakNo, sayi: adet, commitler, no, degisen: (await degisenler(d)).length } }
  }
  if (body.no !== no) throw new FileError("Dal bu arada değişti. Gönderilecekleri yeniden gözden geçirin.", 409)
  // Dalın adı değil gösterilen commit gönderilir: bu sırada dala yeni commit gelirse gitmez.
  const { err } = await uzakla(d, ["push", "--no-recurse-submodules", "--no-follow-tags", remote, `${no}:refs/heads/${hedef}`])
  if (bagli !== hedef) await bagla(d, dal, remote, hedef)
  const pr = err.match(/https?:\/\/[^\s]+/g)?.find((item) => adresler.some((adres) => URL.parse(item)?.hostname === UiDepo.sunucu(adres)))
  return { gonderildi: hedef, sayi: adet, ...(pr ? { pr } : {}) }
}

async function bitir(d: Depo, body: Record<string, unknown>) {
  const is = suren(d)
  if (!is) throw new FileError("Yarıda duran bir birleştirme yok.")
  if (is === "am") throw new FileError("Yama uygulama buradan bitirilemez. Terminalde sürdürün ya da vazgeçin.")
  const acik = await catisanlar(d)
  ProjectFiles.isaretsiz(d.kok, acik)
  // Bir tarafın sildiği ya da ikili dosyalara git işaret koymaz; çözülüp çözülmediğini yalnızca kullanıcı bilir.
  const belirsiz: string[] = []
  for (const file of acik) {
    const taraf = await Promise.all([2, 3].map((n) => calistir(d.kok, ["cat-file", "-p", `:${n}:${file}`]).then(({ out }) => out, () => undefined)))
    if (taraf.some((text) => text === undefined || text.slice(0, 8000).includes("\0"))) belirsiz.push(file)
  }
  if (belirsiz.length && body.onay !== true) return { sor: { dosyalar: belirsiz.map((file) => ({ dosya: file, var: duruyor(path.join(d.kok, file)) })) } }
  for (const parca of parcalar(acik)) await degistir(d, ["--literal-pathspecs", "add", "--all", "--", ...parca])
  const kenarOnce = await sonKenar(d)
  try {
    // Çözümün sonunda fark kalmadıysa git "boş commit" diye durur; o adım atlanır.
    const bos = is !== "merge" && !(await farklilar(d, "--cached", "HEAD")).length
    await degistir(d, [is, bos ? "--skip" : "--continue"])
  } catch (error) {
    const kalan = await catisanlar(d)
    if (suren(d) && kalan.length) return { catisma: kalan }
    throw error
  }
  return suren(d) ? { catisma: await catisanlar(d) } : { bitti: true, ...(await geriKonamayan(d, kenarOnce)) }
}

/**
 * Vazgeçince kaybolacak elle yazılmış dosyaların kopyasını `veri/cop` altına alır: ne son commit'teki ne de gelen commit'teki
 * haliyle aynı olanlar. Çözülen çakışmalar ve bu sırada hazırlanan (staged) yeni dosyalar da bunların içindedir.
 */
async function yedekle(d: Depo, gelen: string | undefined) {
  const cozulen = listesi((await calistir(d.kok, ["ls-files", "--resolve-undo", "-z"])).out).map((line) => line.slice(line.indexOf("\t") + 1))
  const gelenden = gelen && (await varMiRef(d, gelen)) ? new Set(await farklilar(d, gelen)) : undefined
  const files = [...new Set([...(await farklilar(d, "HEAD")).filter((file) => gelenden?.has(file) ?? true), ...cozulen])].filter((file) => bilgi(path.join(d.kok, file))?.isFile())
  if (!files.length) return undefined
  const klasor = path.join(Settings.root(), "cop", `${new Date().toISOString().replace(/[:.]/g, "-")}-birlestirme`)
  for (const file of files) {
    const target = path.join(klasor, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(path.join(d.kok, file), target)
  }
  return { klasor, sayi: files.length }
}
const varMiRef = (d: Depo, ref: string) => oku(d.kok, "rev-parse", "--verify", "--quiet", ref).then(() => true, () => false)

async function vazgec(d: Depo) {
  const is = suren(d)
  if (!is) throw new FileError("Yarıda duran bir birleştirme yok.")
  const yedek = await yedekle(d, { merge: "MERGE_HEAD", "cherry-pick": "CHERRY_PICK_HEAD", rebase: "REBASE_HEAD", am: undefined, revert: undefined }[is])
  const no = is === "merge" ? await saklanan(d) : ""
  // Rebase ve seri işlemler başladıkları commit'e döner.
  const bas = ["rebase-merge/orig-head", "rebase-apply/orig-head", "sequencer/head"].map((file) => dosyaOku(path.join(d.git, file)).trim()).find((text) => NO.test(text))
  const rebaseSaklanan = dosyaOku(path.join(d.git, "rebase-merge", "autostash")).trim()
  const konacak = no || (NO.test(rebaseSaklanan) ? rebaseSaklanan : "")
  const birlesen = await farklilar(d, "--cached", "HEAD")
  const dokunur = [...(await farklilar(d, "HEAD")), ...birlesen, ...(konacak ? await farklilar(d, `${konacak}^1`, konacak) : []), ...(bas ? await farklilar(d, "HEAD", bas) : [])]
  const ayni_ = is === "merge" ? await ayniOku(d) : undefined
  await geriAlinabilir(d, dokunur, [...(konacak ? [konacak] : []), ...(bas ? [bas] : [])], async () => {
    // Çakışmadan birleşmiş bir dosya sonradan düzenlendiyse git vazgeçemez; kopyası alındığı için birleşmiş haline döndürülür.
    const acik = new Set(await catisanlar(d))
    const duzenlenen = new Set(await farklilar(d))
    for (const parca of parcalar(birlesen.filter((file) => duzenlenen.has(file) && !acik.has(file)))) await degistir(d, ["--literal-pathspecs", "restore", "--worktree", "--", ...parca])
    await degistir(d, [is, "--abort"])
  })
  if (ayni_) await yerineKoy(d, ayni_.gelen, eksikler(d, ayni_.dosyalar)).catch(() => {})
  fs.rmSync(ayniKaydi(d), { force: true })
  return yedek ? { yedek } : {}
}
async function ayniOku(d: Depo) {
  try {
    const kayit = JSON.parse(dosyaOku(ayniKaydi(d))) as { gelen: string; dosyalar: string[] }
    return kayit.gelen === (await oku(d.kok, "rev-parse", "MERGE_HEAD")) ? kayit : undefined
  } catch {
    return undefined
  }
}

async function kenardaki(d: Depo, no: unknown) {
  const item = (await kenar(d)).find((other) => other.no === no)
  if (!item) throw new FileError("Kenardaki bu değişiklik artık yok.")
  return `stash@{${item.sira}}`
}
async function geriyukle(d: Depo, body: Record<string, unknown>) {
  surmesin(d)
  const catisma = await kenardanAl(d, String(body.no), await kenardaki(d, body.no))
  return catisma.length ? { catisma, kaldi: true } : {}
}
const kenarSil = async (d: Depo, body: Record<string, unknown>) => {
  await degistir(d, ["stash", "drop", "--quiet", await kenardaki(d, body.no)])
  return {}
}

/** `yazar`: çalışma klasörünü ya da kenarı değiştirir; ajan ya da test otomasyonu aynı depoda çalışırken yapılmaz. */
const ISLER: Record<string, { readonly yap: (d: Depo, body: Record<string, unknown>) => Promise<object>; readonly yazar: boolean; readonly ad: string }> = {
  gec: { yap: gec, yazar: true, ad: "dala geç" },
  ac: { yap: ac, yazar: true, ad: "dal aç" },
  sil: { yap: sil, yazar: false, ad: "dalı sil" },
  birlestir: { yap: birlestir, yazar: true, ad: "birleştir" },
  bitir: { yap: bitir, yazar: true, ad: "birleştirmeyi bitir" },
  vazgec: { yap: vazgec, yazar: true, ad: "birleştirmeden vazgeç" },
  getir: { yap: getir, yazar: false, ad: "uzak depoyu yenile" },
  cek: { yap: cek, yazar: true, ad: "çek" },
  gonder: { yap: gonder, yazar: false, ad: "gönder" },
  geriyukle: { yap: geriyukle, yazar: true, ad: "kenardakini geri getir" },
  kenarSil: { yap: kenarSil, yazar: true, ad: "kenardakini sil" },
}
/** Kullanıcıya soru soran ya da yalnızca gösteren yanıtlar; bir şey yapılmadığı için denetim kaydına girmez. */
const SORU = ["sor", "engel", "sahipsiz", "onizleme"]

const surenler = new Set<string>()
export async function islem(body: Record<string, unknown>) {
  const is = Object.hasOwn(ISLER, String(body.is)) ? ISLER[String(body.is)]! : undefined
  if (!is) throw new FileError("Bilinmeyen Git işlemi.")
  if ([body.ad, body.nereden].some((ad) => tireli(String(ad ?? "")))) throw new FileError("Dal adı geçersiz. Tire ile başlayan ad kullanılamaz.")
  const d = await depo(String(body.klasor ?? "")).catch(cevir)
  const key = d.ortak.toLowerCase()
  if (surenler.has(key)) throw new FileError("Bu depoda başka bir Git işlemi sürüyor.", 409)
  surenler.add(key)
  const kayit = { komut: [is.ad, body.ad].filter(Boolean).join(": "), klasor: d.root }
  try {
    if (is.yazar) await bosMu(d)
    const sonuc = await is.yap(d, body)
    if (!SORU.some((item) => item in sonuc)) Audit.write("git", { ...kayit, durum: "catisma" in sonuc ? "çakışma" : "bitti", sonuc })
    return sonuc
  } catch (error) {
    Audit.write("git", { ...kayit, durum: "hata", hata: Audit.mask(error instanceof Error ? error.message : String(error)).slice(0, 300) })
    return cevir(error)
  } finally {
    surenler.delete(key)
  }
}
