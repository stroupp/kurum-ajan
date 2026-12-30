export * as Anlik from "./anlik"

import { Settings } from "@opencode/util/kurum/settings"
import fs from "node:fs"
import path from "node:path"
import { calistir, listesi, oku, type Secenek } from "./git"

/**
 * Dosya değiştiren bir işlemden önce klasörün hali. İşlem yarıda kalırsa dosyalar, hazırlanmış değişiklikler ve git'in kendi
 * kayıtları o hale döner. Git'in komutları bunu kendi başına sağlamaz: başka programda açık bir dosya, çalışmayan bir süzgeç ya
 * da eksik bir ayar yüzünden klasörü yarım bırakabilir, sakladığı değişikliği kaybedebilir.
 *
 * Commit'ten geri alınamayacak dosyaların kendisi `.git/kurum-ajan` altına sabit bağlantıyla konur: git bir dosyayı değiştirirken
 * yenisini yazdığı için bağlantıda eski hali, satır sonları ve zamanıyla birlikte kalır.
 */

interface Yer {
  readonly kok: string
  readonly git: string
}
type Degistir = (args: readonly string[], secenek?: Secenek) => Promise<unknown>

/** İşlemin dokunacağı bir dosya okunamıyor; işlem başlatılmaz. */
export class Okunamadi extends Error {}

export interface Kalan {
  /**
   * `acik`: bazı dosyaları bu sırada başkası değiştirdi ya da açık tutuyor, onlar olduğu gibi bırakıldı. `karisti`: başka bir git
   * programı aynı anda çalıştığı için geri dönülmedi. `yarim`: geri dönüşün kendisi hata verdi.
   */
  readonly durum: "acik" | "karisti" | "yarim"
  /** Önceki haline dönmeyen dosyalar. */
  readonly dosyalar: readonly string[]
  /** Önceki hallerinin kopyası; kopya gerekmediyse boştur. */
  readonly klasor: string
  /** Değişiklikler işlemin koyduğu yerde, kenarda da duruyor. */
  readonly kenarda: boolean
}

const bilgi = (file: string) => fs.lstatSync(file, { bigint: true, throwIfNoEntry: false })
const ref = (d: Yer, ad: string) => oku(d.kok, "rev-parse", "--verify", "--quiet", ad).catch(() => "")
const bas = async (d: Yer) => `${await oku(d.kok, "symbolic-ref", "--quiet", "HEAD").catch(() => "")} ${await ref(d, "HEAD")}`
const bekle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** Yol → içerik numarası. */
export const agac = async (d: Yer, tree: string) =>
  new Map(listesi(await calistir(d.kok, ["ls-tree", "-r", "-z", tree]).then(({ out }) => out, () => "")).map((line) => [line.slice(line.indexOf("\t") + 1), line.split(/[ \t]/)[2]!]))
/**
 * Klasördeki dosyaların, git'in onlara verebileceği içerik numaraları: satır sonu ve süzgeç kurallarıyla ve olduğu gibi. Git,
 * CRLF ile commit edilmiş bir dosyayı `core.autocrlf` açıkken de çevirmez; `hash-object` bunu bilmediği için ikisine bakılır.
 */
