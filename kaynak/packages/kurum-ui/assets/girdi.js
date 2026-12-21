// Mesaj kutusunun "/" komut ve "@" dosya menüsü.
import { $, api, d, el, konum } from "./ortak.js"

const ACIKLAMA = {
  init: "Projeyi inceleyip AGENTS.md dosyasını hazırlar",
  review: "Değişiklikleri, bir commit'i veya dalı inceler",
  goal: "Hedefe ulaşana kadar kendi başına çalışır: /goal <hedef>",
}
const YEREL = [
  { name: "yeni", description: "Yeni sohbet açar" },
  { name: "ozetle", description: "Konuşmayı özetleyip bağlamda yer açar" },
]

const menu = { liste: [], secili: 0, bas: 0, tur: "" }
/** Menüden seçilen dosyalar; gönderirken metinde hâlâ geçiyorsa eklenir. */
const dosyalar = new Map()

export async function komutlariYukle() {
  if (!d.klasor) return
  const cevap = await api("GET", `/api/command?${konum()}`)
  d.komutlar = [...YEREL, ...cevap.data.map((k) => ({ ...k, description: ACIKLAMA[k.name] ?? k.description ?? "" }))]
}

const kapat = () => {
  menu.liste = []
  $("#menu")?.replaceChildren()
}
export const menuAcik = () => menu.liste.length > 0

function ciz() {
  const kutu = $("#menu")
  if (!kutu) return
  kutu.replaceChildren(...menu.liste.map((o, i) =>
    el("button", {
      type: "button", role: "option", "aria-selected": String(i === menu.secili),
      onmousedown: (e) => {
        e.preventDefault()
        sec(i)
      },
    }, el("b", {}, o.baslik), o.not ? el("span", {}, o.not) : null)))
  kutu.children[menu.secili]?.scrollIntoView({ block: "nearest" })
}

let sira = 0
/** İmleçten önceki "/kelime" ya da "@kelime" parçasına göre menüyü günceller. */
export async function menuGuncelle(alan) {
  const once = alan.value.slice(0, alan.selectionStart)
  const komut = /^\/([\w./-]*)$/.exec(once)
  const dosya = /(?:^|\s)@([^\s@]*)$/.exec(once)
  const no = ++sira
  if (komut) {
    const q = komut[1].toLowerCase()
    menu.liste = d.komutlar.filter((k) => k.name.toLowerCase().includes(q)).slice(0, 12).map((k) => ({ baslik: `/${k.name}`, not: k.description, metin: `/${k.name} ` }))
    menu.bas = 0
  } else if (dosya && d.klasor) {
    const cevap = await api("GET", `/api/fs/find?${konum()}&query=${encodeURIComponent(dosya[1])}&type=file&limit=12`).catch(() => ({ data: [] }))
    if (no !== sira) return
    menu.liste = cevap.data.map((f) => ({ baslik: f.path.split(/[\\/]/).at(-1), not: f.path, metin: `@${f.path} `, dosya: f.path }))
    menu.bas = once.length - dosya[1].length - 1
  } else return kapat()
  menu.secili = 0
  ciz()
}

function sec(i) {
  const alan = $("#girdi")
  const o = menu.liste[i]
  if (!o) return
  if (o.dosya) dosyalar.set(o.dosya, { yol: o.dosya })
  const son = alan.value.slice(alan.selectionStart)
  alan.value = alan.value.slice(0, menu.bas) + o.metin + son
  const yer = menu.bas + o.metin.length
  alan.setSelectionRange(yer, yer)
  d.taslak = alan.value
  kapat()
  alan.focus()
}

/** Menü açıkken ok, Enter, Tab ve Escape tuşlarını yakalar; yakaladıysa true döner. */
export function menuTusu(e) {
  if (!menuAcik()) return false
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    menu.secili = (menu.secili + (e.key === "ArrowDown" ? 1 : -1) + menu.liste.length) % menu.liste.length
    ciz()
  } else if (e.key === "Enter" || e.key === "Tab") sec(menu.secili)
  else if (e.key === "Escape") kapat()
  else return false
  e.preventDefault()
  return true
}

/** Düzenleyicideki dosyayı ya da satır aralığını mesaja ekler. */
export function sohbeteEkle(yol, ilk, son) {
  const etiket = ilk ? `${yol}#L${ilk}${son > ilk ? `-L${son}` : ""}` : yol
  dosyalar.set(etiket, { yol, ilk, son })
  const alan = $("#girdi")
  if (!alan) return
  const bas = alan.value && !/\s$/.test(alan.value) ? `${alan.value} ` : alan.value
  alan.value = `${bas}@${etiket} `
  d.taslak = alan.value
  alan.focus()
  alan.dispatchEvent(new Event("input"))
}

/** Metni komuta ya da ekli dosyaları olan bir mesaja çevirir. */
export function coz(metin) {
  const komut = /^\/([\w./-]+)(?:\s+([\s\S]*))?$/.exec(metin)
  const bilinen = komut && d.komutlar.find((k) => k.name === komut[1])
  const files = []
  for (const [etiket, { yol, ilk, son }] of dosyalar) {
    const bas = metin.indexOf(`@${etiket}`)
    if (bas < 0) continue
    const tam = `${d.klasor.replace(/\\/g, "/").replace(/\/$/, "")}/${yol.replace(/\\/g, "/")}`
    files.push({ uri: `file:///${encodeURI(tam.replace(/^\//, "")).replace(/#/g, "%23").replace(/\?/g, "%3F")}${ilk ? `?start=${ilk}&end=${son}` : ""}`, name: etiket, ...(bilinen ? {} : { mention: { start: bas, end: bas + etiket.length + 1, text: `@${etiket}` } }) })
  }
  dosyalar.clear()
  kapat()
  return bilinen ? { komut: bilinen.name, text: komut[2] ?? "", files } : { text: metin, files }
}
