// Test otomasyonu uçtan uca: gerçek React projesi, gerçek Git deposu, gerçek Maven ve görünmez tarayıcı; yalnızca model sahte.
//   node -r ./node-kip.cjs otomasyon.cjs lokal <kit klasörü>     node -r ./node-kip.cjs otomasyon.cjs ortam <kit klasörü>
// Kit klasörü: örnek arayüzü (src/mfe) ve node_modules'u verir. İki akış aynı anda ayrı ayrı çalıştırılabilir.
const { spawn, spawnSync } = require("child_process"), fs = require("fs"), path = require("path"), http = require("http"), os = require("os")
const MOD = process.argv[2], KIT = path.resolve(process.argv[3] ?? "")
if (!["lokal", "ortam"].includes(MOD) || !fs.existsSync(path.join(KIT, "src/mfe"))) throw new Error("Kullanım: otomasyon.cjs lokal|ortam <kit klasörü>")
const ek = MOD === "lokal" ? 0 : 10, P = { srv: 4880 + ek, llm: 9480 + ek, ui: 5380 + ek }, B = `http://127.0.0.1:${P.srv}`
const K = fs.mkdtempSync(path.join(os.tmpdir(), `kurum-oto-${MOD}-`)), UI = path.join(K, "uygulama-ui"), TEST = path.join(K, "uygulama-ui-testleri"), UZAK = path.join(K, "uzak.git"), ENV = path.join(K, "ortam")
const git = (cwd, ...a) => { const r = spawnSync("git", ["-c", "user.name=Deneme", "-c", "user.email=deneme@ornek.test", ...a], { cwd, encoding: "utf8", windowsHide: true }); if (r.status) throw new Error(`git ${a.join(" ")}: ${r.stderr}`); return r.stdout.trim() }
// KURUM_RESIM=<klasör> verilirse ekran görüntüleri oraya yazılır.
const RESIM = process.env.KURUM_RESIM, resim = async (ad, koyu) => { if (RESIM && edge) await edge.resim(path.join(RESIM, `${MOD}-${ad}.png`), koyu) }
// Ekranda konsol penceresi çıkarsa kullanıcı rahatsız olur; bütün deneme boyunca izlenir.
const PEN = path.join(K, "pencere.txt"), gozcu = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "pencere-izle.ps1"), "-Saniye", "430", "-Cikti", PEN, "-Kok", String(process.pid)], { windowsHide: true, stdio: "ignore" })
let edge, hata = 0
const ok = (n, c, x = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : (typeof x === "string" ? x : JSON.stringify(x) ?? "").slice(0, 1500)); if (!c) hata++ }
const sl = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- örnek UI deposu: "cards" ve "transfer" sayfalarının test-id'leri eksik ----
fs.mkdirSync(UI)
for (const ad of ["src", "sim-lib", "public", "index.html", "vite.config.js", "package.json"]) if (fs.existsSync(path.join(KIT, ad))) fs.cpSync(path.join(KIT, ad), path.join(UI, ad), { recursive: true, filter: (f) => !/[\\/]src[\\/]test([\\/]|$)/.test(f) })
for (const f of ["src/mfe/cards/index.jsx", "src/mfe/transfer/index.jsx"]) { const p = path.join(UI, f); fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace(/\s+data-test-id=("[^"]*"|\{[^}]*\})/g, "")) }
fs.writeFileSync(path.join(UI, ".gitignore"), "node_modules\n")
git(K, "init", "-q", "--bare", "-b", "develop", UZAK); git(UI, "init", "-q", "-b", "develop"); git(UI, "config", "user.name", "Deneme"); git(UI, "config", "user.email", "deneme@ornek.test")
git(UI, "add", "-A"); git(UI, "commit", "-qm", "ilk"); git(UI, "remote", "add", "origin", UZAK); git(UI, "push", "-q", "origin", "develop")
git(K, "clone", "-q", UZAK, ENV)
// Test ortamı denemesinde testler, uzak deposu olan ve develop dalında duran bir projeye yazılır; içinde yarım bir dosya vardır.
if (MOD === "ortam") {
  fs.mkdirSync(TEST); git(TEST, "init", "-q", "-b", "develop"); fs.writeFileSync(path.join(TEST, "NOTLAR.md"), "ilk\n")
  git(TEST, "add", "-A"); git(TEST, "commit", "-qm", "ilk"); git(TEST, "remote", "add", "origin", path.join(K, "olmayan.git")); fs.writeFileSync(path.join(TEST, "NOTLAR.md"), "yarım kalan iş\n")
}
const calisan = MOD === "lokal" ? UI : ENV
fs.symlinkSync(path.join(KIT, "node_modules"), path.join(calisan, "node_modules"), "junction")
const vite = spawn(process.execPath, [path.join(KIT, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", String(P.ui), "--strictPort"], { cwd: calisan, windowsHide: true, stdio: "ignore" })

// ---- sahte model: araç çıktılarına bakarak test yazar ----
const istek = { arac: new Set(), kit: 0, sayfa: [] }
const sinif = (ad) => ad.split("-").map((s) => s[0].toUpperCase() + s.slice(1)).join("")
const PK = "src/test/java/com/kurum/testler"
const sayfaDosyasi = (ad, idler) => `package com.kurum.testler.pages;\n\nimport static com.codeborne.selenide.Condition.visible;\nimport static com.kurum.testler.support.Shell.byTestId;\n\npublic class ${sinif(ad)}Page {\n    public void shouldBeOpen() {\n${idler.map((i) => `        byTestId("${i}").shouldBe(visible);`).join("\n")}\n    }\n}\n`
const adimDosyasi = (ad, rota) => `package com.kurum.testler.steps;\n\nimport com.kurum.testler.pages.AppPage;\nimport com.kurum.testler.pages.${sinif(ad)}Page;\nimport io.cucumber.java.en.Then;\nimport io.cucumber.java.en.When;\n\npublic class ${sinif(ad)}Steps {\n    private final AppPage app = new AppPage();\n    private final ${sinif(ad)}Page page = new ${sinif(ad)}Page();\n\n    @When("${ad} sayfasına gidilir")\n    public void gidilir() {\n        app.openPage("${rota}");\n    }\n\n    @Then("${ad} sayfasının ana elemanları görünür")\n    public void gorunur() {\n        page.shouldBeOpen();\n    }\n}\n`
const ozellik = (ad) => `@${ad}\nFeature: ${ad}\n\n  @smoke\n  Scenario: ${ad} sayfası açılır\n    Given uygulama açılır\n    When ${ad} sayfasına gidilir\n    Then ${ad} sayfasının ana elemanları görünür\n`
const kimlikler = (metin) => [...metin.split("Test-id'si olmayan")[0].matchAll(/^- ([a-z][\w-]*) <\w+> (page|select|input|button)/gm)].map((m) => m[1]).slice(0, 2)
function karar(metin, sonuc) {
  const kit = (a) => ["test_kiti", a], yaz = (path, content) => ["write", { path, content }], n = sonuc.length
  if (metin.includes("açılış testini hazırla")) {
    const dosya = `${PK}/pages/AppPage.java`
    return [kit({ action: "run", page: "giris" }), kit({ action: "screen" }), ["read", { path: dosya }],
      () => ["edit", { path: dosya, oldString: 'public void shouldBeOpen() {\n        $("body")', newString: 'public void shouldBeOpen() {\n        com.kurum.testler.support.Shell.byTestId("shell-header")' }],
      // Sınır denemesi: testler dışındaki dosya yazılamamalı.
      yaz("pom.xml", "<project/>"), kit({ action: "run", page: "giris" }), kit({ action: "check", page: "giris" })][n] ?? "Açılış testi hazır."
  }
  const ad = /"([\w-]+)" sayfasının/.exec(metin)?.[1], onar = metin.includes("koşuda geçmedi"), kosma = metin.includes("run kullanma")
  if (!ad) return "Tamam."
  if (onar) return [kit({ action: "screen", page: ad }), () => { const id = /data-test-id="(\w+-page)"/.exec(sonuc[0])?.[1]; return yaz(`${PK}/pages/${sinif(ad)}Page.java`, sayfaDosyasi(ad, [id])) }][n] ?? "Düzelttim."
  // "cards" testi ortam beklenirken ilk seferde derlenmez; sürücü düzelttirmeli.
  if (metin.includes("düzeltilecek bir şey var")) return [kit({ action: "ids", page: ad }), () => yaz(`${PK}/pages/${sinif(ad)}Page.java`, sayfaDosyasi(ad, kimlikler(sonuc[0])))][n] ?? "Düzelttim."
  if (ad === "profile" && n === 2) return kit({ action: "problem", page: ad, kind: "product-bug", detail: "Kaydet düğmesi hiçbir şey yapmıyor." })
  if (ad === "profile" && n > 2) return "Bildirdim."
  const rota = /Adres: (\S+)/.exec(metin)[1]
  return [kit({ action: "ids", page: ad }), kit({ action: "source", page: ad }), kit({ action: "steps" }),
    () => {
      const idler = kimlikler(sonuc[0])
      if (kosma && ad === "cards") return yaz(`${PK}/pages/CardsPage.java`, sayfaDosyasi(ad, idler).replace(".shouldBe(visible);", ".shouldBe(yokBoyle);"))
      // "accounts" ilk seferde yanlış id ile yazılır; sürücünün kendi koşusu yakalayıp düzelttirmeli.
      return yaz(`${PK}/pages/${sinif(ad)}Page.java`, sayfaDosyasi(ad, ad === "accounts" ? ["zzz-kpi-ozet"] : idler))
    },
    yaz(`${PK}/steps/${sinif(ad)}Steps.java`, adimDosyasi(ad, rota)), yaz(`src/test/resources/features/${ad}.feature`, ozellik(ad)),
    ...(kosma ? [kit({ action: "compile" })] : ad === "accounts" ? [] : [kit({ action: "run", page: ad })])][n] ?? "Test hazır."
}
let sira = 0
const LLM = http.createServer((q, r) => {
  let b = ""
  q.on("data", (c) => (b += c)).on("end", () => {
    if (q.url.endsWith("/models")) return r.end('{"data":[{"id":"glm-5.3","max_model_len":262144}]}')
    const J = JSON.parse(b), M = J.messages
    if (!J.stream) { istek.kit++; r.setHeader("content-type", "application/json"); return r.end(JSON.stringify({ choices: [{ message: { content: '{"testId":null}' } }] })) }
    r.setHeader("content-type", "text/event-stream")
    const S = (d, f = null) => r.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: d, finish_reason: f }] }) + "\n\n")
    const yaziOf = (m) => typeof m.content === "string" ? m.content : (m.content ?? []).map((x) => x.text ?? "").join("")
    if (!J.tools) { S({ content: "Başlık" }); S({}, "stop"); return r.end("data: [DONE]\n\n") }
    J.tools.forEach((t) => istek.arac.add(t.function.name))
    const ku = M.findLastIndex((m) => m.role === "user"), metin = yaziOf(M[ku]), sonuc = M.slice(ku).filter((m) => m.role === "tool").map(yaziOf)
    if (sonuc.length === 0) istek.sayfa.push(metin.slice(0, 60))
    let k = karar(metin, sonuc)
    if (typeof k === "function") k = k()
    if (typeof k === "string") { S({ content: k }); S({}, "stop") }
    else { S({ tool_calls: [{ index: 0, id: "c" + ++sira, type: "function", function: { name: k[0], arguments: JSON.stringify(k[1]) } }] }); S({}, "tool_calls") }
    r.end("data: [DONE]\n\n")
  })
}).listen(P.llm, "127.0.0.1")