export async function numaralar(d: Yer, files: readonly string[]) {
  const duran = files.filter((file) => bilgi(path.join(d.kok, file))?.isFile())
  if (!duran.length) return new Map<string, readonly string[]>()
  const hesapla = async (...ek: string[]) => (await calistir(d.kok, ["hash-object", ...ek, "--stdin-paths"], { sure: 0, girdi: `${duran.join("\n")}\n` })).out.split("\n").map((line) => line.trim())
  const [kuralli, ham] = await Promise.all([hesapla(), hesapla("--no-filters")])
  return new Map(duran.map((file, i) => [file, [kuralli[i]!, ham[i]!] as readonly string[]]))
}
/** Dizindeki dosyalar; çakışanlar dışında. `isaretli`: "değişmedi say" ya da "klasöre yazma" denmiş olanlar. */
export async function dizin(d: Yer) {
  const icerik = new Map<string, string>()
  const modlar = new Map<string, string>()
  const isaretli = new Set<string>()
  const altDepo = new Set<string>()
  for (const line of listesi((await calistir(d.kok, ["ls-files", "-s", "-v", "-z"])).out)) {
    const file = line.slice(line.indexOf("\t") + 1)
    const [isaret = "", mod, no, asama] = line.slice(0, line.indexOf("\t")).split(" ")
    if (asama === "0") {
      icerik.set(file, no!)
      modlar.set(file, mod!)
    }
    if (/^[a-zS]$/.test(isaret)) isaretli.add(file)
    if (mod === "160000") altDepo.add(file)
  }
  return { icerik, modlar, isaretli, altDepo }
}

// OneDrive, eşitlediği klasörde sabit bağlantılı dosyayı desteklemez.
const BULUT = [process.env.OneDrive, process.env.OneDriveCommercial, process.env.OneDriveConsumer].filter((item) => item !== undefined)
function sakla(from: string, to: string, mod: bigint) {
  if (mod & 0o200n && !BULUT.some((folder) => !path.relative(folder, from).startsWith(".."))) {
    try {
      return fs.linkSync(from, to)
    } catch {
      // Dosya sistemi bağlantı desteklemiyor ya da .git başka bir diskte; kopyalanır.
    }
  }
  kopyasi(from, to)
}
function kopyasi(from: string, to: string) {
  fs.copyFileSync(from, to)
  const { atime, mtime } = fs.statSync(from)
  fs.utimesSync(to, atime, mtime)
}
/** Yerindekinin üstüne tek adımda koyar; olmazsa ikisi de olduğu gibi kalır. */
function yerineTasi(from: string, to: string) {
  try {
    return fs.renameSync(from, to)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error
  }
  const yanina = `${to}.kurum-ajan`
  try {
    kopyasi(from, yanina)
    fs.renameSync(yanina, to)
  } finally {
    fs.rmSync(yanina, { force: true })
  }
}
/** Sabit bağlantı kurulamayan yerde (ağ sürücüsü, USB bellek) dosyanın numarası da güvenilir değildir. */
function numaraGuvenilir(klasor: string) {
  const [bir, iki] = [path.join(klasor, "deneme"), path.join(klasor, "deneme2")]
  fs.writeFileSync(bir, "")
  try {
    fs.linkSync(bir, iki)
    return bilgi(bir)!.ino !== 0n && bilgi(bir)!.ino === bilgi(iki)!.ino
  } catch {
    return false
  }
}

/** Yalnızca harf büyüklüğü farklı yollar Windows'ta aynı dosyadır; diskteki adı taşıyan kalır, ötekiler onun `esAdlar`ı olur. */
function tekil(d: Yer, files: readonly string[]) {
  const gruplar = new Map<string, string[]>()
  for (const file of files) {
    const grup = gruplar.get(file.toLowerCase())
    if (grup) grup.push(file)
    else gruplar.set(file.toLowerCase(), [file])
  }
  const esAdlar = new Map<string, readonly string[]>()
  const yollar = [...gruplar.values()].flatMap((grup) => {
    const nolar = new Set(grup.map((file) => bilgi(path.join(d.kok, file))?.ino))
    if (grup.length === 1 || nolar.size > 1 || nolar.has(undefined)) return grup
    const diskte = path.basename(fs.realpathSync.native(path.join(d.kok, grup[0]!)))
    const kalan = grup.find((file) => path.posix.basename(file) === diskte) ?? grup[0]!
    esAdlar.set(kalan, grup)
    return [kalan]
  })
  return { yollar, esAdlar }
}

let sayac = 0

