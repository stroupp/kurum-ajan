export const $ = (s, k = document) => k.querySelector(s)
export const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value)
    else if (key === "class") node.className = value
    else if (key === "html") node.innerHTML = value
    else if (key in node && key !== "list") node[key] = value
    else node.setAttribute(key, value === true ? "" : value)
  }
  node.append(...kids.flat().filter((kid) => kid !== undefined && kid !== null && kid !== false && kid !== ""))
  return node
}
/** Pencerenin içini değiştirir; boş öğeler atlanır (replaceChildren onları "null" diye yazardı). */
export const doldur = (kutu, ...icerik) => kutu.replaceChildren(...icerik.flat().filter((x) => x !== undefined && x !== null && x !== false && x !== ""))
const kacis = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c])
let bildirimSayaci
export const bildir = (metin) => {
  const kutu = $("#bildirim")
  kutu.textContent = metin
  kutu.classList.add("acik")
  clearTimeout(bildirimSayaci)
  bildirimSayaci = setTimeout(() => kutu.classList.remove("acik"), 4000)
}

// ---- bağlantı ----
let token = sessionStorage.getItem("kurum-token")
export async function giris() {
  const kod = /#kod=([\w-]+)/.exec(location.hash)?.[1]
  if (!kod) return
  history.replaceState(null, "", "/")
  const cevap = await fetch("/api/kurum/giris", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kod }),
  })
  if (!cevap.ok) return
  token = (await cevap.json()).token
  sessionStorage.setItem("kurum-token", token)
}
export async function api(method, yol, govde, ham = false) {
  const cevap = await fetch(yol, {
    method,
    headers: { authorization: `Basic ${token}`, ...(govde === undefined ? {} : { "content-type": "application/json" }) },
    body: govde === undefined ? undefined : JSON.stringify(govde),
  })
  if (ham) return cevap
  const metin = await cevap.text()
  let deger
  try {
    deger = metin ? JSON.parse(metin) : undefined
  } catch {
    deger = metin
  }
  if (!cevap.ok) throw new Error(deger?.error ?? deger?.message ?? `Sunucu hatası (${cevap.status})`)
  return deger
}
export const dene = (is) => async (...a) => {
  try {
    return await is(...a)
  } catch (hata) {
    bildir(hata.message)
  }
}

// ---- durum ----
export const d = {
  /** Gönderilmeyi bekleyen görüntüler (data: adresleri). */
  ekler: [],
  durum: null,
  klasor: localStorage.getItem("kurum-klasor") ?? "",
  oturumlar: [],
  calisan: new Set(),
  secili: null,
  mesajlar: [],
  izinler: [],
  formlar: [],
  ajanlar: [],
  ajan: localStorage.getItem("kurum-ajan") ?? "build",
  model: null,
  sayfa: "sohbet",
  hata: null,
  taslak: "",
  acik: new Set(),
  komutlar: [],
  sirada: [],
  kullanim: null,
  kabuklar: [],
  arama: "",
}
export const konum = () => `location[directory]=${encodeURIComponent(d.klasor)}`
export const seciliModel = () => {
  const liste = d.durum?.llm ?? []
  return liste.find((m) => `${m.id}/${m.model}` === d.model) ?? liste.find((m) => m.default) ?? liste[0]
}