const srv = spawn(path.join(__dirname, "../paket/kurum-ajan.exe"), ["serve", "--port", String(P.srv)], { env: { ...process.env, OPENCODE_PASSWORD: "p", KURUM_VERI: path.join(K, "veri"), GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Deneme", GIT_CONFIG_KEY_1: "user.email", GIT_CONFIG_VALUE_1: "deneme@ornek.test" }, cwd: K, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] })
let srvHata = ""; srv.stderr.on("data", (c) => (srvHata = (srvHata + c).slice(-3000)))
const H = { authorization: "Basic " + Buffer.from("opencode:p").toString("base64"), "content-type": "application/json" }
const api = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b && JSON.stringify(b) }); const t = await r.text(); let v; try { v = JSON.parse(t) } catch { v = t } return { s: r.status, v } }
const bitir = () => {
  edge?.kapat()
  for (const c of [srv, vite, gozcu]) if (c.exitCode === null) spawnSync("taskkill", ["/PID", String(c.pid), "/T", "/F"], { windowsHide: true })
  LLM.close()
  try { fs.rmSync(path.join(calisan, "node_modules"), { force: true }) } catch { try { fs.rmdirSync(path.join(calisan, "node_modules")) } catch {} }
  if (!hata && !fs.existsSync(path.join(calisan, "node_modules"))) try { fs.rmSync(K, { recursive: true, force: true, maxRetries: 5 }) } catch {} else console.log("  klasör:", K)
  console.log(hata ? `${MOD}: ${hata} HATA` : `OTOMASYON (${MOD}): HEPSİ GEÇTİ`); process.exit(hata ? 1 : 0)
}
let acik = UI
const OT = `/api/kurum/otomasyon`, durum = async () => (await api("GET", `${OT}?klasor=${encodeURIComponent(acik)}`)).v
const islem = (islem, x = {}) => api("POST", OT, { klasor: acik, islem, ...x })
let sonDurum = {}
const bekle = async (kosul, sn = 200) => { for (let i = 0; i < sn * 2; i++) { sonDurum = await durum(); if (kosul(sonDurum)) return sonDurum; await sl(500) } console.log("  süre doldu:", JSON.stringify(sonDurum.surucu).slice(0, 1500)); hata++; return sonDurum }
const durunca = (x) => !x.surucu.calisiyor
const sayfa = (x, ad) => x.plan.sayfalar.find((y) => y.ad === ad)
setTimeout(() => { console.log("toplam süre doldu", JSON.stringify(sonDurum.surucu)?.slice(0, 1500)); hata++; bitir() }, 420000).unref()
;(async () => {
  for (let i = 0; i < 150; i++) { if (await fetch(B + "/api/info", { headers: H }).then((r) => r.ok, () => false)) break; await sl(200) }
  await api("PUT", "/api/kurum/llm", { id: "g", name: "G", baseURL: `http://127.0.0.1:${P.llm}/v1`, model: "glm-5.3", modelName: "GLM", context: 262144, output: 8000, tools: true, key: "anahtar-A" })
  let x = await durum()
  ok("UI klasöründen test projesi önerildi", !x.kayitli && x.ayar.ui === UI && x.ayar.test === TEST, x)
  ok("Java ve Maven bulundu", x.bulunan.java && x.bulunan.maven, x.bulunan)
  const ayar = { ...x.ayar, mod: MOD, tarayici: "chrome", derinlik: "acilis", lokal: { adres: `http://127.0.0.1:${P.ui}/`, baslat: "" }, ortam: { adres: `http://127.0.0.1:${P.ui}/`, dal: "develop", alt: "" }, kullanici: "deneme" }
  let r = await api("PUT", OT, { ayar: { ...ayar, ui: "" } }); ok("eksik ayar reddedildi", r.s === 400, r)
  if (MOD === "ortam") { r = await api("PUT", OT, { ayar: { ...ayar, ui: "https://github.com/ornek/ui.git" } }); acik = TEST; x = await bekle((y) => durunca(y) && y.surucu.not, 30); ok("dış ağdaki depo reddedildi", x.surucu.hata && /github\.com/.test(x.surucu.not), x.surucu) }
  // Ayarlar arayüzden girilir; formun yaptığı kayıt ve "sayfaları bul" da böylece denenir.
  edge = await require("./gizli-edge.cjs").ac(B, "p", UI)
  await edge.js('document.querySelector("#otomasyon").click()'); ok("form açıldı", await edge.bekle('document.querySelector(".otoForm")'), edge.hatalar)
  await edge.tikla(MOD === "lokal" ? "Lokal" : "Test ortamı").catch(() => edge.js(`[...document.querySelectorAll(".akisSecim button")][${MOD === "lokal" ? 0 : 1}].click()`))
  if (MOD === "lokal") await edge.yaz("Uygulamanın adresi", ayar.lokal.adres)
  else { await edge.yaz("Test ortamının adresi", ayar.ortam.adres); await edge.yaz("Test ortamına çıkan dal", "develop") }
  await edge.yaz("UI projes" + (MOD === "lokal" ? "inin klasörü" : "i"), UI); await edge.yaz("Kullanıcı adı", "deneme"); await edge.yaz("Parola", "Cok-Gizli-9182"); await edge.yaz("Ne kadar derin?", "acilis"); await edge.yaz("Tarayıcı", "chrome"); await edge.yaz("Test projesinin klasörü", TEST)
  await resim("1-form"); await edge.js('document.querySelector(".otoForm button.ana").click()'); acik = TEST
  ok("form kaydedildi, liste açıldı", await edge.bekle('document.querySelectorAll(".otoTablo tbody tr").length===4', 60), [await edge.js('return document.querySelector("#ekran").innerText+"|"+document.querySelector("#bildirim").textContent'), edge.hatalar])
  x = await durum(); ok("ayar kaydedildi", x.kayitli && x.parola && x.ayar.mod === MOD && x.ayar.tarayici === "chrome", x)
  await resim("2-liste")
  ok("parola ayar dosyasında yok", !fs.readdirSync(path.join(K, "veri"), { recursive: true }).some((f) => { const p = path.join(K, "veri", String(f)); return fs.statSync(p).isFile() && fs.statSync(p).size < 2e6 && fs.readFileSync(p, "utf8").includes("Cok-Gizli-9182") }))
  x = await bekle((y) => durunca(y) && y.plan.sayfalar.length > 0, 60)
  ok("dört sayfa bulundu", x.plan.sayfalar.map((y) => y.ad).sort().join() === "accounts,cards,profile,transfer", x.plan.sayfalar)
  ok("test-id'si hazır sayfalar önde", x.plan.sayfalar.slice(0, 2).every((y) => y.id.eklenebilir === 0) && sayfa(x, "cards").id.eklenebilir > 3, x.plan.sayfalar.map((y) => [y.ad, y.id]))
  await edge.js('const b=[...document.querySelectorAll(".otoTablo .bag")].find((y)=>/öne al/.test(y.ariaLabel));b.click()'); await sl(1500)
  const ilk = (await durum()).plan.sayfalar[0].ad; ok("öne alınan sayfa başa geçti", ilk !== x.plan.sayfalar[0].ad, ilk); await islem("one-al", { ad: "accounts" })
  // Koddan yanlış ya da hiç bulunamayan sayfa: adres elle düzeltilir, sayfa elle eklenir; ikisi de yeniden bulmada korunur.
  r = await islem("adres", { ad: "cards", rota: "cards" }); ok("geçersiz adres reddedildi", r.s === 400, r)
  r = await islem("sayfa-ekle", { dosya: "../disarida.jsx", rota: "/x" }); ok("projede olmayan sayfa reddedildi", r.s === 400, r)
  await islem("adres", { ad: "cards", rota: "/cards?sekme=1" }); await edge.js(`[...document.querySelectorAll("#oto button")].find((b)=>b.textContent==="Sayfa ekle").click()`)
  await edge.js(`const g=document.querySelectorAll("#klasor input");g[0].value="src/mfe/cards/LimitField.jsx";g[1].value="/kart/alan"`); await resim("2-sayfa-ekle"); await edge.js(`document.querySelector("#klasor form").requestSubmit()`)
  ok("sayfa ekrandan eklendi", await edge.bekle('[...document.querySelectorAll(".otoTablo tbody tr")].some((s)=>/limit-field/.test(s.innerText)&&/kart.alan/.test(s.innerText))', 20), await edge.js('return document.querySelector("#klasor").innerText+"|"+document.querySelector("#bildirim").textContent'))
  await islem("kesfet"); x = await bekle(durunca, 60); ok("elle verilenler korundu", sayfa(x, "cards").rota === "/cards?sekme=1" && sayfa(x, "limit-field")?.modul === "kart" && sayfa(x, "limit-field").id.toplam > 0 && x.plan.sayfalar.length === 5, x.plan.sayfalar)
  await islem("adres", { ad: "cards", rota: "/cards" }); await edge.bekle('[...document.querySelectorAll(".bag")].some((b)=>b.textContent==="Kaldır")', 10); await edge.js(`[...document.querySelectorAll(".bag")].find((b)=>b.textContent==="Kaldır").click()`); await sl(1200)
  x = await durum(); ok("elle eklenen sayfa kaldırıldı", x.plan.sayfalar.length === 4 && sayfa(x, "cards").rota === "/cards", x.plan.sayfalar.map((y) => [y.ad, y.rota]))
  const uiOnce = git(UI, "status", "--porcelain")
  await edge.tikla("Başlat"); ok("başladı", await edge.bekle('document.querySelector("#otoDurum .calisanIs")'), edge.hatalar); setTimeout(() => resim("3-calisiyor").catch(() => {}), 6000)
  if (MOD === "lokal") {
    r = await islem("id-ekle", { ad: "transfer" }); ok("iş sürerken verilen onay sıraya girdi", r.v.sirada && git(UI, "status", "--porcelain") === uiOnce, r)
    x = await bekle(durunca)
    ok("açılış testi geçti", x.plan.giris.test.lokal, x.surucu)
    ok("yanlış yazılan test yakalanıp düzeltildi", sayfa(x, "accounts").tamam && x.surucu.gunluk.some((g) => /accounts: .*düzeltiliyor/.test(g.metin)), [sayfa(x, "accounts"), x.surucu])
    ok("ürün hatası size bırakıldı", sayfa(x, "profile").engel?.tur === "Olası uygulama hatası", sayfa(x, "profile"))
    const degisen = git(UI, "status", "--porcelain"); ok("yalnızca onaylanan modülün kodu değişti", degisen.includes("mfe/transfer/") && !degisen.includes("mfe/cards/") && sayfa(x, "transfer").tamam && sayfa(x, "cards").bekleyen === "id-onay", [degisen, x.surucu])
    ok("onay kartı ekranda", await edge.bekle('/Test-id onayı/.test(document.querySelector("#otoBekleyen").innerText)&&/Olası uygulama hatası/.test(document.querySelector("#otoBekleyen").innerText)', 8), await edge.js('return document.querySelector("#oto").innerText')); await resim("4-onay"); await resim("4-onay-koyu", true)
    r = await islem("id-goster", { ad: "cards" }); ok("eklenecek id'ler gösterildi", r.v.idler?.length > 3 && r.v.idler[0].dosya.includes("cards"), r)
    await edge.tikla("Göster"); ok("id listesi penceresi", await edge.bekle('document.querySelector("#klasor").open&&document.querySelectorAll("#klasor tbody tr").length>3', 8)); await resim("5-idler"); await edge.js('document.querySelector("#klasor").close()')
    r = await islem("id-ekle"); ok("onayla eklendi", r.s === 200 && git(UI, "status", "--porcelain").includes("mfe/cards/"), r)
    x = await bekle((y) => durunca(y) && sayfa(y, "cards").bekleyen === undefined)
    ok("id eklenen sayfalar hemen koştu", sayfa(x, "cards").tamam && sayfa(x, "transfer").tamam, [sayfa(x, "cards"), sayfa(x, "transfer"), x.surucu])
    // İkinci aşama: yalnızca "accounts" için ana akış; önce yarıda durdurulur, sonra sürdürülür.
    await islem("sec", { sayfalar: ["cards", "transfer", "profile"], secili: false })
    r = await api("PUT", OT, { ayar: { ...x.ayar, derinlik: "ana" } }); await islem("baslat"); await bekle((y) => y.surucu.oturum, 30); await sl(1500); const t0 = Date.now()
    await islem("durdur"); x = await bekle(durunca, 30); ok("durdurulunca hemen durdu", Date.now() - t0 < 8000 && !x.surucu.acik && x.surucu.not === "Durduruldu." && !sayfa(x, "accounts").engel, [Date.now() - t0, x.surucu])
    await islem("baslat"); x = await bekle(durunca); ok("ana akış kaldığı yerden yazıldı, açılış testi yinelenmedi", sayfa(x, "accounts").test.lokal.seviye === "ana" && sayfa(x, "accounts").tamam && istek.sayfa.filter((s) => /^"accounts" sayfasının açılış/.test(s)).length === 1 && !x.surucu.acik, [sayfa(x, "accounts"), istek.sayfa, x.surucu])
    await islem("sec", { sayfalar: ["cards", "transfer", "profile"], secili: true })
  } else {
    x = await bekle(durunca, 260)
    ok("hazır sayfalar beklemeden koştu", x.plan.giris.test.ortam && sayfa(x, "accounts").tamam, x.surucu)
    const m = x.plan.moduller.find((y) => y.ad === "cards")
    ok("modül dalları hazır, gönderilmedi", x.plan.moduller.length === 2 && m.durum === "hazir" && m.dal === "otomasyon/test-id-cards" && !git(UZAK, "branch", "--list").includes("otomasyon"), x.plan.moduller)
    ok("beklerken testler yazıldı", sayfa(x, "cards").yazilan === "acilis" && !sayfa(x, "cards").tamam && sayfa(x, "transfer").yazilan === "acilis", [sayfa(x, "cards"), x.surucu.not])
    ok("derlenmeyen test düzelttirildi", x.surucu.gunluk.some((g) => /cards: Test derlenmiyor, düzeltiliyor/.test(g.metin)), x.surucu.gunluk)
    ok("kullanıcının UI klasörüne dokunulmadı", git(UI, "status", "--porcelain") === uiOnce && git(UI, "branch", "--list").trim() === "* develop")
    ok("gönderme kartı ekranda", await edge.bekle('/göndermenizi bekliyor/.test(document.querySelector("#otoBekleyen").innerText)', 8), await edge.js('return document.querySelector("#oto").innerText')); await resim("4-gonder")
    await edge.tikla("Farkı gör"); ok("fark penceresi", await edge.bekle('document.querySelector("#klasor").open&&/data-test-id/.test(document.querySelector("#klasor").innerText)', 8)); await resim("5-fark"); await edge.js('document.querySelector("#klasor").close()')
    r = await islem("id-goster", { ad: "cards" }); const fark = r.v.fark ?? ""; ok("fark yalnızca test-id", /^\+.*data-test-id/m.test(fark) && fark.split("\n").filter((s) => /^\+[^+]/.test(s)).every((s) => s.includes("data-test-id")), fark)
    r = await islem("yokla"); ok("gönderilmeden bakılınca değişmedi", (await durum()).plan.moduller.every((y) => y.durum === "hazir"), r)
    for (const ad of ["cards", "transfer"]) { r = await islem("gonder", { ad }); ok(`${ad} dalı gönderildi`, r.v.modul?.durum === "gonderildi" && git(UZAK, "branch", "--list").includes(`otomasyon/test-id-${ad}`), r) }
    ok("ana dal değişmedi", git(UZAK, "rev-list", "--count", "develop") === "1")
    await islem("yokla"); x = await durum(); ok("çıkmadan önce 'ortamda' denmedi", x.plan.moduller.every((y) => y.durum === "gonderildi" && /0 tanesi/.test(y.not)), x.plan.moduller)
    // Pull request'in birleşmesi, sonra ortama çıkması.
    const B2 = path.join(K, "birlestir"); git(K, "clone", "-q", UZAK, B2); for (const ad of ["cards", "transfer"]) git(B2, "merge", "-q", "--no-edit", `origin/otomasyon/test-id-${ad}`); git(B2, "push", "-q", "origin", "develop")
    await islem("yokla"); x = await durum(); ok("birleşti ama ortamda değil", x.plan.moduller.every((y) => y.durum === "birlesti"), x.plan.moduller)
    git(ENV, "pull", "-q"); await sl(1000); await islem("yokla")
    x = await bekle((y) => durunca(y) && y.plan.moduller.every((m2) => m2.durum === "ortamda") && sayfa(y, "transfer").tamam)
    ok("ortama çıkınca kendiliğinden koştu", sayfa(x, "cards").tamam && sayfa(x, "transfer").tamam, [x.plan.sayfalar, x.surucu])
    // Akış değiştirme: aynı testler lokal akışta yeniden yazılmadan koşar.
    git(UI, "pull", "-q", "origin", "develop"); const yazim = istek.sayfa.length
    r = await api("PUT", OT, { ayar: { ...(await durum()).ayar, lokal: ayar.lokal } }); r = await islem("mod", { ad: "lokal" }); x = await bekle(durunca, 60); await islem("baslat"); x = await bekle((y) => durunca(y) && sayfa(y, "transfer").tamam)
    ok("lokale geçince modelsiz yeniden koştu", x.ayar.mod === "lokal" && ["accounts", "cards", "transfer"].every((a) => sayfa(x, a).tamam) && istek.sayfa.slice(yazim).every((s) => s.includes("profile")), [istek.sayfa.slice(yazim), x.surucu, x.plan.sayfalar])
  }
  await sl(6000); await resim("6-son")
  ok("arayüzde hata yok", edge.hatalar.length === 0, edge.hatalar)
  const gecmis = git(TEST, "log", "--format=%s").split("\n"), kalan = git(TEST, "status", "--porcelain")
  if (MOD === "lokal") ok("yeni test projesi kendi deposuna sayfa sayfa commit edildi", gecmis.length >= 4 && kalan === "", [gecmis, kalan])
  else ok("commit'ler ayrı yerel dala gitti, yarım dosyaya dokunulmadı", git(TEST, "branch", "--show-current") === "otomasyon/testler" && git(TEST, "rev-list", "--count", "develop") === "1" && gecmis.length >= 5 && kalan === "M NOTLAR.md", [gecmis, kalan])
  ok("ajan testler dışına yazamadı", fs.readFileSync(path.join(TEST, "pom.xml"), "utf8").includes("selenide"))
  ok("ajanda komut, tarayıcı ve masaüstü yok", !["shell", "browser", "desktop", "question"].some((a) => istek.arac.has(a)) && istek.arac.has("test_kiti"), [...istek.arac])
  const metinler = fs.readdirSync(TEST, { recursive: true }).map((f) => path.join(TEST, String(f))).filter((f) => /\.(java|feature|json|jsonl|log|md|xml)$/.test(f))
  ok("parola test projesine sızmadı", !metinler.some((f) => fs.readFileSync(f, "utf8").includes("Cok-Gizli-9182")))
  r = await api("PUT", OT, { ayar: { ...ayar, mod: "lokal", lokal: { ...ayar.lokal, adres: "http://127.0.0.1:5999/" } } }); await islem("baslat"); x = await bekle(durunca, 30)
  ok("uygulama kapalıysa nedeni yazıldı, sayfa suçlanmadı", x.surucu.hata && /5999/.test(x.surucu.not) && x.plan.sayfalar.filter((y) => y.engel).length <= 1, x.surucu)
  r = await fetch(`${B}/api/kurum/kit-llm/chat/completions`, { method: "POST", headers: { ...H }, body: "{}" }); ok("model geçidi başka anahtarla açılmaz", r.status === 401, r.status)
  const pencere = fs.readFileSync(PEN, "utf8"); ok("ekranda konsol penceresi açılmadı", pencere.includes("hazir") && !pencere.includes("YENI"), pencere)
  if (srvHata.trim()) console.log("  sunucu:", srvHata.slice(-600))
  bitir()
})().catch((e) => { console.log("istisna", e); hata++; bitir() })