/**
 * `dokunur`: işlemin değiştirebileceği bütün yollar; geri dönüş yalnızca bunlara bakar. `kaynaklar`: işlemin dosya yazarken
 * alabileceği commit'ler. İçeriği bunlardan gelmeyen bir değişikliği başka bir program yapmıştır; onun üstüne yazılmaz.
 */
export async function al(d: Yer, degistir: Degistir, dokunur: Iterable<string>, ilkKaynaklar: readonly string[]) {
  const { yollar, esAdlar } = tekil(d, [...new Set(dokunur)].filter((file) => file && !file.endsWith("/")))
  const ust = path.join(d.git, "kurum-ajan")
  const klasor = path.join(ust, `${Date.now()}-${process.pid}-${++sayac}`)
  const asil = path.join(d.git, "index")
  const gecici = path.join(klasor, "index")
  const yeri = (file: string) => path.join(d.kok, file)
  const kaynaklar = [...ilkKaynaklar]
  const onceki = new Map<string, { readonly tur: "yok" | "klasor" | "dosya"; readonly ino?: bigint; readonly zaman?: bigint; readonly boy?: bigint; readonly salt?: boolean }>()
  const kopyalar = new Map<string, string>()
  /** Geri dönüşte yerine konan ya da zaten yerinde olduğu görülen dosyalar. */
  const donen = new Set<string>()
  /** Kopyaları siler. O anda taranan bir dosya silinemezse işlemin sonucu değişmez; kalan, sonraki işlemlerde silinir. */
  const temizle = () => {
    try {
      fs.rmSync(klasor, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
      // Yarıda kapanan bir çalışmadan kalanlar bir hafta durur.
      for (const ad of fs.existsSync(ust) ? fs.readdirSync(ust) : []) if (Number(/^\d{13}/.exec(ad)?.[0]) < Date.now() - 7 * 86_400_000) fs.rmSync(path.join(ust, ad), { recursive: true, force: true })
      if (fs.existsSync(ust) && fs.readdirSync(ust).length === 0) fs.rmdirSync(ust)
    } catch {}
  }

  const baytlar = bilgi(asil) ? fs.readFileSync(asil) : undefined
  const zaman = baytlar ? fs.statSync(asil).mtime : new Date()
  const { icerik: dizinde, modlar, isaretli, altDepo } = await dizin(d)
  // Yalnızca boyut ve zamana bakar, içerik okumaz; fazladan dosya verebilir ama eksik vermez.
  const kirli = new Set(listesi((await calistir(d.kok, ["diff-files", "--name-only", "-z"])).out))
  const altDepolar = new Map<string, string>()
  let numarali = true
  try {
    fs.mkdirSync(klasor, { recursive: true })
    if (baytlar) fs.writeFileSync(gecici, baytlar)
    numarali = numaraGuvenilir(klasor)
    for (const [i, file] of yollar.entries()) {
      if (i % 500 === 499) await bekle(0)
      const simdi = bilgi(yeri(file))
      if (altDepo.has(file) && simdi?.isDirectory()) altDepolar.set(file, await oku(yeri(file), "rev-parse", "HEAD").catch(() => ""))
      if (!simdi || simdi.isDirectory()) {
        onceki.set(file, { tur: simdi ? "klasor" : "yok" })
        continue
      }
      onceki.set(file, { tur: "dosya", ino: simdi.ino, zaman: simdi.mtimeNs, boy: simdi.size, salt: !(simdi.mode & 0o200n) })
      if (dizinde.has(file) && !kirli.has(file) && !isaretli.has(file)) continue
      const kopya = path.join(klasor, String(i))
      try {
        sakla(yeri(file), kopya, simdi.mode)
      } catch {
        throw new Okunamadi(file)
      }
      kopyalar.set(file, kopya)
    }
    // Program yarıda kapanırsa numaralı kopyaların hangi dosya olduğu bilinsin.
    fs.writeFileSync(path.join(klasor, "liste.json"), JSON.stringify(Object.fromEntries([...kopyalar].map(([file, kopya]) => [path.basename(kopya), file])), null, 1))
  } catch (error) {
    temizle()
    throw error
  }
  const birlesmede = bilgi(path.join(d.git, "MERGE_HEAD")) !== undefined
  const [saklanan, kenar, basOnce] = [await ref(d, "MERGE_AUTOSTASH"), await ref(d, "refs/stash"), await bas(d)]

  /** İşlemden sonra yerinde olmayan ya da yerine başka bir dosya konmuş yollar. */
  const degisenler = () =>
    yollar.filter((file) => {
      const eski = onceki.get(file)!
      try {
        const simdi = bilgi(yeri(file))
        if (eski.tur !== "dosya") return simdi !== undefined && !simdi.isDirectory()
        return simdi?.ino !== eski.ino || (!numarali && (simdi?.mtimeNs !== eski.zaman || simdi?.size !== eski.boy))
      } catch {
        // Silinmeyi bekleyen ya da erişilemeyen dosya.
        return true
      }
    })
  /** Bir dosyanın yerinde şu an dosya var mı; bağlantı da sayılır. */
  const duruyor = (file: string) => {
    try {
      return bilgi(yeri(file))?.isDirectory() === false
    } catch {
      return false
    }
  }
  const yeniKenar = async () => {
    const no = await ref(d, "refs/stash")
    return no === kenar ? "" : no
  }
  const copKlasoru = () => path.join(Settings.root(), "cop", `${new Date().toISOString().replace(/[:.]/g, "-")}-yarim-kalan`)
  /** Saklanan dosyaları adlarıyla kullanıcının bulabileceği bir yere çıkarır; çıkarılacak bir şey yoksa boş verir. */
  function disari(files: Iterable<string>, cop = copKlasoru()) {
    for (const file of files) {
      const kopya = kopyalar.get(file)
      if (!kopya || !fs.existsSync(kopya)) continue
      fs.mkdirSync(path.dirname(path.join(cop, file)), { recursive: true })
      fs.copyFileSync(kopya, path.join(cop, file))
    }
    return fs.existsSync(cop) ? cop : ""
  }

  const dizinDegismedi = () => {
    try {
      return baytlar ? bilgi(asil) !== undefined && fs.readFileSync(asil).equals(baytlar) : bilgi(asil) === undefined
    } catch {
      // O anda okunamıyorsa değişmiş sayılır; dosyalar yine geri konur.
      return false
    }
  }

  async function geriDon(neden: unknown): Promise<Kalan | undefined> {
    const bozulan = degisenler()
    const karisti = async (): Promise<Kalan> => ({ durum: "karisti", dosyalar: bozulan, klasor: disari(bozulan), kenarda: Boolean(await yeniKenar()) })
    const dizinAyni = dizinDegismedi()
    const altBozulan: [string, string][] = []
    for (const [file, no] of altDepolar) if (no && (await oku(yeri(file), "rev-parse", "HEAD").catch(() => "")) !== no) altBozulan.push([file, no])
    // Kilidi tutan başka bir git, dosyaları tam bu sırada değiştiriyor olabilir.
    const kilitli = /\.lock': File exists/.test(neden instanceof Error ? neden.message : "")
    if ((kilitli && (bozulan.length > 0 || (await yeniKenar()) !== "")) || (await bas(d)) !== basOnce) return karisti()

    const kalan: string[] = []
    let dizinKondu = true
    if (bozulan.length || !dizinAyni) {
      const kilit = `${asil}.lock`
      let tutamac: number | undefined
      for (let i = 0; i < 50 && tutamac === undefined; i++) {
        try {
          tutamac = fs.openSync(kilit, "wx")
        } catch (error) {
          if (i === 49 && (error as NodeJS.ErrnoException).code !== "EEXIST") throw error
          await bekle(100)
        }
      }
      if (tutamac === undefined) return karisti()
      let acik = true
      let yazilan: readonly string[] = []
      try {
        if ((await bas(d)) !== basOnce) return karisti()
        yazilan = await dosyalariKoy(bozulan, kalan)
        if (baytlar) {
          // Git, dizinden sonra değişmiş olabilecek dosyaları onun zamanına bakarak anlar; zamanı da eskisi olmalı.
          fs.writeFileSync(tutamac, baytlar)
          fs.futimesSync(tutamac, zaman, zaman)
          fs.closeSync(tutamac)
          acik = false
          // Dizini o anda okuyan bir program (düzenleyici, virüs tarayıcı) yer değiştirmeyi kısa süre engelleyebilir.
          dizinKondu = false
          for (let i = 0; i < 30 && !dizinKondu; i++) {
            try {
              fs.renameSync(kilit, asil)
              dizinKondu = true
            } catch {
              await bekle(100)
            }
          }
        } else fs.rmSync(asil, { force: true })
      } finally {
        if (acik) fs.closeSync(tutamac)
        fs.rmSync(kilit, { force: true })
      }
      // Git'in yeniden yazdığı dosyanın satır sonu, dolayısıyla boyutu değişmiş olabilir; kaydı sıfırlanmazsa boş yere "değişti" görünür.
      if (yazilan.length) await degistir(["update-index", "-z", "--index-info"], { girdi: yazilan.map((file) => `${modlar.get(file)} ${dizinde.get(file)}\t${file}\0`).join("") }).catch(() => {})
      await calistir(d.kok, ["update-index", "-q", "--refresh"]).catch(() => {})
    }
    for (const [file, no] of altBozulan) await calistir(yeri(file), ["checkout", "--quiet", no]).catch(() => kalan.push(file))

    // Git'in sakladığı değişiklikler, dosyalar yerine dönmeden bırakılmaz; dönmeyen varsa kenarda görünür.
    const simdiSaklanan = await ref(d, "MERGE_AUTOSTASH")
    if (saklanan && simdiSaklanan !== saklanan) await degistir(["update-ref", "MERGE_AUTOSTASH", saklanan])
    if (!saklanan && simdiSaklanan) {
      if (kalan.length || !dizinKondu) await degistir(["stash", "store", "-m", "autostash", simdiSaklanan])
      await degistir(["update-ref", "-d", "MERGE_AUTOSTASH"])
    }
    if (!birlesmede && bilgi(path.join(d.git, "MERGE_HEAD"))) await degistir(["merge", "--quit"])

    if (!kalan.length && dizinKondu) {
      // Yarıda kalan kenara koymanın kaydı artık gereksiz: her şey yerinde.
      if ((await yeniKenar()) && (await ref(d, "stash@{1}")) === kenar) await degistir(["stash", "drop", "--quiet"])
      return
    }
    const cop = copKlasoru()
    const temiz = kalan.filter((file) => !kopyalar.has(file) && dizinde.has(file) && !altDepo.has(file))
    if (temiz.length) fs.mkdirSync(cop, { recursive: true })
    await eskisiniYaz(temiz, cop)
    return { durum: dizinKondu ? "acik" : "yarim", dosyalar: kalan, klasor: disari(kalan, cop), kenarda: Boolean(await yeniKenar()) }
  }

  /** Geri dönüşün kendisi hata verdi: elde kalan bütün kopyalar dışarı çıkarılır, olmazsa oldukları yerde bırakılır. */
  async function kurtar(): Promise<Kalan> {
    const sonuc = { durum: "yarim" as const, dosyalar: degisenler().filter((file) => !donen.has(file)), kenarda: Boolean(await yeniKenar()) }
    try {
      return { ...sonuc, klasor: disari(kopyalar.keys()) }
    } catch {
      return { ...sonuc, klasor }
    }
  }

  /** Değişen yolları önceki haline getirir; içeriğini işlemin yazmadığı dosyaya dokunmaz, `kalan`a ekler. Git'e yazdırdıklarını verir. */
  async function dosyalariKoy(bozulan: readonly string[], kalan: string[]) {
    const bilinen = [(await dizin(d).catch(() => undefined))?.icerik ?? new Map<string, string>(), ...(await Promise.all(["HEAD", ...kaynaklar].map((item) => agac(d, item))))]
    /** Dosyanın bakıldığı andaki kimliği. */
    const kimlik = (file: string) => {
      const simdi = bilgi(yeri(file))
      return simdi && !simdi.isDirectory() ? `${simdi.ino} ${simdi.mtimeNs} ${simdi.size}` : ""
    }
    const bakilan = new Map<string, string>()
    for (const file of bozulan)
      try {
        bakilan.set(file, kimlik(file))
      } catch {}
    /** Bakıldıktan sonra başka bir program kaydetmiş mi; yerinde dosya yoksa üstüne yazılacak bir şey de yoktur. */
    const kaydedildi = (file: string) => {
      const simdi = kimlik(file)
      return simdi !== "" && simdi !== bakilan.get(file)
    }
    const duran = bozulan.filter(duruyor)
    const no = await numaralariDene(duran)
    const bizden = (file: string) => (esAdlar.get(file) ?? [file]).some((ad) => bilinen.some((agaci) => no.get(file)?.includes(agaci.get(ad) ?? "")))
    let sabir = 30
    /** Dosya başına: biri açık ya da okunamaz diye ötekiler yarım kalmaz. O anda taranan dosya için toplam üç saniye beklenir. */
    const dene = async (file: string, is: () => void) => {
      for (;;) {
        try {
          return is()
        } catch (error) {
          if (sabir-- <= 0 || !/^(?:EBUSY|EPERM|EACCES)$/.test((error as NodeJS.ErrnoException).code ?? "")) return void kalan.push(file)
          await bekle(100)
        }
      }
    }
    const konacak = (file: string) => onceki.get(file)!.tur === "dosya"
    for (const file of duran)
      await dene(file, () => {
        const kopya = kopyalar.get(file)
        const ayni = kopya ? fs.readFileSync(kopya).equals(fs.readFileSync(yeri(file))) : no.get(file)?.includes(dizinde.get(file) ?? "")
        if (konacak(file) && ayni) donen.add(file)
        else if (!bizden(file) || kaydedildi(file)) kalan.push(file)
        else if (!konacak(file)) {
          fs.rmSync(yeri(file))
          bosalaniSil(file)
        }
      })
    let temiz: string[] = []
    const kalanlar = new Set(kalan)
    for (const file of bozulan) {
      if (!konacak(file) || donen.has(file) || kalanlar.has(file)) continue
      const kopya = kopyalar.get(file)
      if (!kopya) temiz.push(file)
      else
        await dene(file, () => {
          if (kaydedildi(file)) return void kalan.push(file)
          fs.mkdirSync(path.dirname(yeri(file)), { recursive: true })
          yerineTasi(kopya, yeri(file))
          donen.add(file)
          if (onceki.get(file)!.salt) fs.chmodSync(yeri(file), 0o444)
        })
    }
    const yazilan: string[] = []
    /** İçeriği işlemden öncekiyle aynı olanları ayırır, ötekileri verir. */
    const donmeyenler = async (files: readonly string[]) => {
      const simdi = await numaralariDene(files)
      return files.filter((file) => {
        if (!simdi.get(file)?.includes(dizinde.get(file)!) && !(modlar.get(file) === "120000" && duruyor(file))) return true
        yazilan.push(file)
        return false
      })
    }
    for (let i = 0; i < 4 && temiz.length; i++) {
      // Başka bir programın kısa süre açık tuttuğu dosyanın üstüne git ilk seferde yazamaz ve bunu bildirmez; içeriğe bakılır.
      if (i) {
        await bekle(500)
        temiz = await donmeyenler(temiz)
      }
      const uygun: string[] = []
      const ustler = new Map<string, boolean>()
      const ustuDosya = (klasor: string): boolean => {
        if (klasor === ".") return false
        if (!ustler.has(klasor)) ustler.set(klasor, bilgi(yeri(klasor))?.isDirectory() === false || ustuDosya(path.posix.dirname(klasor)))
        return ustler.get(klasor)!
      }
      // Git, dosyanın yerinde duran klasörü içindekilerle, üst klasörün yerinde duran dosyayı da sormadan siler.
      const yeriDolu = (file: string) => bilgi(yeri(file))?.isDirectory() || ustuDosya(path.posix.dirname(file))
      for (const file of temiz) await dene(file, () => void (kaydedildi(file) || yeriDolu(file) ? kalan : uygun).push(file))
      await eskisiniYaz(uygun)
      temiz = await donmeyenler(uygun)
    }
    for (const file of yazilan) donen.add(file)
    kalan.push(...temiz)
    return yazilan
  }
  /** Değişmemiş dosyaların işlemden önceki hallerini git'e yazdırır; `on` verilirse o klasöre. */
  async function eskisiniYaz(files: readonly string[], on = "") {
    if (files.length) await degistir(["checkout-index", "-f", ...(on ? [`--prefix=${on.replaceAll("\\", "/")}/`] : []), "-z", "--stdin"], { ortam: { GIT_INDEX_FILE: gecici }, girdi: `${files.join("\0")}\0` }).catch(() => {})
  }
  /** Süzgeç birkaç dosyada çalışmıyorsa ötekilerin numarası yine bulunur. */
  async function numaralariDene(files: readonly string[], hak = { kalan: 400 }): Promise<Map<string, readonly string[]>> {
    if (hak.kalan-- <= 0) return new Map()
    try {
      return await numaralar(d, files)
    } catch {
      if (files.length < 2) return new Map()
      const orta = files.length >> 1
      return new Map([...(await numaralariDene(files.slice(0, orta), hak)), ...(await numaralariDene(files.slice(orta), hak))])
    }
  }
  /** İşlemin açtığı klasör boş kalmasın; başka programda açıksa kalır. */
  function bosalaniSil(file: string) {
    try {
      for (let ustu = path.dirname(file); ustu !== "." && !fs.readdirSync(yeri(ustu)).length; ustu = path.dirname(ustu)) fs.rmdirSync(yeri(ustu))
    } catch {}
  }

  return { kaynaklar, klasor, degisenler, geriDon, kurtar, temizle }
}

/** Geri alınmış bir işlemin hatası; `kalan`, eski haline dönmeyen bir şey varsa doludur. */
export class Geri extends Error {
  constructor(
    readonly neden: unknown,
    readonly kalan: Kalan | undefined,
  ) {
    super(neden instanceof Error ? neden.message : String(neden))
  }
}
export type Anlik = Awaited<ReturnType<typeof al>>

/** İşlemi çalıştırır; başarısız olursa önceki hale döner ve hatayı `Geri` olarak verir. */
export async function dene<T>(d: Yer, degistir: Degistir, dokunur: Iterable<string>, kaynaklar: readonly string[], is: (anlik: Anlik) => Promise<T>): Promise<T> {
  const anlik = await al(d, degistir, dokunur, kaynaklar)
  let bitti = true
  try {
    return await is(anlik)
  } catch (error) {
    // Dosyalar yerine dönmeden ya da kopyaları dışarı çıkarılmadan hiçbir kopya silinmez.
    bitti = false
    const kalan = await anlik.geriDon(error).catch(() => anlik.kurtar())
    bitti = kalan?.klasor !== anlik.klasor
    throw new Geri(error, kalan)
  } finally {
    if (bitti) anlik.temizle()
  }
}
