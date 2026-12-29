// İş bitince ya da ajan sizi beklerken haber verir. Pencere önünüzdeyse bildirim çıkmaz: baktığınız şey bir de bildirilmez.
import { api, bildir, d, dene, el } from "./ortak.js"

/** Kısa yanıtlar için haber verilmez. */
const ESIK = 15_000
const ARALIK = 15_000
let islev = {}
const baslama = new Map()
let son
let sorulacak = false

/** app.js verir: ac (hedefi açar), ciz. Hedef bir sohbetin kimliği ya da "otomasyon:<test klasörü>" olur. */
export const haberKur = (v) => {
  islev = v
  const AD = document.title
  const temizle = () => onde() && (document.title = AD)
  addEventListener("focus", temizle)
  document.addEventListener("visibilitychange", temizle)
  // VS Code bildirimindeki "Aç" düğmesi.
  addEventListener("message", (e) => e.source === parent && parent !== window && e.data?.kurum === "ac" && islev.ac(String(e.data.hedef)))
  sor()
}
const onde = () => document.visibilityState === "visible" && document.hasFocus()

function haberVer(baslik, metin, hedef) {
  if (d.durum?.ayar?.haber === false) return
  if (onde()) {
    // Başka bir sohbete ya da sayfaya bakarken kısa bir not yeter.
    const gorunen = hedef.startsWith("otomasyon:") ? d.sayfa === "otomasyon" : d.sayfa === "sohbet" && (hedef === d.secili || !d.oturumlar.some((o) => o.id === hedef))
    if (!gorunen) bildir(`${baslik}: ${metin}`)
    return
  }
  document.title = `● ${baslik}`
  if (d.durum?.eklenti) {
    if (parent !== window) parent.postMessage({ kurum: "haber", baslik, metin, hedef }, "*")
    return
  }
  if (!("Notification" in window)) return
  if (Notification.permission === "default") {
    // Tarayıcı izni yalnızca bir düğmeye basınca sorulabilir; pencereye dönünce şerit çıkar.
    sorulacak = true
    return islev.ciz()
  }
  if (Notification.permission !== "granted") return
  const n = new Notification(baslik, { body: metin, tag: hedef, icon: "/assets/simge.svg" })
  n.onclick = () => {
    n.close()
    focus()
    islev.ac(hedef)
  }
}

/** Sunucunun arka plan işleri (test otomasyonu, gece çalışması). */
async function sor() {
  try {
    const c = await api("GET", `/api/kurum/haber${son === undefined ? "" : `?son=${son}`}`)
    son = c.son
    for (const h of c.haberler) haberVer(h.baslik, h.metin, `otomasyon:${h.klasor}`)
  } catch {
    // Bağlantı gelince sürer.
  }
  setTimeout(sor, ARALIK)
}

const NEDEN = { shell: "bir komut çalıştırmak istiyor", edit: "bir dosyayı değiştirmek istiyor", veritabani: "test veritabanını okumak istiyor", browser: "Edge'i kullanmak istiyor", desktop: "bir uygulamayı kullanmak istiyor", mcp: "bağlı bir sistemi kullanmak istiyor", test_otomasyonu: "test otomasyonunun ayarını değiştirmek istiyor" }

/** Sunucu olayları; app.js her olayı buraya da verir. */
export function haberOlay(type, data) {
  const id = data.sessionID ?? data.form?.sessionID
  const oturum = d.oturumlar.find((o) => o.id === id)
  // Test otomasyonunun sohbetlerini sürücü bildirir.
  if (oturum?.agent === "test-otomasyonu") return
  const ad = oturum?.title || "Sohbet"
  if (type === "session.execution.started") baslama.set(id, Date.now())
  else if (type === "permission.asked") haberVer("Ajan onayınızı bekliyor", `${ad}: ${NEDEN[data.action] ?? "izin istiyor"}`, id)
  else if (type === "form.created") haberVer("Ajan size soru sordu", `${ad}: ${data.form?.title ?? ""}`, id)
  else if (/^session\.execution\.(succeeded|failed)$/.test(type)) {
    const uzun = Date.now() - (baslama.get(id) ?? 0) >= ESIK
    baslama.delete(id)
    if (oturum && uzun) haberVer(type.endsWith("failed") ? "İş yarıda kaldı" : "İş bitti", ad, id)
  }
}

/** Bildirim izni bir kez, gerçekten gerektiğinde sorulur. */
export const haberSorusu = () => sorulacak && el("div", { class: "serit" }, el("span", {}, "Bu pencere arkadayken iş bitti ya da ajan sizi bekledi. Böyle durumlarda Windows bildirimi göstereyim mi?"),
  el("button", { class: "ana", onclick: dene(async () => {
    const izin = await Notification.requestPermission()
    sorulacak = false
    islev.ciz()
    bildir(izin === "granted" ? "Bildirimler açık." : "Tarayıcı bildirime izin vermedi; pencere başlığında ● işareti çıkacak.")
  }) }, "Göster"),
  el("button", { onclick: dene(async () => {
    await api("PUT", "/api/kurum/ayar", { haber: false })
    d.durum.ayar.haber = false
    sorulacak = false
    islev.ciz()
  }) }, "Gerek yok"))
