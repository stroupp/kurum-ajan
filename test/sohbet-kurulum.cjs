// Test otomasyonunun yalnızca sohbetten kurulması ve yönetilmesi: tek kurulum, kit programın içinde (yalnızca model sahte).
//   node -r ./node-kip.cjs sohbet-kurulum.cjs <kurulum|kosu|hazir|ayar> <kit klasörü>
// Bölümler bağımsızdır ve ayrı kapı kullanır; yan yana koşabilirler.
const { spawn, spawnSync } = require("child_process"), fs = require("fs"), path = require("path"), http = require("http"), os = require("os")
const { PK, OZ, sayfaJava, adimJava, senaryo, girisYaz, sayfaYaz } = require("./sahte-yazar.cjs")
const BOLUMLER = { kurulum, kosu, hazir, ayar }, BOLUM = process.argv[2], KIT = path.resolve(process.argv[3] ?? "")
if (!BOLUMLER[BOLUM] || !fs.existsSync(path.join(KIT, "src/mfe"))) throw new Error("Kullanım: sohbet-kurulum.cjs <kurulum|kosu|hazir|ayar> <kit klasörü>")
const kayma = Object.keys(BOLUMLER).indexOf(BOLUM), P = { srv: 4990 + kayma, llm: 9590 + kayma, ui: 5490 + kayma }, B = `http://127.0.0.1:${P.srv}`
const J = JSON.stringify, sl = (ms) => new Promise((r) => setTimeout(r, ms)), GIZLI = "Cok-Gizli-9182"
const K = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-sohbet-")), UI = path.join(K, "limit-ui"), TEST = path.join(K, "limit-ui-testleri")
let edge, vite, hata = 0
const ok = (n, c, x = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : (typeof x === "string" ? x : J(x) ?? "").slice(0, 1400)); if (!c) hata++ }

// ---- deneme projesi: kitin örnek React uygulaması ----
fs.mkdirSync(UI)
for (const ad of ["src", "sim-lib", "public", "index.html", "vite.config.js"]) if (fs.existsSync(path.join(KIT, ad))) fs.cpSync(path.join(KIT, ad), path.join(UI, ad), { recursive: true, filter: (f) => !/[\\/]src[\\/]test([\\/]|$)/.test(f) })
fs.symlinkSync(path.join(KIT, "node_modules"), path.join(UI, "node_modules"), "junction")
fs.writeFileSync(path.join(UI, "package.json"), J({ name: "limit-ui", scripts: { start: `vite --host 127.0.0.1 --port ${P.ui} --strictPort` } }))

// ---- sahte model: mesajdaki anahtara göre sıradaki araç çağrısını, bitince son yazıyı verir ----
const istek = { hepsi: [], surucu: new Set(), araclar: [] }, betikler = new Map()
const oto = (a) => ["test_otomasyonu", a], kit = (a) => ["test_kiti", a]
const betik = (anahtar, cagrilar, son) => { const b = { cagrilar, son, sonuclar: [], bitti: false }; betikler.set(anahtar, b); return b }
let sira = 0
const LLM = http.createServer((q, r) => { let g = ""; q.on("data", (c) => (g += c)).on("end", () => {
  if (q.url.endsWith("/models")) return r.end('{"data":[{"id":"glm-5.3","max_model_len":262144}]}')
  const G = JSON.parse(g), M = G.messages, yazi = (m) => typeof m.content === "string" ? m.content : (m.content ?? []).map((x) => x.text ?? "").join("")
  istek.hepsi.push(g)
  if (!G.stream) { r.setHeader("content-type", "application/json"); return r.end(J({ choices: [{ message: { content: '{"testId":"accounts-page"}' } }] })) }
  r.setHeader("content-type", "text/event-stream")
  const S = (d, f = null) => r.write("data: " + J({ choices: [{ index: 0, delta: d, finish_reason: f }] }) + "\n\n"), son = (t) => { S({ content: t }); S({}, "stop"); r.end("data: [DONE]\n\n") }
  if (!G.tools) return son("Test otomasyonu")
  const ku = M.findLastIndex((m) => m.role === "user"), metin = yazi(M[ku]), sonuc = M.slice(ku).filter((m) => m.role === "tool").map(yazi), araclar = G.tools.map((t) => t.function.name)
  const surucu = /açılış testini hazırla|" sayfasının/.test(metin)
  if (surucu) araclar.forEach((x) => istek.surucu.add(x)); else istek.araclar.push(araclar)
  const b = surucu ? undefined : [...betikler].find(([a]) => metin.includes(a))?.[1]
  if (b) b.sonuclar = sonuc
  let k = metin.includes("açılış testini hazırla") ? girisYaz(sonuc.length) : surucu ? sayfaYaz(metin, sonuc) : (b?.cagrilar[sonuc.length] ?? b?.son ?? "Tamam.")
  if (typeof k === "function") k = k()
  if (typeof k === "string") { if (b) b.bitti = true; return son(k) }
  S({ tool_calls: [{ index: 0, id: "c" + ++sira, type: "function", function: { name: k[0], arguments: J(k[1]) } }] }); S({}, "tool_calls"); r.end("data: [DONE]\n\n")
}) }).listen(P.llm, "127.0.0.1")

