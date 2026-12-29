export * as Settings from "./settings.js"

import fs from "node:fs"
import path from "node:path"
import { Path } from "../global.js"

/** Uygulama ayarları (`veri/ayar/kurum.json`) ve yöneticinin bunların üstüne yazdığı kısıtlar. */

export interface Hook {
  /** Araç adı; boşsa bütün araçlar. */
  readonly arac?: string
  readonly komut: string
}

export interface Values {
  /** Edge/Chrome kontrolü. */
  readonly tarayici: boolean
  /** "ayri": boş profilli ayrı Edge penceresi. "uzanti": kullanıcının kendi Edge'i, köprü uzantısıyla. */
  readonly edge: "ayri" | "uzanti"
  /** Windows masaüstü uygulamalarının kontrolü. */
  readonly masaustu: boolean
  /** Görsel kip: pencerenin görüntüsü `goz` modeline gönderilir. */
  readonly gorsel: boolean
  /** Görsel okuyabilen model: "sağlayıcı/model". */
  readonly goz: string
  /** Göz modelinin koordinat biçimi; göz testi belirler. */
  readonly gozOlcek: "bin" | "piksel"
  /** Göz modeli yoksa LLM sunucusunun listesinde aransın. Kullanıcı göz modelini silince kapanır. */
  readonly gozOto: boolean
  /** Ajanın komutları dış ağ kilidinin vekil sunucusundan geçsin. */
  readonly komutAgi: boolean
  /** Araç çağrılarını `veri/denetim` altına yaz. */
  readonly denetim: boolean
  readonly hafiza: boolean
  /** Parola ve anahtarlar modele yer tutucuyla gitsin (gizli.ts). */
  readonly gizle: boolean
  /** İş bitince ya da ajan onay beklerken bildirim gösterilsin. */
  readonly haber: boolean
  /** Java dil sunucusu: tamamlama, hata işaretleme, tanıma gitme. */
  readonly java: boolean
  /** Java projesi yalnızca yerel Maven deposuyla çözülsün; hiçbir depoya bağlanılmasın. */
  readonly javaCevrimdisi: boolean
  /** LLM sunucusuna aynı anda açık en fazla istek. */
  readonly esZamanli: number
  readonly kancalar: { readonly aracOncesi: readonly Hook[]; readonly aracSonrasi: readonly Hook[] }
  /** Arayüzün hatırladığı son durum. */
  readonly son: { readonly klasor?: string; readonly oturum?: string; readonly ajan?: string }
}

export const defaults: Values = {
  tarayici: true,
  edge: "ayri",
  // Kullanımı her izin düzeyinde ("Hiç sorma" dışında) ayrıca sorulur.
  masaustu: true,
  gorsel: true,
  goz: "",
  gozOlcek: "bin",
  gozOto: true,
  komutAgi: true,
  denetim: true,
  hafiza: true,
  gizle: true,
  haber: true,
  java: true,
  javaCevrimdisi: true,
  // Sunucular genellikle 8'e izin verir. İptal edilen istek sunucuda biraz daha açık kalabildiği için pay bırakılır.
  esZamanli: 6,
  kancalar: { aracOncesi: [], aracSonrasi: [] },
  son: {},
}

export const directory = () => process.env.OPENCODE_CONFIG_DIR ?? Path.config
export const root = () => path.dirname(Path.data)
const file = () => path.join(directory(), "kurum.json")

export function managedDirectory() {
  if (process.platform === "win32") return path.win32.join("C:\\", "ProgramData", "kurum-ajan")
  if (process.platform === "darwin") return "/Library/Application Support/kurum-ajan"
  return "/etc/kurum-ajan"
}

export interface Managed {
  /** Özel ağa çözülmese de izin verilen ana makineler. */
  readonly hosts: readonly string[]
  /** true ise arayüzden LLM eklenemez ya da değiştirilemez. */
  readonly locked: boolean
  /** Yöneticinin kapattığı özellikler; kullanıcı açamaz. */
  readonly kapali: readonly string[]
  /** Yöneticinin zorunlu tuttuğu özellikler; kullanıcı kapatamaz. */
  readonly zorunlu: readonly string[]
  /** Arayüzde gösterilecek ad. */
  readonly ad?: string
}

const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []

const readJson = (target: string): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(target, "utf8").replace(/^\uFEFF/, ""))
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function managed(): Managed {
  const value = readJson(path.join(managedDirectory(), "izinli-adresler.json"))
  return {
    hosts: strings(value.adresler).map((host) => host.toLowerCase().replace(/\.$/, "")),
    locked: value.llmKilitli === true,
    kapali: strings(value.kapali),
    zorunlu: strings(value.zorunlu),
    ...(typeof value.ad === "string" && value.ad.trim() ? { ad: value.ad.trim().slice(0, 60) } : {}),
  }
}

const SWITCHES = ["tarayici", "masaustu", "gorsel", "komutAgi", "denetim", "hafiza", "gizle", "haber", "java", "javaCevrimdisi"] as const
export type Switch = (typeof SWITCHES)[number]
export const isLimit = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 32
export const isSwitch = (value: unknown): value is Switch => SWITCHES.includes(value as Switch)

const hooks = (value: unknown): Hook[] =>
  Array.isArray(value)
    ? value.flatMap((item) =>
        typeof item?.komut === "string" && item.komut.trim()
          ? [{ komut: item.komut, ...(typeof item.arac === "string" && item.arac ? { arac: item.arac } : {}) }]
          : [],
      )
    : []

export function get(): Values {
  const value = readJson(file())
  const policy = managed()
  const flag = (name: Switch) =>
    policy.kapali.includes(name) ? false : policy.zorunlu.includes(name) ? true : typeof value[name] === "boolean" ? (value[name] as boolean) : defaults[name]
  const kancalar = (value.kancalar ?? {}) as Record<string, unknown>
  return {
    tarayici: flag("tarayici"),
    edge: value.edge === "uzanti" && !policy.kapali.includes("uzanti") ? "uzanti" : "ayri",
    masaustu: flag("masaustu"),
    gorsel: flag("gorsel"),
    goz: typeof value.goz === "string" ? value.goz : "",
    gozOlcek: value.gozOlcek === "piksel" ? "piksel" : "bin",
    gozOto: value.gozOto !== false,
    komutAgi: flag("komutAgi"),
    denetim: flag("denetim"),
    hafiza: flag("hafiza"),
    gizle: flag("gizle"),
    haber: flag("haber"),
    java: flag("java"),
    javaCevrimdisi: flag("javaCevrimdisi"),
    esZamanli: isLimit(value.esZamanli) ? value.esZamanli : defaults.esZamanli,
    kancalar: { aracOncesi: hooks(kancalar.aracOncesi), aracSonrasi: hooks(kancalar.aracSonrasi) },
    son: typeof value.son === "object" && value.son !== null ? (value.son as Values["son"]) : {},
  }
}

/** Yarım yazılmış dosya bırakmaz: önce geçici dosyaya yazar, sonra yerine taşır. */
export function writeAtomic(target: string, body: string) {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  fs.writeFileSync(temporary, body)
  fs.renameSync(temporary, target)
}

export function update(patch: Partial<Values>) {
  writeAtomic(file(), JSON.stringify({ ...readJson(file()), ...patch }, null, 2) + "\n")
}