// ---- soru pencereleri ----
// Tarayıcının confirm/prompt kutuları VS Code sekmesinde açılmaz; ikisi de sayfanın kendi penceresiyle sorulur.
const paragraf = (metin) => [metin].flat().map((x) => (typeof x === "string" ? el("p", {}, x) : x))
const sor = (metin, girdi, tamam) => new Promise((coz) => {
  const kutu = el("dialog", { class: "soru" })
  let sonuc = null
  const form = el("form", { method: "dialog", onsubmit: () => { sonuc = girdi ? girdi.value : true } },
    ...paragraf(metin), girdi ?? null,
    el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }), el("button", { type: "button", onclick: () => kutu.close() }, "Vazgeç"), el("button", { class: "ana", type: "submit" }, tamam)))
  kutu.append(form)
  kutu.addEventListener("close", () => { kutu.remove(); coz(sonuc) })
  document.body.append(kutu)
  kutu.showModal()
  ;(girdi ?? form.querySelector("button.ana")).focus()
  girdi?.select()
})
export const onay = async (metin, tamam = "Evet") => (await sor(metin, null, tamam)) === true
/** Birden çok yanıtı olan soru: seçenekler [değer, ad] çiftleridir, sonuncusu ana düğmedir. Vazgeçilirse null döner. */
export const secimSor = (metin, secenekler) => new Promise((coz) => {
  const kutu = el("dialog", { class: "soru" })
  let sonuc = null
  kutu.append(el("div", { class: "soruIci" }, ...paragraf(metin), el("div", { class: "dugmeler" }, el("span", { class: "bosluk" }), el("button", { onclick: () => kutu.close() }, "Vazgeç"),
    ...secenekler.map(([deger, ad], i) => el("button", { class: i === secenekler.length - 1 ? "ana" : "", onclick: () => { sonuc = deger; kutu.close() } }, ad)))))
  kutu.addEventListener("close", () => { kutu.remove(); coz(sonuc) })
  document.body.append(kutu)
  kutu.showModal()
  kutu.querySelector("button.ana").focus()
})
/** Vazgeçilirse null döner. */
export const metinSor = (metin, deger = "") => sor(metin, el("input", { value: deger, "aria-label": metin }), "Tamam")

// ---- güvenli, küçük markdown: önce kaçış, sonra biçim ----
function satirIci(s) {
  const kodlar = []
  return kacis(s)
    .replace(/`([^`]+)`/g, (_, k) => `\u0000${kodlar.push(k) - 1}\u0000`)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|\s)\*([^*\s][^*]*)\*(?=\s|[.,;:!?)]|$)/g, "$1<em>$2</em>")
    .replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${kodlar[i]}</code>`)
}
export function markdown(metin) {
  const satirlar = metin.replace(/\r/g, "").split("\n")
  const cikti = []
  let i = 0
  while (i < satirlar.length) {
    const s = satirlar[i]
    const cit = /^\s*(```+|~~~+)/.exec(s)
    if (cit) {
      const govde = []
      while (++i < satirlar.length && !satirlar[i].trim().startsWith(cit[1])) govde.push(satirlar[i])
      i++
      cikti.push(`<pre><code>${kacis(govde.join("\n"))}</code></pre>`)
      continue
    }
    const baslik = /^(#{1,6})\s+(.*)/.exec(s)
    if (baslik) {
      const n = Math.min(4, baslik[1].length + 1)
      cikti.push(`<h${n}>${satirIci(baslik[2])}</h${n}>`)
      i++
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(s) && /^\s*\|[\s:|-]+\|\s*$/.test(satirlar[i + 1] ?? "")) {
      const hucre = (x, t) => x.trim().replace(/^\||\|$/g, "").split("|").map((h) => `<${t}>${satirIci(h.trim())}</${t}>`).join("")
      let tablo = `<table><tr>${hucre(s, "th")}</tr>`
      for (i += 2; i < satirlar.length && /^\s*\|/.test(satirlar[i]); i++) tablo += `<tr>${hucre(satirlar[i], "td")}</tr>`
      cikti.push(tablo + "</table>")
      continue
    }
    const madde = /^\s*([-*+]|\d+[.)])\s+/.exec(s)
    if (madde) {
      const sirali = /\d/.test(madde[1])
      const ogeler = []
      while (i < satirlar.length && satirlar[i].trim()) {
        const m = /^\s*([-*+]|\d+[.)])\s+(.*)/.exec(satirlar[i])
        if (m) ogeler.push(m[2])
        else ogeler[ogeler.length - 1] += " " + satirlar[i].trim()
        i++
      }
      const govde = ogeler.map((o) => `<li>${satirIci(o)}</li>`).join("")
      cikti.push(sirali ? `<ol start="${parseInt(madde[1])}">${govde}</ol>` : `<ul>${govde}</ul>`)
      continue
    }
    if (!s.trim()) {
      i++
      continue
    }
    const par = [satirlar[i++]]
    while (i < satirlar.length && satirlar[i].trim() && !/^\s*(```|~~~|#{1,6}\s|[-*+]\s|\d+[.)]\s|\|)/.test(satirlar[i])) par.push(satirlar[i++])
    cikti.push(`<p>${par.map(satirIci).join("<br>")}</p>`)
  }
  return cikti.join("")
}

export const girisVar = () => token !== null && token !== undefined