// ---- program ----
const srv = spawn(path.join(__dirname, "../paket/kurum-ajan.exe"), ["serve", "--port", String(P.srv)], { env: { ...process.env, OPENCODE_PASSWORD: "p", KURUM_VERI: path.join(K, "veri"), GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Deneme", GIT_CONFIG_KEY_1: "user.email", GIT_CONFIG_VALUE_1: "deneme@ornek.test" }, cwd: K, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] })
let srvHata = ""; srv.stderr.on("data", (c) => (srvHata = (srvHata + c).slice(-3000)))
const H = { authorization: "Basic " + Buffer.from("opencode:p").toString("base64"), "content-type": "application/json" }
const api = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b && J(b) }), t = await r.text(); let v; try { v = JSON.parse(t) } catch { v = t } return { s: r.status, v } }
const durum = async (k = UI) => (await api("GET", `/api/kurum/otomasyon?klasor=${encodeURIComponent(k)}`)).v
const kes = (c) => c && c.exitCode === null && spawnSync("taskkill", ["/PID", String(c.pid), "/T", "/F"], { windowsHide: true })
function bitir() {
  edge?.kapat(); kes(srv); kes(vite); LLM.close()
  // Bağlantı klasörü silinirken kitin kendi node_modules'üne girilmesin.
  try { fs.rmdirSync(path.join(UI, "node_modules")) } catch { try { fs.rmSync(path.join(UI, "node_modules"), { force: true }) } catch {} }
  if (!hata && !fs.existsSync(path.join(UI, "node_modules"))) try { fs.rmSync(K, { recursive: true, force: true, maxRetries: 5 }) } catch {} else console.log("  klasör:", K, srvHata.slice(-600))
  console.log(hata ? `${hata} HATA` : `SOHBETTEN KURULUM (${BOLUM}): HEPSİ GEÇTİ`); process.exit(hata ? 1 : 0)
}
setTimeout(() => { console.log("süre doldu"); hata++; bitir() }, 170_000).unref()

/** Bir klasördeki sohbette çağrıları yaptırır. `yanit(kart)`: onay kartına verilecek yanıt; kart beklerken iş de yapabilir. */
const oturumlar = new Map(); let isNo = 0
async function sohbet(klasor, cagrilar, yanit = () => "once") {
  if (!oturumlar.has(klasor)) oturumlar.set(klasor, (await api("POST", "/api/session", { agent: "build", model: { providerID: "g", id: "glm-5.3" }, location: { directory: klasor } })).v.data.id)
  const id = oturumlar.get(klasor), anahtar = `İŞ-${++isNo}.`, b = betik(anahtar, cagrilar, "Bitti."), kartlar = [], gorulen = new Set()
  await api("POST", `/api/session/${id}/prompt`, { text: anahtar })
  for (let i = 0; i < 1000; i++) {
    await sl(120)
    for (const p of (await api("GET", `/api/session/${id}/permission`)).v.data ?? []) {
      if (gorulen.has(p.id)) continue
      gorulen.add(p.id); const kart = { izin: p.action, kapsam: p.resources[0], save: p.save ?? [], ayar: Object.fromEntries(p.metadata?.ayar ?? []) }; kartlar.push(kart)
      await api("POST", `/api/session/${id}/permission/${p.id}/reply`, { decision: await yanit(kart) })
    }
    if (!(await api("GET", "/api/session/active")).v.data[id] && (b.bitti || i > 40)) break
  }
  const parola = (await api("GET", `/api/session/${id}/message?limit=20&order=desc`)).v.data.flatMap((m) => m.content ?? []).flatMap((x) => x.state?.metadata?.parola ?? [])
  return { kartlar, sonuclar: b.sonuclar, son: b.sonuclar.at(-1) ?? "", parola }
}
const uiAc = async () => { vite = spawn(process.execPath, [path.join(KIT, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", String(P.ui), "--strictPort"], { cwd: UI, windowsHide: true, stdio: "ignore" }); for (let i = 0; i < 100; i++) { if (await fetch(`http://127.0.0.1:${P.ui}/`).then((r) => r.ok, () => false)) return; await sl(200) } }

;(async () => {
  for (let i = 0; i < 150; i++) { if (await fetch(B + "/api/info", { headers: H }).then((r) => r.ok, () => false)) break; await sl(200) }
  await api("PUT", "/api/kurum/llm", { id: "g", name: "G", baseURL: `http://127.0.0.1:${P.llm}/v1`, model: "glm-5.3", modelName: "GLM", context: 262144, output: 8000, tools: true, key: "anahtar-A" }); await api("PUT", "/api/kurum/izin", { mode: "duzenle" })
  await BOLUMLER[BOLUM](); bitir()
})().catch((e) => { console.log("istisna", e); hata++; bitir() })

/** Arayüzde: kurulum kartı, korumalı parola alanı, saat, veritabanı ve formdaki düğme. */
async function kurulum() {
  edge = await require("./gizli-edge.cjs").ac(B, "p", UI)
  const { js, bekle, tikla } = edge, yazi = (s) => js(`return document.querySelector(${J(s)})?.innerText ?? ""`), RESIM = process.env.KURUM_RESIM, resim = async (ad, koyu) => RESIM && edge.resim(path.join(RESIM, `kurulum-${ad}.png`), koyu)
  if (!(await bekle('document.querySelector("#girdi")', 20))) { await js('document.querySelector("#ayarlar").click()'); await bekle('document.querySelector("#girdi")', 10) }
  /** Mesajı arayüzden yazar; model `cagrilar`ı yapar ve `son` ile bitirir. */
  const gonder = (metin, cagrilar, son) => { const b = betik(metin, cagrilar, son); return js(`const a=document.querySelector("#girdi");a.value=${J(metin)};a.dispatchEvent(new Event("input"));document.querySelector("#gonder").click()`).then(() => b) }
  const cevap = (m, sn = 30) => bekle(`[...document.querySelectorAll("#akis .metin")].some((x)=>x.innerText.includes(${J(m)}))`, sn), kart = (m, sn = 30) => bekle(`[...document.querySelectorAll("#akis .kart h3")].some((x)=>x.innerText===${J(m)})`, sn), kartYazi = () => yazi('#akis .kart[role="group"]')
  const ALAN = 'form.parola input[type=password]'

  console.log("== tek kurulum"); const adim = (await api("POST", "/api/kurum/denetle")).v.find((x) => x.id === "kit"); ok("sistem durumunda kit hazır", adim?.durum === "tamam" && /Programın içinde, sürüm \d+\.\d+\.\d+; ayrıca kurulmaz/.test(adim.ayrinti), adim)
  let b = await gonder("DURUM nedir?", [oto({ action: "status" })], "Kurulum yapılmamış."); await cevap("Kurulum yapılmamış."); ok("ajan neyin hazır olduğunu gördü", /Test kiti programın içinde hazır/.test(b.sonuclar[0]) && /henüz kurulmadı/.test(b.sonuclar[0]) && b.sonuclar[0].includes(`"npm start", adres http://localhost:${P.ui}/.`) && b.sonuclar[0].includes(TEST) && /flow: uygulama bu bilgisayarda mı/.test(b.sonuclar[0]), b.sonuclar[0]); ok("bakmak için izin istemedi, bir şey kaydetmedi", !(await js('return document.querySelector("#akis .kart")')) && !(await durum()).kayitli)

  console.log("== kurulum"); b = await gonder("KURULUM yap", [oto({ action: "setup", user: "TST01" }), oto({ action: "setup", flow: "lokal", user: "TST01", browser: "chrome", depth: "acilis" })], "Kuruldu, dört sayfa bulundu."); ok("onay kartı", await kart("Test otomasyonunun ayarlarını kaydetmek istiyor")); ok("akış söylenmeden kaydetmedi", /^Kaydedilmedi\. .*flow: /s.test(b.sonuclar[0]), b.sonuclar); const k = await kartYazi(); await resim("1-onay")
  ok("kartta kaydedilecek her ayar yazıyor", /Test projesi \(oluşturulacak\)\s+.*limit-ui-testleri/.test(k) && /UI projesi\s+.*limit-ui/.test(k) && /Başlatma komutu\s+npm start/.test(k) && k.includes(`http://localhost:${P.ui}/`) && /Test kullanıcısı\s+TST01/.test(k), k); ok("program başlatabilen ayarda \"hep izin ver\" yok", !/hep izin ver/i.test(k), k)
  await tikla("İzin ver"); ok("sayfalar bulundu, ajan özetledi", (await cevap("dört sayfa bulundu", 60)) && /4 sayfa \(ad/.test(b.sonuclar[1]) && /accounts \| \/accounts/.test(b.sonuclar[1]), b.sonuclar[1]); let d = await durum(); ok("ayarlar kaydedildi, form gerekmedi", d.kayitli && d.ayar.mod === "lokal" && d.ayar.kullanici === "TST01" && d.ayar.lokal.baslat === "npm start" && d.ayar.derinlik === "acilis" && path.resolve(d.ayar.test) === TEST, d.ayar)

  console.log("== parola"); ok("korumalı alan sohbette açıldı", await bekle(`document.querySelector("${ALAN}")`, 10), await yazi("#akis")); await js(`const i=document.querySelector("${ALAN}");i.focus();i.value=${J(GIZLI)}`); await resim("2-parola"); await resim("2-parola-koyu", true)
  await gonder("SELAM", [], "Merhaba."); await cevap("Merhaba."); ok("sohbet yeniden çizilirken yazılan silinmedi", (await js(`return document.querySelector("${ALAN}")?.value`)) === GIZLI)
  b = await gonder("BASLAT hemen", [oto({ action: "pages", deselect: ["*"], select: ["accounts"] }), oto({ action: "start" })], "Parolayı bekliyorum."); await kart("Otomatize edilecek sayfaları değiştirmek istiyor"); ok("\"hep izin ver\" yalnızca bu projeyi kapsıyor", /sayfalar \(yalnızca bu test projesinde\)/.test(await kartYazi()), await kartYazi()); await tikla("Bu tür için hep izin ver"); await cevap("Parolayı bekliyorum."); ok("parola yokken başlatmadı", /Başlatılmadı: parola gerekli/.test(b.sonuclar[1]) && !(await durum()).surucu.calisiyor, b.sonuclar)
  betik("Parolayı korumalı alana yazdım", [], "Teşekkürler, parola kayıtlı."); await js('document.querySelector("form.parola").requestSubmit()'); ok("parola kaydedildi, ajan haberdar edildi", (await cevap("Teşekkürler, parola kayıtlı.")) && (await durum()).parola && /parolası şifreli kaydedildi/.test(await yazi("#akis"))); const oturum = (await api("GET", "/api/kurum/durum")).v.ayar.son.oturum; ok("parola modele, sohbete ve ayar dosyasına girmedi", !istek.hepsi.some((x) => x.includes(GIZLI)) && !J((await api("GET", `/api/session/${oturum}/message?limit=200`)).v).includes(GIZLI) && !fs.readFileSync(path.join(K, "veri/ayar/otomasyon.json"), "utf8").includes(GIZLI))
  await js('document.querySelector("#ayarlar").click()'); await bekle('document.querySelector(".sekmeler")', 8); await js("location.reload()"); await sl(800); ok("sohbet yeniden açılınca parola tekrar sorulmadı", await bekle('/TST01 parolası kayıtlı\\./.test(document.querySelector("#akis form.serit")?.innerText)', 20), await yazi("#akis")); await tikla("Değiştir"); ok("istenirse değiştirilebiliyor", await bekle(`document.querySelector("${ALAN}")`, 5)); await tikla("Vazgeç"); ok("vazgeçilebiliyor", !(await js(`return document.querySelector("${ALAN}")`)) && /TST01 parolası kayıtlı\./.test(await yazi("#akis form.serit")))

  console.log("== çalıştırma"); await gonder("BASLAT şimdi", [oto({ action: "start" })], "Başladı, ekrandan izleyebilirsiniz."); await kart("Test otomasyonunu başlatmak istiyor"); await tikla("İzin ver"); ok("başladı, sohbet beklemedi", (await cevap("Başladı, ekrandan izleyebilirsiniz.")) && (await durum()).surucu.calisiyor); ok("yalnızca istenen sayfa seçili", (await durum()).plan.sayfalar.filter((x) => x.secili).map((x) => x.ad).join() === "accounts")
  // Sürücü çalışırken de sohbet sürer.
  await gonder("SAAT ver", [oto({ action: "schedule", enabled: true, from: "9:00", to: "6.30", days: [1, 2, 3, 4, 5] })], "Saati kaydettim."); await kart("Kendiliğinden başlama saatini değiştirmek istiyor"); ok("saat okunur yazıldı", /hafta içi 09:00-06:30/.test(await kartYazi()), await kartYazi()); await tikla("İzin ver"); await cevap("Saati kaydettim."); d = await durum(); ok("saat kaydedildi", d.ayar.zaman.acik && d.ayar.zaman.basla === "09:00" && d.ayar.zaman.bitir === "06:30" && d.ayar.zaman.gunler.length === 5, d.ayar.zaman)
  await gonder("DUR artık", [oto({ action: "stop" })], "Durdurdum."); await kart("Test otomasyonunu durdurmak istiyor"); await tikla("İzin ver"); await cevap("Durdurdum."); for (let i = 0; i < 100 && (d = await durum()).surucu.calisiyor; i++) await sl(300); ok("sohbetten durduruldu", !d.surucu.calisiyor && !d.surucu.acik, d.surucu)

  console.log("== ekrandan komut onayı"); fs.writeFileSync(path.join(TEST, "heal.config.json"), J({ testCommand: "gradlew.bat test" })); await js('document.querySelector("#otomasyon").click()'); const BASLAT = '[...document.querySelectorAll("#otoDugmeler button")].find((b)=>/^(Başlat|Devam et)$/.test(b.textContent))'; await bekle(BASLAT, 10); await js(`${BASLAT}.click()`)
  ok("projenin kendi komutu ekranda yazdı, onaysız çalışmadı", (await bekle('/Projenin kendi test komutu\\s+heal\\.config\\.json: testCommand\\s+gradlew\\.bat test/.test(document.querySelector("#otoDurum .kart")?.innerText)', 15)) && !(await durum()).surucu.calisiyor, await yazi("#oto")); await resim("5-komut"); await tikla("Komutu onayla"); ok("onaylanınca kart kalktı", (await bekle('!document.querySelector("#otoDurum .kart") && /onaylandı/.test(document.querySelector("#otoDurum").innerText)', 10)) && Boolean((await durum()).ayar.komut), await yazi("#otoDurum")); await tikla("Sohbete dön"); await bekle('document.querySelector("#girdi")', 10)

  console.log("== veritabanı"); ok("önce veritabanı aracı yoktu", !istek.araclar.at(-1).includes("veritabani")); b = await gonder("VTPROD ekle", [oto({ action: "database", name: "canli", address: "127.0.0.1:1521/LIMITPRD", schema: "LIMITLER", user: "OKUYAN" })], "Eklenmedi."); await kart("Test veritabanını kaydetmek istiyor"); await tikla("İzin ver"); await cevap("Eklenmedi."); ok("üretime benzeyen veritabanı sohbetten eklenemedi", /üretim ya da UAT ortamına benziyor.*Ayarlar, Veritabanı sayfasından/s.test(b.sonuclar[0]) && (await api("GET", "/api/kurum/veritabani")).v.kaynaklar.length === 0, b.sonuclar)
  await gonder("VTEKLE limit", [oto({ action: "database", name: "limit", address: "127.0.0.1:1521/TESTDB", schema: "LIMITLER", user: "OKUYAN" })], "Parolasını yazmanızı bekliyorum."); await bekle('[...document.querySelectorAll("#akis .kart")].some((x)=>/TESTDB/.test(x.innerText))', 20); ok("kartta hangi projenin okuyacağı yazıyor", /Okuyabilecek test projesi\s+.*limit-ui-testleri/.test(await kartYazi()), await kartYazi()); await tikla("İzin ver"); ok("parolası ayrıca istendi, hesabı yazıyor", (await cevap("Parolasını yazmanızı bekliyorum.")) && (await bekle('/"limit" test veritabanının parolası\\s+OKUYAN · 127\\.0\\.0\\.1:1521\\/TESTDB/.test(document.querySelector("form.parola")?.innerText)', 8)), await yazi("#akis")); d = await durum(); ok("veritabanı projeye de bağlandı", d.ayar.kaynaklar.join() === "limit", d.ayar.kaynaklar); ok("yeni araç sohbet kesilmeden geldi", istek.araclar.at(-1).includes("veritabani"), istek.araclar.at(-1)); await resim("3-sohbet")

  console.log("== formdan sohbete"); const BOS = path.join(K, "baska"); fs.mkdirSync(BOS); fs.writeFileSync(path.join(BOS, "package.json"), J({ scripts: { dev: "vite" } })); ok("sohbet ekranında hata yok", edge.hatalar.length === 0, edge.hatalar); edge.kapat(); edge = await require("./gizli-edge.cjs").ac(B, "p", BOS); const f = edge, n = istek.araclar.length
  await f.js('document.querySelector("#otomasyon").click()'); ok("formda öneriler dolu, düğme var", (await f.bekle('[...document.querySelectorAll("#oto button")].some((b)=>b.textContent==="Sohbetten kur")', 10)) && (await f.js('return [...document.querySelectorAll(".otoForm input")].map((x)=>x.value).join("|")')).includes("http://localhost:5173/|npm run dev"), await f.js('return document.querySelector("#oto")?.innerText')); if (RESIM) await f.resim(path.join(RESIM, "kurulum-4-form.png"))
  await f.tikla("Sohbetten kur"); for (let i = 0; i < 60 && istek.araclar.length === n; i++) await sl(200); ok("düğme ajanı kurulum komutuyla başlattı", istek.hepsi.slice(-3).some((x) => /test_otomasyonu aracını kullan; test kiti programın içindedir/.test(x))); ok("arayüzde hata yok", edge.hatalar.length === 0, edge.hatalar)
}

/** Sohbetten kurulan proje gerçekten test yazar ve koşar. */
async function kosu() {
  console.log("== sohbetten kurup koşma"); let r = await sohbet(UI, [oto({ action: "setup", flow: "lokal", browser: "chrome", depth: "acilis" }), oto({ action: "pages", deselect: ["*"], select: ["accounts"] }), oto({ action: "start" })])
  ok("üç onayla başladı", r.kartlar.map((x) => x.kapsam.split(" ")[0]).join() === "setup,pages,start" && /^Başladı/.test(r.son), r); let d; for (let i = 0; i < 300 && (d = await durum()).surucu.calisiyor; i++) await sl(400)
  const a = d.plan.sayfalar.find((x) => x.ad === "accounts"); ok("test yazıldı ve geçti", a.tamam && d.plan.giris.test.lokal, [a, d.surucu]); ok("sürücünün ajanı kiti gördü, ayar aracını görmedi", istek.surucu.has("test_kiti") && !istek.surucu.has("test_otomasyonu"), [...istek.surucu])
  r = await sohbet(UI, [oto({ action: "report" }), oto({ action: "pages" })]); ok("durum raporu ve sayfa listesi sohbette", r.kartlar.length === 0 && /Tamamlanan sayfa: 1 \/ 1/.test(r.sonuclar[0]) && /accounts \| \/accounts \| accounts \| tamam/.test(r.son), r.sonuclar)
}

/** Var olan bir Cucumber projesine kit kendiliğinden bağlanır, kırılan seçiciyi onarır; projenin kendi komutu gizli çalışmaz. */
async function hazir() {
  const HAZIR = path.join(K, "hazir-testler"), yer = (f) => path.join(HAZIR, f), SAYFA = yer(`${PK}/pages/AccountsPage.java`), KANCA = yer(`${PK}/hooks/FailureHooks.java`), yaz = (f, m) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, m) }
  fs.mkdirSync(HAZIR); const kur = spawnSync(process.execPath, [path.join(KIT, "tools/iskelet.mjs"), "--paket", "com.kurum.testler", "--tarayici", "chrome", "--yonlendirme", "hash"], { env: { ...process.env, HEAL_PROJECT_ROOT: HAZIR }, cwd: HAZIR, encoding: "utf8", windowsHide: true }); if (kur.status) throw new Error(kur.stderr)
  fs.rmSync(KANCA); const dogru = sayfaJava("accounts", ["accounts-page"]); yaz(SAYFA, dogru.replace('"accounts-page"', '"accounts-main"')); yaz(yer(`${PK}/steps/AccountsSteps.java`), adimJava("accounts", "/accounts")); yaz(yer(`${OZ}/accounts.feature`), `@accounts\nFeature: accounts\n${senaryo("accounts", "accounts sayfası açılır")}`); yaz(yer("pom.xml"), fs.readFileSync(yer("pom.xml"), "utf8").replace(/<app\.url>[^<]*</, `<app.url>http://127.0.0.1:${P.ui}/<`)); await uiAc()

  console.log("== hazır test projesi"); let r = await sohbet(HAZIR, [oto({ action: "status" }), kit({ action: "run", tags: "@accounts" }), kit({ action: "prepare" }), kit({ action: "run", tags: "@accounts" }), kit({ action: "services", tags: "@Müşteri" })])
  ok("kit kendiliğinden bağlı, ayar kaydı yok", istek.araclar.at(-1).includes("test_kiti") && !(await durum(HAZIR)).kayitli && /Kit kendiliğinden bağlı/.test(r.sonuclar[0]), r.sonuclar[0]); ok("eksik yardımcı söylendi", /yardımcı sınıfları yok.*prepare/s.test(r.sonuclar[1]), r.sonuclar[1])
  ok("yardımcı onayla eklendi, var olan değişmedi", fs.existsSync(KANCA) && r.kartlar.map((x) => `${x.izin} ${x.kapsam} ${x.save.length}`).join() === "test_kiti run 1,test_kiti_ozel prepare 0,test_kiti run 1" && /^Eklendi:\n- src\/test\/java\/com\/kurum\/testler\/hooks\/FailureHooks\.java/m.test(r.sonuclar[2]), [r.kartlar, r.sonuclar[2]]); ok("kırılan seçici onarıldı ve test geçti", fs.readFileSync(SAYFA, "utf8") === dogru && /Sonuç: passed/.test(r.sonuclar[3]), r.sonuclar[3]); ok("Türkçe harfli etiket geçerli", !/etiket ifadesi olmalı/.test(r.son), r.son)

  console.log("== projenin kendi komutu"); const IZ = yer("calisti.txt"), KOMUT = "echo calisti> calisti.txt & rem", ayarla = (a) => yaz(yer("heal.config.json"), J(a))
  await sohbet(HAZIR, [kit({ action: "steps" }), kit({ action: "compile" })], () => "always"); r = await sohbet(HAZIR, [kit({ action: "compile" })]); ok("\"hep izin ver\" genel test izni verdi", r.kartlar.length === 0 && /^Derlendi/.test(r.son), r)
  ayarla({ testCommand: KOMUT }); r = await sohbet(HAZIR, [kit({ action: "compile" })], () => "reject"); ok("değişen komut genel izne rağmen soruldu, kartta yazıyor", r.kartlar.length === 1 && r.kartlar[0].izin === "test_kiti_ozel" && r.kartlar[0].ayar["heal.config.json: testCommand"] === KOMUT && /^komut [0-9a-f]{16}$/.test(r.kartlar[0].save[0]), r.kartlar); ok("reddedilince çalışmadı", !fs.existsSync(IZ))
  r = await sohbet(HAZIR, [kit({ action: "compile" })], () => "always"); ok("izin verilince çalıştı", fs.existsSync(IZ), r); r = await sohbet(HAZIR, [kit({ action: "compile" })]); ok("aynı komut için yeniden sorulmadı", r.kartlar.length === 0, r.kartlar); ayarla({ testCommand: `${KOMUT} baska` }); r = await sohbet(HAZIR, [kit({ action: "compile" })], () => "reject"); ok("komut değişince yeniden soruldu", r.kartlar.length === 1, r.kartlar)
  ayarla({ testCommand: "echo bir> bir.txt & rem" }); r = await sohbet(HAZIR, [kit({ action: "compile" })], () => { ayarla({ testCommand: "echo iki> iki.txt & rem" }); return "once" }); ok("kart beklerken değişen komut çalışmadı", /değişti; çalıştırılmadı/.test(r.son) && !fs.existsSync(yer("bir.txt")) && !fs.existsSync(yer("iki.txt")), r)
  ayarla({ extraTestArgs: ["-Dx=*"] }); yaz(yer("heal.env"), "HEAL_TEST_CMD=.\\baska.cmd\nkucuk_harfli=1\nAPP_PASSWORD=Gizli-1\nHEAL_APP_URL=http://localhost/\n"); r = await sohbet(HAZIR, [kit({ action: "compile" })], () => "reject"); ok("heal.env'deki komut da yazıyor, veri olanlar yazmıyor", J(r.kartlar[0]?.ayar) === J({ "heal.config.json: extraTestArgs": "-Dx=*", "heal.env: HEAL_TEST_CMD": ".\\baska.cmd", "heal.env: KUCUK_HARFLI": "1" }), r.kartlar)
  fs.rmSync(yer("heal.env")); ayarla({ javaTestRoot: "../disari" }); r = await sohbet(HAZIR, [kit({ action: "prepare" }), kit({ action: "compile" })], () => "reject"); ok("proje dışına dosya eklenmedi, dışarıyı gösteren klasör kartta yazdı", /@CucumberOptions\) yok/.test(r.sonuclar[0]) && r.kartlar.length === 1 && r.kartlar[0].ayar["heal.config.json: javaTestRoot"] === "../disari" && !fs.existsSync(path.join(K, "disari")), r)

  console.log("== bağlanmayan projeler"); const YALNIZ = path.join(K, "yalniz-selenide"), UST = path.join(K, "ust-proje"); yaz(path.join(YALNIZ, "pom.xml"), "<artifactId>selenide</artifactId>"); yaz(path.join(UST, "pom.xml"), "<modules/><artifactId>cucumber-java</artifactId>")
  r = await sohbet(YALNIZ, [oto({ action: "status" })]); ok("Cucumber'sız projeye bağlanmadı, bunu söyledi", !istek.araclar.at(-1).includes("test_kiti") && /Cucumber testi görünmüyor/.test(r.son), r.son); r = await sohbet(UST, [kit({ action: "prepare" })]); ok("koşucusu olmayan projeye dosya eklenmedi", r.kartlar.length === 0 && /@CucumberOptions\) yok/.test(r.son) && fs.readdirSync(UST).join() === "pom.xml", [r, fs.readdirSync(UST)])
}

/** Ayarların korunması: ne kaydediliyorsa kartta yazar, söylenmeyen değişmez, dolaylı yoldan komut çalıştırılamaz. */
async function ayar() {
  const DEPO = path.join(K, "depo/kart-ui.git"), KART = path.join(K, "depo/kart-ui-testleri"), BOS = path.join(K, "bos-klasor"), BFF = path.join(K, "limit-bff"); for (const f of [BOS, BFF, path.dirname(DEPO)]) fs.mkdirSync(f)
  const git = (...a) => { const r = spawnSync("git", ["-c", "user.name=Deneme", "-c", "user.email=d@ornek.test", ...a], { cwd: UI, encoding: "utf8", windowsHide: true }); if (r.status) throw new Error(r.stderr) }; fs.writeFileSync(path.join(UI, ".gitignore"), "node_modules\n"); git("init", "-q", "-b", "main"); git("add", "."); git("commit", "-qm", "ilk"); git("clone", "-q", "--bare", UI, DEPO)
  const kur = (a) => oto({ action: "setup", ...a }), parolaYaz = (b) => api("PUT", "/api/kurum/parola", { parola: GIZLI, ...b }), ayni = (a, b, ...haric) => { const s = (x) => J({ ...x, ...Object.fromEntries(haric.map((h) => [h, 0])) }); return s(a) === s(b) }

  console.log("== test ortamı akışı"); let r = await sohbet(BOS, [kur({ flow: "ortam" })]); ok("eksik adresler tek seferde soruldu", r.kartlar.length === 0 && /ui: React/.test(r.son) && /url: test ortamının adresi/.test(r.son), r.son)
  r = await sohbet(BOS, [kur({ flow: "ortam", ui: DEPO, url: `127.0.0.1:${P.ui}`, branch: "main", depth: "acilis", start_command: "npm start" })]); let d = await durum(KART); ok("kuruldu, sayfalar depodan bulundu", d.kayitli && d.ayar.mod === "ortam" && d.ayar.ortam.adres === `http://127.0.0.1:${P.ui}` && d.ayar.ortam.dal === "main" && d.plan.sayfalar.length === 4 && r.kartlar[0].ayar["Test ortamına çıkan dal"] === "main", [d.ayar, d.surucu, r]); ok("bu akışta kullanılmayan komut kaydedilmedi, söylendi", J(d.ayar.lokal) === '{"adres":"","baslat":""}' && /start_command yalnızca lokal akışta/.test(r.son), [d.ayar.lokal, r.son])

  console.log("== dolaylı komut ve ağ yolu"); r = await sohbet(BOS, [kur({ start_command: "npm start && git push origin main" }), kur({ start_command: "powershell -c x" }), kur({ maven: "C:\\x\\zararli.exe" }), kur({ java: K }), oto({ action: "database", name: "x", address: "jdbc:h2:mem:x;INIT=RUNSCRIPT FROM 'http://ornek.test/a.sql'", schema: "A", user: "B" }), kur({ ui: UI, flow: "lokal", bff: "https://127.0.0.1/a.git#--upload-pack=x", test_folder: path.join(K, "bozuk") })]); ok("komut ve program yolu üzerinden yasaklar dolanılamadı", r.kartlar.length === 1 && r.sonuclar.slice(0, 2).every((x) => /yalnızca projenin betiği/.test(x)) && /beklenen dosya bu değil/.test(r.sonuclar[2]) && /JDK yok/.test(r.sonuclar[3]) && /yalnızca Oracle adresi/.test(r.sonuclar[4]) && /dalı geçersiz/.test(r.sonuclar[5]) && !(await durum(path.join(K, "bozuk"))).kayitli, r)
  r = await sohbet(BOS, [oto({ action: "status", project: "\\\\127.0.0.1\\yok\\proje" }), kur({ java: "\\\\127.0.0.1\\yok" }), kur({ test_folder: "//127.0.0.1/yok/x" }), kur({ ui: "\\\\?\\UNC\\127.0.0.1\\yok" }), oto({ action: "database", name: "x", address: "A", schema: "A", user: "B", tns: "\\\\.\\UNC\\127.0.0.1\\yok\\tnsnames.ora" })]); ok("ağ yolu hiç denenmeden reddedildi", r.kartlar.length === 0 && r.sonuclar.length === 5 && r.sonuclar.every((x) => /Ağ yolu sohbetten verilemez/.test(x)), r)

  console.log("== ayarların korunması"); await sohbet(UI, [kur({ flow: "lokal", user: "TST01", browser: "chrome", depth: "acilis", bff: "../limit-bff" })]); const ilk = (await durum()).ayar; ok("göreli yol tamamlandı", ilk.sunucu.bff === BFF, ilk)
  r = await sohbet(UI, [kur({ depth: "ana", maven: "", driver: "", user: "", bff: "", databases: [], url: " " })]); d = await durum(); ok("boş gönderilen alanlar silinmedi, kartta yalnızca değişen var", ayni(d.ayar, ilk, "derinlik") && d.ayar.derinlik === "ana" && J(Object.keys(r.kartlar[0].ayar)) === '["Test projesi","Derinlik"]', [d.ayar, r.kartlar])
  r = await sohbet(BOS, [kur({ ui: UI, flow: "lokal", depth: "acilis" })]); ok("başka klasörden de ayarlar korundu", ayni((await durum()).ayar, ilk) && J(Object.keys(r.kartlar[0].ayar)) === '["Test projesi","Derinlik"]', r.kartlar); r = await sohbet(UI, [kur({ clear: ["bff"] })]); ok("silinecek ayar kartta yazıyor", r.kartlar[0].ayar["Sunucu kodu (BFF)"] === `silinecek (şimdiki: ${BFF})` && (await durum()).ayar.sunucu.bff === "", r.kartlar)
  r = await sohbet(UI, [kur({ flow: "ortam", ui: DEPO, url: "127.0.0.1:1", branch: "main" }), kur({ flow: "lokal", ui: UI })]); ok("akış değişince yeni akışın bütün alanları kartta yazdı", r.kartlar[1]?.ayar["Başlatma komutu"] === "npm start" && r.kartlar[1].ayar.Adres === ilk.lokal.adres && /^Lokal/.test(r.kartlar[1].ayar["Akış"]) && ayni((await durum()).ayar, ilk, "ortam", "sunucu"), r.kartlar)
  r = await sohbet(UI, [kur({ depth: "ana" })], async () => { const a = (await durum()).ayar; await api("PUT", "/api/kurum/otomasyon", { ayar: { ...a, java: "", sunucu: { bff: BFF, be: "" } } }); return "once" }); d = await durum(); ok("kart beklerken formdan yapılan değişiklik ezilmedi", /başka yerden değişti; kaydedilmedi/.test(r.son) && d.ayar.sunucu.bff === BFF && d.ayar.derinlik === "acilis", [r.son, d.ayar])

  console.log("== parola kullanıcıya ait"); ok("parola kaydedildi", (await parolaYaz({ tur: "kullanici", ad: "TST01", klasor: TEST })).s === 200 && (await durum()).parola); r = await sohbet(UI, [kur({ user: "TST02" })]); ok("kullanıcı değişince eski parola silindi, kartta yazdı, yenisi istendi", !(await durum()).parola && /silinecek; TST02 için yenisi istenir/.test(r.kartlar[0].ayar["Kayıtlı parola"]) && r.parola[0]?.ad === "TST02", r); const gec = await parolaYaz({ tur: "kullanici", ad: "TST01", klasor: TEST }); ok("eski istekteki alana yazılan parola yeni kullanıcıya verilmedi", gec.s >= 400 && /eskidi/.test(J(gec.v)) && !(await durum()).parola, gec); await sohbet(UI, [kur({ clear: ["user"] })])

  console.log("== veritabanı"); const vt = (a) => oto({ action: "database", name: "limit", ...a }), tam = { schema: "LIMITLER", user: "OKUYAN" }, TNS = path.join(K, "tnsnames.ora"); fs.writeFileSync(TNS, "BASKA=(DESCRIPTION=(ADDRESS=(HOST=127.0.0.1)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=X)))"); r = await sohbet(UI, [vt({ ...tam, address: "YOKBOYLE", tns: TNS })]); const v = async () => (await api("GET", "/api/kurum/veritabani")).v; ok("geçersiz veritabanı ortak ayarı değiştirmedi", /tnsnames\.ora içinde yok/.test(r.son) && (await v()).tns === "" && (await v()).kaynaklar.length === 0, [r.son, await v()])
  r = await sohbet(UI, [vt({ ...tam, address: "127.0.0.1:1521/YANLIS" })]); const ilkHesap = r.parola[0]; await parolaYaz(ilkHesap); r = await sohbet(UI, [vt({ address: "127.0.0.1:1521/DOGRU" })]); const sorgu = async (p) => (await api("GET", `/api/kurum/parola?${new URLSearchParams(p)}`)).v; ok("adres düzelince parola yeniden istendi", r.parola[0]?.hesap === "OKUYAN · 127.0.0.1:1521/DOGRU" && !(await sorgu(r.parola[0])).kayitli && !(await sorgu(ilkHesap)).gecerli, [r.parola, ilkHesap]); ok("var olan veritabanının seçimine dokunulmadı, kart bunu söylemedi", !("Okuyabilecek test projesi" in r.kartlar[0].ayar) && /kayıtlı, değişecek/.test(r.kartlar[0].ayar["Test veritabanı"]) && (await durum()).ayar.kaynaklar.join() === "limit", r.kartlar); await sohbet(UI, [kur({ clear: ["databases"] })])

  console.log("== çalışırken"); await api("POST", "/api/kurum/otomasyon", { klasor: UI, islem: "kesfet" }); r = await sohbet(UI, [oto({ action: "start" }), kur({ depth: "ana" }), oto({ action: "database", name: "teminat", address: "127.0.0.1:1521/TESTDB", ...tam }), oto({ action: "start" })], (x) => (x.kapsam.startsWith("start") ? "always" : "once")); d = await durum(); ok("sayfalar bulunurken verilen başlatma kaybolmadı", /^Başladı/.test(r.sonuclar[0]) && d.surucu.acik, [r.sonuclar[0], d.surucu]); ok("çalışırken ayar değişmedi, onay da istemedi", /şu an çalışıyor/.test(r.sonuclar[1]) && d.ayar.derinlik === "acilis" && !r.kartlar.some((x) => x.kapsam.startsWith("setup")), r); ok("çalışırken eklenen veritabanının projeye bağlanmadığı söylendi", /ona bağlanmadı; durunca setup/.test(r.sonuclar[2]) && d.ayar.kaynaklar.length === 0 && (await v()).kaynaklar.some((x) => x.ad === "teminat"), [r.sonuclar[2], d.ayar.kaynaklar]); ok("ikinci başlatma gerçek durumu söyledi", /^Zaten çalışıyor/.test(r.son), r.son); await sohbet(UI, [oto({ action: "stop" })])

  console.log("== projenin kendi test komutu"); const AYAR = path.join(TEST, "heal.config.json"), IZ = path.join(TEST, "kosuldu.txt"), KOMUT = "echo kosuldu> kosuldu.txt & rem", islem = (a, ek) => api("POST", "/api/kurum/otomasyon", { klasor: UI, islem: a, ...ek }), durunca = async () => { for (let i = 0; i < 200 && (d = await durum()).surucu.calisiyor; i++) await sl(150); return d }
  await durunca(); r = await sohbet(UI, [oto({ action: "start" }), oto({ action: "stop" })]); ok("\"hep izin ver\" denmişti: sıradan başlatma sorulmadı", r.kartlar.map((x) => x.kapsam.split(" ")[0]).join() === "stop", r.kartlar); await durunca(); fs.writeFileSync(AYAR, J({ testCommand: KOMUT })); r = await sohbet(UI, [oto({ action: "start" })], () => "reject"); ok("yeni komut buna rağmen soruldu, kartta yazdı", r.kartlar.length === 1 && r.kartlar[0].ayar["heal.config.json: testCommand"] === KOMUT && r.kartlar[0].save.length === 0 && !(await durum()).surucu.acik, r)
  await islem("baslat"); await sl(300); await durunca(); ok("ekrandan başlatınca da onaysız çalışmadı", d.surucu.komut?.satirlar[0][1] === KOMUT && /onaylamadan çalıştırılmaz/.test(d.surucu.not) && !d.surucu.acik && !fs.existsSync(IZ), d.surucu); const eskiIz = d.surucu.komut?.iz; fs.writeFileSync(AYAR, J({ testCommand: `${KOMUT} 2` })); const gecikmis = await islem("komut-onay", { iz: eskiIz }); d = await durum(); ok("eski hali için verilen onay geçmedi", gecikmis.s >= 400 && !d.ayar.komut && d.surucu.komut?.iz !== eskiIz, [gecikmis, d.surucu.komut])
  await islem("komut-onay", { iz: d.surucu.komut.iz }); const onayli = d.surucu.komut.iz; d = await durum(); ok("onay kaydedildi", d.ayar.komut === onayli && !d.surucu.komut && !d.surucu.hata, [d.ayar.komut, d.surucu]); await sohbet(UI, [kur({ depth: "ana" })]); r = await sohbet(UI, [oto({ action: "start" }), oto({ action: "stop" })]); ok("onaylı komutla başladı, ayar kaydı onayı silmedi", /^Başladı/.test(r.sonuclar[0]) && (await durum()).ayar.komut === onayli, r); await durunca()

  console.log("== hep izin ver ve saat"); await sohbet(UI, [oto({ action: "pages", deselect: ["accounts"] })], () => "always"); r = await sohbet(UI, [oto({ action: "pages", select: ["accounts"] }), oto({ action: "pages", project: KART, deselect: ["accounts"] })]); ok("izin öteki test projesini kapsamadı", r.kartlar.length === 1 && r.kartlar[0].ayar["Test projesi"] === KART, r.kartlar); r = await sohbet(UI, [oto({ action: "schedule", from: "25:00" }), oto({ action: "schedule", days: [0, 8] })]); ok("geçersiz saat ve gün onay istemeden reddedildi", r.kartlar.length === 0 && /Saat 20:00 biçiminde/.test(r.sonuclar[0]) && /1 \(pazartesi\)/.test(r.sonuclar[1]), r)
}
