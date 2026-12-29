// Test otomasyonunun iş tarafı, uçtan uca (yalnızca model sahte):
//   kural : test veritabanı, iş kurallarının koddan çıkarılıp onaylanması, kural testleri, servis kaydı, durum raporu
//   gece  : saatinde başlama, kesintide bekleme, takılan sayfanın kenara konması ve geri gelmesi
//   toplu : bütün testlerin birlikte koşulması, gecenin saatinde bitmesi
//   node -r ./node-kip.cjs otomasyon-is.cjs kural|gece|toplu <kit klasörü>      Bölümler aynı anda çalıştırılabilir.
const { spawn, spawnSync } = require("child_process"), fs = require("fs"), path = require("path"), http = require("http"), os = require("os")
const MOD = process.argv[2], KIT = path.resolve(process.argv[3] ?? "")
if (!["kural", "gece", "toplu"].includes(MOD) || !fs.existsSync(path.join(KIT, "src/mfe"))) throw new Error("Kullanım: otomasyon-is.cjs kural|gece|toplu <kit klasörü>")
const ek = { kural: 20, gece: 30, toplu: 40 }[MOD], P = { srv: 4880 + ek, llm: 9480 + ek, ui: 5380 + ek, db: 9150 + ek }, B = `http://127.0.0.1:${P.srv}`, J = JSON.stringify
const K = fs.mkdtempSync(path.join(os.tmpdir(), `kurum-is-${MOD}-`)), UI = path.join(K, "uygulama-ui"), TEST = path.join(K, "testler"), BFF = path.join(K, "limit-bff"), PK = "src/test/java/com/kurum/testler", OZ = "src/test/resources/features"
const git = (cwd, ...a) => { const r = spawnSync("git", ["-c", "user.name=Deneme", "-c", "user.email=deneme@ornek.test", ...a], { cwd, encoding: "utf8", windowsHide: true }); if (r.status) throw new Error(`git ${a.join(" ")}: ${r.stderr}`); return r.stdout.trim() }
const RESIM = process.env.KURUM_RESIM, resim = async (ad, koyu) => { if (RESIM && edge) await edge.resim(path.join(RESIM, `is-${MOD}-${ad}.png`), koyu) }
const PEN = path.join(K, "pencere.txt"), gozcu = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "pencere-izle.ps1"), "-Saniye", "400", "-Cikti", PEN, "-Kok", String(process.pid)], { windowsHide: true, stdio: "ignore" })
let edge, vite, h2, hata = 0
const ok = (n, c, x = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : (typeof x === "string" ? x : J(x) ?? "").slice(0, 1500)); if (!c) hata++ }
const sl = (ms) => new Promise((r) => setTimeout(r, ms)), oku = (f) => fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""

// ---- örnek UI ve sunucu kodu ----
fs.mkdirSync(UI)
for (const ad of ["src", "sim-lib", "public", "index.html", "vite.config.js", "package.json"]) if (fs.existsSync(path.join(KIT, ad))) fs.cpSync(path.join(KIT, ad), path.join(UI, ad), { recursive: true, filter: (f) => !/[\\/]src[\\/]test([\\/]|$)/.test(f) })
const HESAP = path.join(UI, "src/mfe/accounts/index.jsx"); fs.writeFileSync(HESAP, oku(HESAP).replace("/api/accounts.json", "/api/hesap/liste"))
fs.writeFileSync(path.join(UI, "deneme.config.js"), `import temel from "./vite.config.js"\nimport fs from "node:fs"\nexport default { ...temel, plugins: [...(temel.plugins ?? []), { name: "servis", configureServer(s) { s.middlewares.use("/api/hesap/liste", (q, r) => { r.setHeader("content-type", "application/json"); r.end(fs.readFileSync("public/api/accounts.json")) }) } }] }\n`)
fs.symlinkSync(path.join(KIT, "node_modules"), path.join(UI, "node_modules"), "junction")
const uiAc = () => (vite = spawn(process.execPath, [path.join(KIT, "node_modules/vite/bin/vite.js"), "--config", "deneme.config.js", "--host", "127.0.0.1", "--port", String(P.ui), "--strictPort"], { cwd: UI, windowsHide: true, stdio: "ignore" }))
const kes = (c) => c && c.exitCode === null && spawnSync("taskkill", ["/PID", String(c.pid), "/T", "/F"], { windowsHide: true })
uiAc()
fs.mkdirSync(path.join(BFF, "src/main/java/hesap"), { recursive: true })
fs.writeFileSync(path.join(BFF, "src/main/java/hesap/HesapController.java"), `package hesap;\n\n@RestController\n@RequestMapping("/api/hesap")\npublic class HesapController {\n    private final HesapServis hesapServis;\n\n    @GetMapping("/liste")\n    public List<Hesap> liste(@RequestParam String musteriNo) {\n        return hesapServis.listele(musteriNo);\n    }\n}\n`)
fs.writeFileSync(path.join(BFF, "src/main/java/hesap/HesapServis.java"), `package hesap;\n\npublic class HesapServis {\n    public List<Hesap> listele(String musteriNo) {\n        if (musteriNo == null) {\n            throw new IsHatasi("HSP-001", "Müşteri seçilmedi");\n        }\n        return depo.bul(musteriNo);\n    }\n}\n`)

// ---- sahte model ----
const istek = { arac: new Set(), ilk: [], modele: [], kural: 0 }
let kuralBozuk = false
const sinif = (ad) => ad[0].toUpperCase() + ad.slice(1)
const kimlikler = (metin) => [...metin.split("Test-id'si olmayan")[0].matchAll(/^- ([a-z][\w-]*) <\w+> (page|select|input|button)/gm)].map((m) => m[1]).slice(0, 2)
const sayfaJava = (ad, idler, bozuk) => `package com.kurum.testler.pages;\n\nimport static com.codeborne.selenide.Condition.visible;\nimport static com.kurum.testler.support.Shell.byTestId;\n\npublic class ${sinif(ad)}Page {\n    public void shouldBeOpen() {\n${idler.map((i) => `        byTestId("${i}").shouldBe(${bozuk ? "yokBoyle" : "visible"});`).join("\n")}\n    }\n}\n`
const adimJava = (ad, rota) => `package com.kurum.testler.steps;\n\nimport com.kurum.testler.pages.AppPage;\nimport com.kurum.testler.pages.${sinif(ad)}Page;\nimport io.cucumber.java.en.Then;\nimport io.cucumber.java.en.When;\n\npublic class ${sinif(ad)}Steps {\n    private final AppPage app = new AppPage();\n    private final ${sinif(ad)}Page page = new ${sinif(ad)}Page();\n\n    @When("${ad} sayfasına gidilir")\n    public void gidilir() {\n        app.openPage("${rota}");\n    }\n\n    @Then("${ad} sayfasının ana elemanları görünür")\n    public void gorunur() {\n        page.shouldBeOpen();\n    }\n}\n`
const senaryo = (ad, isim, ara = "") => `\n  Scenario: ${isim}\n    Given uygulama açılır\n${ara}    When ${ad} sayfasına gidilir\n    Then ${ad} sayfasının ana elemanları görünür\n`
const KURAL_ADIM = `package com.kurum.testler.steps;\n\nimport static com.kurum.testler.support.Shell.byTestId;\nimport static org.testng.Assert.assertEquals;\n\nimport com.codeborne.selenide.Condition;\nimport com.kurum.testler.hooks.ServiceCalls;\nimport com.kurum.testler.support.Database;\nimport io.cucumber.java.en.Given;\nimport io.cucumber.java.en.Then;\n\npublic class HesapKuralSteps {\n    @Given("servis bütün hesapları bloke döndürür")\n    public void bloke() {\n        ServiceCalls.change("/api/hesap/liste", "accounts[].blocked", true);\n    }\n\n    @Then("vadesiz hesap bloke işaretli")\n    public void isaretli() {\n        byTestId("accounts-text-blocked-checking").shouldBe(Condition.visible);\n    }\n\n    @Then("aktif müşterinin limiti veritabanında {string}")\n    public void limit(String tutar) {\n        assertEquals(Database.findOne("limit", "SELECT LIMIT_TUTARI FROM MUSTERI_LIMIT WHERE MUSTERI_NO = ?", 101).get("LIMIT_TUTARI"), tutar);\n    }\n}\n`
const K1 = "\n  Scenario: K01 Bloke hesap işaretlenir\n    Given uygulama açılır\n    And servis bütün hesapları bloke döndürür\n    When accounts sayfasına gidilir\n    Then vadesiz hesap bloke işaretli\n", K3 = '\n  Scenario: K04 Aktif müşterinin limiti tanımlıdır\n    Given uygulama açılır\n    Then aktif müşterinin limiti veritabanında "50000.00"\n'
function karar(metin, sonuc) {
  const kit = (a) => ["test_kiti", a], yaz = (p, content) => ["write", { path: p, content }], n = sonuc.length, dosya = (ad) => `${OZ}/${ad}.feature`
  const oz = (metin2) => metin2.replace(/^Read file[^\n]*\n/, "").split("\n").map((s) => s.replace(/^\d+: ?/, "")).join("\n").replace(/\n?\[Output.*$/s, "")
  if (metin.includes("VTDENE")) return [["veritabani", { action: "tables", source: "limit", text: "müşteri" }], ["veritabani", { action: "schema", source: "limit", table: "MUSTERI_LIMIT" }], ["veritabani", { action: "rows", source: "limit", table: "MUSTERI_LIMIT", where: [{ column: "DURUM", op: "=", value: "A" }], order: "-MUSTERI_NO" }], ["veritabani", { action: "rows", source: "limit", table: "MUSTERI_LIMIT; DELETE FROM X" }]][n] ?? "Bitti."
  if (metin.includes("açılış testini hazırla")) {
    const f = `${PK}/pages/AppPage.java`
    return [kit({ action: "run", page: "giris" }), kit({ action: "screen" }), ["read", { path: f }], ["edit", { path: f, oldString: 'public void shouldBeOpen() {\n        $("body")', newString: 'public void shouldBeOpen() {\n        com.kurum.testler.support.Shell.byTestId("shell-header")' }], kit({ action: "run", page: "giris" })][n] ?? "Hazır."
  }
  const ad = /"([\w-]+)" sayfasının/.exec(metin)?.[1]
  if (!ad) return "Tamam."
  if (metin.includes("koşuda geçmedi")) return /K04/.test(metin) && /senaryo/.test(metin) ? [["read", { path: dosya(ad) }], () => yaz(dosya(ad), oz(sonuc[0]) + K3)][n] ?? "Ekledim." : "Düzeltemedim."
  if (metin.includes("Metni değişen kurallar: K01")) return [["read", { path: dosya(ad) }], () => yaz(dosya(ad), oz(sonuc[0]).replace(K3.trimEnd(), "").replace("K01 Bloke hesap işaretlenir", "K01 Bloke hesap uyarıyla işaretlenir")), kit({ action: "run", page: ad })][n] ?? "Güncelledim."
  if (metin.includes("onaylanmış iş kurallarının")) return [
    kit({ action: "services", page: ad }), ["veritabani", { action: "rows", source: "limit", table: "MUSTERI_LIMIT", limit: 2 }], ["read", { path: dosya(ad) }], yaz(`${PK}/steps/HesapKuralSteps.java`, KURAL_ADIM),
    // K04 ilk seferde unutulur; programın kapsam denetimi yakalamalı.
    () => yaz(dosya(ad), oz(sonuc[2]) + K1), kit({ action: "rule", page: ad, rule: "K02", kind: "not-testable", detail: "Müşteri numarası olmadan sayfa açılamıyor." }), kit({ action: "rule", page: ad, rule: "K05", kind: "product-bug", detail: "Başlık Türkçe olmalı, ekranda Accounts yazıyor." }), kit({ action: "run", page: ad })][n] ?? "Kurallar hazır."
  if (metin.includes("ana akış testlerini")) return [["read", { path: dosya(ad) }], () => yaz(dosya(ad), oz(sonuc[0]) + senaryo(ad, `${ad} ana akış`))][n] ?? "Ana akış hazır."
  const rota = /Adres: (\S+)/.exec(metin)[1], tekrar = metin.includes("daha önce başlanmıştı")
  if (ad === "profile" && !tekrar) return [kit({ action: "ids", page: ad }), () => yaz(`${PK}/pages/ProfilePage.java`, sayfaJava(ad, kimlikler(sonuc[0]), true)), kit({ action: "problem", page: ad, kind: "product-bug", detail: "Kaydet düğmesi hiçbir şey yapmıyor." })][n] ?? "Bildirdim."
  return [kit({ action: "ids", page: ad }), () => yaz(`${PK}/pages/${sinif(ad)}Page.java`, sayfaJava(ad, kimlikler(sonuc[0]))), yaz(`${PK}/steps/${sinif(ad)}Steps.java`, adimJava(ad, rota)), yaz(dosya(ad), `@${ad}\nFeature: ${ad}\n${senaryo(ad, `${ad} sayfası açılır`)}`),
    // cards: ajan kendisi de koşar; uygulama o sırada kapalıysa gerçek model gibi ortam sorunu bildirir.
    ...(ad === "cards" ? [kit({ action: "run", page: ad }), () => /uygulama-acilmiyor/.test(sonuc[4]) ? kit({ action: "problem", page: ad, kind: "environment", detail: "Uygulama açılmıyor, bağlantı reddedildi." }) : "Test hazır."] : [])][n] ?? "Test hazır."
}
/** Kodun numaralı satırlarında geçen metnin kaynağı: "UI:dosya:satır". */
const kaynak = (metin, aranan) => { let ad = ""; for (const s of metin.split("\n")) { const b = /^### (.*) \(satır/.exec(s); if (b) ad = b[1]; else if (s.includes(aranan)) return `${ad}:${s.split("|")[0]}` } }
function kurallar(metin) {
  const liste = [], ekle = (aranan, kural) => { const k = kaynak(metin, aranan); if (k) liste.push({ ...kural, kaynak: k, guven: "yüksek" }) }
  ekle("account.blocked &&", { kural: "Bloke hesap listede işaretlenir", kosul: "hesap blokeyse", sonuc: "(blocked) yazısı görünür", veri: "yok" })
  ekle("HSP-001", { kural: "Müşteri seçilmeden liste istenemez", kosul: "müşteri numarası boşsa", sonuc: "HSP-001 hatası döner", veri: "yok" })
  ekle("toLocaleString", { kural: "Tutar iki ondalıkla yazılır", kosul: "", sonuc: "1.234,50 TRY biçimi", veri: "yok" })
  liste.push({ kural: "Uydurma kural", kosul: "", sonuc: "", kaynak: "UI:olmayan.jsx:7", guven: "düşük" })
  return J({ kurallar: liste })
}
let sira = 0
const LLM = http.createServer((q, r) => { let b = ""; q.on("data", (c) => (b += c)).on("end", () => {
  if (q.url.endsWith("/models")) return r.end('{"data":[{"id":"glm-5.3","max_model_len":262144}]}')
  const G = JSON.parse(b), M = G.messages, yazi = (m) => typeof m.content === "string" ? m.content : (m.content ?? []).map((x) => x.text ?? "").join("")
  if (!G.stream) {
    const kural = yazi(M[0]).includes("İŞ KURALLARINI"); if (kural) istek.kural++
    r.setHeader("content-type", "application/json"); return r.end(J({ choices: [{ message: { content: kural ? (kuralBozuk ? "bilmiyorum" : kurallar(yazi(M[1]))) : '{"testId":null}' } }] }))
  }
  r.setHeader("content-type", "text/event-stream"); const S = (d, f = null) => r.write("data: " + J({ choices: [{ index: 0, delta: d, finish_reason: f }] }) + "\n\n"), son = (t) => { S({ content: t }); S({}, "stop"); r.end("data: [DONE]\n\n") }
  if (!G.tools) return son("Başlık")
  G.tools.forEach((t) => istek.arac.add(t.function.name))
  const ku = M.findLastIndex((m) => m.role === "user"), metin = yazi(M[ku]), sonuc = M.slice(ku).filter((m) => m.role === "tool").map(yazi)
  if (!sonuc.length) istek.ilk.push(metin); else istek.modele.push(sonuc.at(-1))
  let k = karar(metin, sonuc); if (typeof k === "function") k = k()
  if (typeof k === "string") return son(k)
  S({ tool_calls: [{ index: 0, id: "c" + ++sira, type: "function", function: { name: k[0], arguments: J(k[1]) } }] }); S({}, "tool_calls"); r.end("data: [DONE]\n\n")
}) }).listen(P.llm, "127.0.0.1")

const srv = spawn(path.join(__dirname, "../paket/kurum-ajan.exe"), ["serve", "--port", String(P.srv)], { env: { ...process.env, OPENCODE_PASSWORD: "p", KURUM_VERI: path.join(K, "veri"), KURUM_TEST_GECIKME: "6000,6000,6000,6000,6000,6000", GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Deneme", GIT_CONFIG_KEY_1: "user.email", GIT_CONFIG_VALUE_1: "deneme@ornek.test" }, cwd: K, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] })
let srvHata = ""; srv.stderr.on("data", (c) => (srvHata = (srvHata + c).slice(-3000)))
const H = { authorization: "Basic " + Buffer.from("opencode:p").toString("base64"), "content-type": "application/json" }
const api = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b && J(b) }); const t = await r.text(); let v; try { v = JSON.parse(t) } catch { v = t } return { s: r.status, v } }
const bitir = () => {
  edge?.kapat(); for (const c of [srv, vite, gozcu, h2]) kes(c); LLM.close()
  try { fs.rmdirSync(path.join(UI, "node_modules")) } catch { try { fs.rmSync(path.join(UI, "node_modules"), { force: true }) } catch {} }
  if (!hata && !fs.existsSync(path.join(UI, "node_modules"))) try { fs.rmSync(K, { recursive: true, force: true, maxRetries: 5 }) } catch {} else console.log("  klasör:", K)
  console.log(hata ? `${MOD}: ${hata} HATA` : `OTOMASYON İŞLERİ (${MOD}): HEPSİ GEÇTİ`); process.exit(hata ? 1 : 0)
}
const OT = "/api/kurum/otomasyon", durum = async () => (await api("GET", `${OT}?klasor=${encodeURIComponent(TEST)}`)).v, islem = (islem, x = {}) => api("POST", OT, { klasor: TEST, islem, ...x })
let sonDurum = {}
const bekle = async (kosul, sn = 150) => { for (let i = 0; i < sn * 2; i++) { sonDurum = await durum(); if (kosul(sonDurum)) return sonDurum; await sl(500) } console.log("  süre doldu:", J(sonDurum.surucu).slice(0, 2500)); hata++; return sonDurum }
const durunca = (x) => !x.surucu.calisiyor, sayfa = (x, ad) => x.plan.sayfalar.find((y) => y.ad === ad)
setTimeout(() => { console.log("toplam süre doldu", J(sonDurum.surucu)?.slice(0, 2500)); hata++; bitir() }, 390000).unref()

async function kuralBolumu() {
  console.log("== veritabanı")
  const jar = path.join(os.homedir(), ".m2/repository/com/h2database/h2/2.2.224/h2-2.2.224.jar"), SQL = path.join(K, "kur.sql"), DB = path.join(K, "db"); fs.mkdirSync(DB)
  fs.writeFileSync(SQL, "CREATE SCHEMA LIMITLER;\nCREATE TABLE LIMITLER.MUSTERI_LIMIT (MUSTERI_NO INT PRIMARY KEY, AD VARCHAR(60) NOT NULL, LIMIT_TUTARI DECIMAL(12,2), DURUM CHAR(1));\nCOMMENT ON TABLE LIMITLER.MUSTERI_LIMIT IS 'Müşterinin işlem limitleri';\nINSERT INTO LIMITLER.MUSTERI_LIMIT VALUES (101,'Ayşe Yılmaz',50000,'A'),(102,'Mehmet Şahin',1200.5,'K');\n")
  const kur = spawnSync("java", ["-Dfile.encoding=UTF-8", "-cp", jar, "org.h2.tools.RunScript", "-url", `jdbc:h2:${DB.replace(/\\/g, "/")}/deneme`, "-user", "sa", "-password", "Gizli-DB-77", "-script", SQL], { encoding: "utf8", windowsHide: true }); if (kur.status) throw new Error(kur.stderr)
  h2 = spawn("java", ["-cp", jar, "org.h2.tools.Server", "-tcp", "-tcpPort", String(P.db), "-baseDir", DB], { windowsHide: true, stdio: "ignore" }); await sl(1500)
  const vk = { ad: "limit", adres: `jdbc:h2:tcp://127.0.0.1:${P.db}/./deneme;IFEXISTS=TRUE`, sema: "LIMITLER", kullanici: "sa", parola: "Gizli-DB-77" }, VK = "/api/kurum/veritabani-kaynak"
  let r = await api("PUT", VK, { ...vk, adres: "LIMITPRD" }); ok("tanımsız TNS adı reddedildi", r.s === 400 && /tnsnames/.test(r.v.error), r)
  r = await api("PUT", VK, { ...vk, adres: "db.ornek.com:1521/LIMIT" }); ok("dış ağdaki veritabanı reddedildi", r.s === 400, r)
  r = await api("PUT", VK, { ...vk, adres: "127.0.0.1:1521/LIMITPRD" }); ok("üretime benzeyen ad sorulmadan eklenmedi", r.s === 200 && /üretim/.test(r.v.uretim) && (await api("GET", "/api/kurum/veritabani")).v.kaynaklar.length === 0, r)
  r = await api("PUT", VK, { ...vk, parola: "" }); ok("parolasız kaydedilmedi", r.s === 400, r)
  r = await api("PUT", VK, vk); ok("test veritabanı eklendi", r.v.ok, r); r = await api("POST", "/api/kurum/veritabani-dene", { ad: "limit" }); ok("bağlantı denendi", r.v.tablo === 1, r)
  ok("parola ayar dosyasında yok", !oku(path.join(K, "veri/ayar/veritabani.json")).includes("Gizli-DB") && oku(path.join(K, "veri/ayar/veritabani.json")).includes("LIMITLER"))
  const oturum = (await api("POST", "/api/session", { agent: "build", model: { providerID: "g", id: "glm-5.3" }, location: { directory: UI } })).v.data.id, izin = []
  await api("POST", `/api/session/${oturum}/prompt`, { text: "VTDENE" })
  for (let i = 0, bos = 0; i < 120 && bos < 3; i++) { await sl(300); for (const p of (await api("GET", `/api/session/${oturum}/permission`)).v.data ?? []) { izin.push(`${p.action}:${p.resources.join()}`); await api("POST", `/api/session/${oturum}/permission/${p.id}/reply`, { decision: "always" }) } bos = i > 3 && !(await api("GET", "/api/session/active")).v.data[oturum] ? bos + 1 : 0 }
  const g = istek.modele.join("\n=====\n"); ok("sohbette bir kez izin istedi, sonra okudu", izin.join() === "veritabani:limit" && /MUSTERI_LIMIT: Müşterinin işlem limitleri/.test(g) && /AD CHARACTER VARYING\(60\) zorunlu/.test(g), [izin, g])
  ok("satırlar olduğu gibi geldi, koşul ve sıra uygulandı", /101 \| Ayşe Yılmaz \| 50000 \| A/.test(g) && !g.includes("Mehmet"), g); ok("tablo adına SQL sızdırılamadı", /gecersiz sema ya da tablo adi/.test(g), g.slice(-300))

  console.log("== iş kuralları")
  r = await api("PUT", OT, { ayar: { ...(await durum()).ayar, sunucu: { bff: "C:\\yok\\boyle", be: "" } } }); ok("olmayan sunucu klasörü reddedildi", r.s === 400, r)
  r = await api("PUT", OT, { ayar: { ...(await durum()).ayar, sunucu: { bff: "https://github.com/ornek/bff.git", be: "" } } }); ok("dış ağdaki sunucu kodu reddedildi", r.s === 400, r)
  await api("PUT", OT, { ayar: { ...(await durum()).ayar, derinlik: "kural", kaynaklar: ["limit"], sunucu: { bff: BFF, be: "" } } })
  let x = await bekle((y) => durunca(y) && y.plan.sayfalar.length === 4, 60); await islem("sec", { sayfalar: ["cards", "transfer", "profile"], secili: false })
  edge = await require("./gizli-edge.cjs").ac(B, "p", TEST); await edge.js('document.querySelector("#otomasyon").click()'); await edge.bekle('document.querySelector("#otoTablo tr")')
  await islem("baslat"); x = await bekle((y) => sayfa(y, "accounts").kural.taslak > 0 && y.surucu.calisiyor)
  ok("kurallar ana akıştan önce, sunucu koduyla birlikte okundu", sayfa(x, "accounts").test.lokal.seviye === "acilis" && sayfa(x, "accounts").kuralOkuma.sunucu, sayfa(x, "accounts"))
  x = await bekle(durunca); ok("onay beklerken ana akış yazıldı, kural testi yazılmadı", sayfa(x, "accounts").test.lokal.seviye === "ana" && /iş kuralları onayınızı bekliyor/.test(x.surucu.not) && !istek.ilk.some((m) => m.includes("onaylanmış")), x.surucu)
  r = (await islem("kural-goster", { ad: "accounts" })).v; ok("üç kural önerildi, kaynağı uydurma olan atıldı", r.kurallar.length === 3 && r.kurallar.every((k) => k.durum === "taslak" && k.kaynak) && r.kurallar.some((k) => k.katman === "BFF" && /HesapServis\.java:6/.test(k.kaynak)), r.kurallar)
  ok("dayandığı kod satırları gösteriliyor", r.kod[r.kurallar.find((k) => k.katman === "BFF").kaynak]?.includes("HSP-001"), r.kod)
  const no = (metin) => r.kurallar.find((k) => k.kural.includes(metin)).no
  ok("onay kartı ekranda", await edge.bekle('/İş kuralı onayı/.test(document.querySelector("#otoBekleyen").innerText)', 10)); await edge.tikla("İncele"); ok("kural penceresi", await edge.bekle('document.querySelectorAll(".kuralKarti").length===3', 8), edge.hatalar); await edge.js('document.querySelector(".kuralKarti details")?.setAttribute("open","")'); await resim("1-kurallar"); await resim("1-kurallar-koyu", true)
  // Ekrandan: tutar kuralı reddedilir, veritabanı ve başlık kuralı elle eklenir.
  const ekle = (kural, sonuc) => edge.js(`[...document.querySelectorAll("#klasor button")].find((b)=>b.textContent==="Kural ekle").click();const a=[...document.querySelectorAll(".kuralKarti")].at(-1).querySelectorAll("textarea");a[0].value=${J(kural)};a[2].value=${J(sonuc)}`)
  await edge.js(`[...document.querySelectorAll(".kuralKarti")].find((k)=>/Tutar iki/.test(k.querySelector("textarea").value)).querySelector("input[type=checkbox]").click()`)
  await ekle("Aktif müşterinin limiti tanımlıdır", "Limit 50.000"); await ekle("Sayfa başlığı Türkçedir", "Hesaplar yazar"); await edge.js('document.querySelector("#klasor form").requestSubmit()')
  x = await bekle((y) => sayfa(y, "accounts").kural.taslak === 0, 15); ok("kararlar kaydedildi", sayfa(x, "accounts").kural.onayli === 4 && sayfa(x, "accounts").kural.red === 1, sayfa(x, "accounts").kural)
  const tablo = oku(path.join(TEST, "is-kurallari/accounts.md")); ok("kurallar okunabilir dosyada", /^Onay: evet/.test(tablo) && /\| K01 \| /.test(tablo) && /## Reddedilenler\n\n- K\d+: Tutar iki/.test(tablo), tablo)
  // Numaralar okuma sırasına bağlıdır; sahte modelin beklediği düzene getirilir.
  ok("numaralar beklenen sırada", no("Bloke") === "K01" && no("Müşteri seçilmeden") === "K02", r.kurallar.map((k) => [k.no, k.kural]))
  const d2 = (await islem("kural-goster", { ad: "accounts" })).v.kurallar; ok("elle eklenenler yeni numara aldı", d2.find((k) => /limiti/.test(k.kural)).no === "K04" && d2.find((k) => /başlığı/.test(k.kural)).no === "K05", d2.map((k) => [k.no, k.kural]))

  console.log("== kural testleri")
  x = await bekle(durunca, 200); let a = sayfa(x, "accounts"); ok("onaydan sonra kendiliğinden sürdü ve tamamlandı", a.tamam && x.surucu.not === "Seçili bütün sayfalar tamam.", [a, x.surucu])
  ok("yalnızca sınanan kurallar testli sayıldı", J(a.test.lokal.kurallar?.toSorted()) === '["K01","K04"]' && a.kuralNot?.K02?.tur === "not-testable" && a.kuralNot?.K05?.tur === "product-bug", a)
  const kuralIs = istek.ilk.find((m) => m.includes("onaylanmış iş kurallarının")); ok("ajana yalnızca onaylı kurallar verildi", /K01: Bloke/.test(kuralIs) && /K05: Sayfa başlığı/.test(kuralIs) && !/K03/.test(kuralIs), kuralIs)
  ok("unutulan kuralı program yakaladı", istek.ilk.some((m) => m.includes("koşuda geçmedi") && m.includes("K04")), istek.ilk.filter((m) => m.includes("koşuda geçmedi")))
  ok("kural testi veritabanını okudu", oku(path.join(TEST, OZ, "accounts.feature")).includes('veritabanında "50000.00"') && fs.existsSync(path.join(TEST, PK, "support/Database.java")))
  ok("veritabanı parolası modele, günlüğe ve projeye girmedi", ![istek.ilk.join(), istek.modele.join(), ...["heal-gunluk.jsonl", "pom.xml", "heal.config.json"].map((f) => oku(path.join(TEST, f)))].some((m) => m.includes("Gizli-DB")))
  const son = git(TEST, "show", "--stat", "--format=%s", "HEAD"); ok("kural dosyası testle birlikte commit edildi", /iş kuralı testleri/.test(son) && /is-kurallari\/accounts\.md/.test(son) && /HesapKuralSteps/.test(son), son)

  console.log("== servisler")
  ok("ajan servis yanıtını gördü", istek.modele.some((m) => /GET \/api\/hesap\/liste: \d+ çağrı, durum 200/.test(m) && /accounts\[\]\.blocked: evet\/hayır/.test(m)), istek.modele.filter((m) => /hesap\/liste/.test(m)))
  ok("satırda Servisler düğmesi", await edge.bekle('[...document.querySelectorAll("#otoTablo button")].some((b)=>b.textContent==="Servisler")', 10)); await edge.tikla("Servisler"); ok("servis penceresi", await edge.bekle('document.querySelector("#klasor").open&&/accounts: servis çağrıları/.test(document.querySelector("#klasor h2")?.textContent)&&/\\/api\\/hesap\\/liste/.test(document.querySelector("#klasor").innerText)', 8)); await edge.js('document.querySelector("#klasor details").open=true'); await resim("2-servisler"); await edge.tikla("Kapat")
  ok("yanıtlar test projesinde kalmadı", !fs.existsSync(path.join(TEST, "target/heal/servis-cagrilari.jsonl")) && !git(TEST, "status", "--porcelain").includes("servis"))

  console.log("== rapor")
  await edge.tikla("Rapor"); const cer = 'document.querySelector("iframe.rapor")?.contentDocument?.body?.innerText'; ok("rapor penceresi", await edge.bekle(`${cer}?.includes("durum raporu")`, 8)); const rm = await edge.js(`return ${cer}`)
  ok("rapor ölçülen sayıları gösteriyor", /Tamamlanan sayfa\s*1 \/ 1/.test(rm) && /Testi geçen iş kuralı\s*2 \/ 4/.test(rm) && /Olası uygulama hatası\s*1/.test(rm) && /K05: Sayfa başlığı Türkçedir/.test(rm) && /insan süresi ölçülmemiştir/.test(rm), rm)
  ok("rapor biçimiyle açıldı", (await edge.js('return getComputedStyle(document.querySelector("iframe.rapor").contentDocument.querySelector("h1")).fontSize')) === "24px"); await resim("3-rapor")
  const rapor = fs.readdirSync(path.join(TEST, "otomasyon/rapor")).map((f) => oku(path.join(TEST, "otomasyon/rapor", f))).at(-1); ok("rapor dosyası dışarıya bağlanmıyor", !/(src|href)=|@import|url\(|<script/i.test(rapor)); await edge.tikla("Kapat")

  console.log("== değişen ve reddedilen kural")
  await edge.bekle('[...document.querySelectorAll("#otoTablo button")].some((b)=>/^Kurallar 2/.test(b.textContent))', 10); await edge.js('[...document.querySelectorAll("#otoTablo button")].find((b)=>/^Kurallar 2/.test(b.textContent)).click()'); await edge.bekle('document.querySelectorAll(".kuralKarti").length===5', 8); await resim("4-kurallar-son")
  await edge.js('const k=(no)=>[...document.querySelectorAll(".kuralKarti")].find((x)=>x.querySelector("strong").textContent===no);k("K01").querySelector("textarea").value="Bloke hesap uyarıyla işaretlenir";k("K04").querySelector("input[type=checkbox]").click();document.querySelector("#klasor form").requestSubmit()')
  x = await bekle((y) => !sayfa(y, "accounts").tamam, 15); ok("değişen kuralın testi geçersiz sayıldı", J(sayfa(x, "accounts").kuralDegisen?.toSorted()) === '["K01","K04"]' && sayfa(x, "accounts").test.lokal.kurallar.length === 0, sayfa(x, "accounts"))
  await islem("baslat"); await sl(1000); x = await bekle(durunca); a = sayfa(x, "accounts"); ok("senaryo yeni metne göre yazıldı, reddedilen silindi", a.tamam && J(a.test.lokal.kurallar) === '["K01"]' && !a.kuralDegisen && !oku(path.join(TEST, OZ, "accounts.feature")).includes("K04"), [a, x.surucu])

  console.log("== okunamayan kurallar")
  kuralBozuk = true; await islem("sec", { sayfalar: ["accounts"], secili: false }); await islem("sec", { sayfalar: ["cards"], secili: true }); await islem("baslat"); await sl(1000); x = await bekle(durunca, 120); a = sayfa(x, "cards"); ok("okunamayan kural tamamlandı sayılmadı", !a.tamam && a.kural.okunamadi && a.test.lokal?.seviye === "ana" && /iş kuralları okunamadı/.test(x.surucu.not), [a, x.surucu]); ok("ekranda da yazıyor", await edge.bekle('/Kuralları okunamadı/.test(document.querySelector("#otoTablo").innerText)', 8)); await islem("kural-karar", { ad: "cards", kurallar: [] }); x = await bekle((y) => sayfa(y, "cards").tamam, 10); ok("kuralsız onaylanınca tamamlandı", sayfa(x, "cards").tamam, sayfa(x, "cards"))
}
const iki = (n) => String(n).padStart(2, "0"), SA = (ms) => { const t = new Date(Date.now() + ms); return `${iki(t.getHours())}:${iki(t.getMinutes())}` }, HER = [1, 2, 3, 4, 5, 6, 7], zaman = (basla, bitir, gunler = HER, acik = true) => islem("zaman", { zaman: { acik, basla, bitir, gunler } }), DK = 60000
async function geceBolumu() {
  console.log("== saat ayarı")
  let r = await zaman("25:00", "07:00"); ok("geçersiz saat reddedildi", r.s === 400, r); r = await zaman("20:00", "20:00"); ok("aynı başlama ve bitiş reddedildi", r.s === 400, r); r = await zaman("20:00", "07:00", []); ok("günsüz ayar reddedildi", r.s === 400, r)
  edge = await require("./gizli-edge.cjs").ac(B, "p", TEST); await edge.js('document.querySelector("#otomasyon").click()'); ok("kapalı olduğu söyleniyor", await edge.bekle('/Kendiliğinden başlama kapalı/.test(document.querySelector("#otoGece")?.innerText)', 10))
  await edge.tikla("Saat ver"); await edge.js(`const f=document.querySelector("#klasor form");f.querySelector("input[type=checkbox]").checked=true;const t=f.querySelectorAll("input[type=time]");t[0].value=${J(SA(300 * DK))};t[1].value=${J(SA(360 * DK))};f.querySelectorAll(".gunler input").forEach((x)=>(x.checked=true))`); await resim("1-saat"); await edge.js('document.querySelector("#klasor form").requestSubmit()')
  ok("sonraki başlama ekranda", await edge.bekle(`document.querySelector("#otoGece")?.innerText.includes(${J(`${SA(300 * DK)}, bitiş ${SA(360 * DK)}`)})`, 10), await edge.js('return document.querySelector("#otoGece").innerText')); let x = await durum(); ok("vakti gelmeden başlamadı", !x.surucu.calisiyor && !x.plan.gece)

  console.log("== gece: kesinti ve takılan sayfa")
  kes(vite); await sl(500); await zaman(SA(0), SA(8 * DK)); x = await bekle((y) => y.surucu.bekleme, 45); ok("saatinde başladı, kapalı uygulamayı bekliyor", x.surucu.gece && /UI çalışmıyor/.test(x.surucu.bekleme?.neden), x.surucu); await resim("2-bekliyor")
  uiAc(); await sl(1500); await islem("simdi-dene"); x = await bekle((y) => y.plan.sayfalar.some((s) => s.test.lokal), 120); const ilk = x.plan.sayfalar.find((s) => s.test.lokal)?.ad; ok("uygulama açılınca sürdü", ilk, x.surucu)
  const isler = (ad) => istek.ilk.filter((m) => m.includes(`"${ad}" sayfasının açılış`)), verildi = async (ad) => { for (let i = 0; i < 300 && !isler(ad).length; i++) await sl(200) }
  // Ajan çalışırken kesinti: ajan ortam sorunu bildirir, program sayfayı suçlamaz.
  kes(vite); x = await bekle((y) => y.surucu.bekleme, 60); ok("ajanın bildirdiği kesinti sayfayı suçlamadı", ilk === "accounts" && /Uygulama açılmıyor/.test(x.surucu.bekleme?.neden) && istek.modele.some((m) => /uygulama-acilmiyor/.test(m)) && !x.plan.sayfalar.some((s) => s.engel), [x.surucu, x.plan.sayfalar.map((s) => s.engel)]); uiAc()
  // Ajan bitirdikten sonra kesinti: yalnızca koşu yinelenir.
  await verildi("transfer"); kes(vite); x = await bekle((y) => y.surucu.bekleme && sayfa(y, "cards").tamam, 90); ok("koşudaki kesinti sayfayı suçlamadı", !sayfa(x, "transfer").engel, x.surucu); uiAc()
  x = await bekle(durunca, 240); const p = sayfa(x, "profile"), otekiler = x.plan.sayfalar.filter((s) => s.ad !== "profile")
  ok("kesintiden sonra öteki sayfalar geçti", otekiler.every((s) => s.tamam), [otekiler, x.surucu]); ok("yarım kalan sayfada ajana dosyaları söylendi", isler("cards").length === 2 && /yerinde: .*CardsPage\.java/.test(isler("cards")[1]), isler("cards").map((m) => m.slice(-400))); ok("kesintide bitmiş sayfa yeniden yazdırılmadı", isler("transfer").length === 1, istek.ilk.map((m) => m.slice(0, 80)))
  ok("takılan sayfa kenara kondu", p.engel?.tur === "Olası uygulama hatası" && !fs.existsSync(path.join(TEST, PK, "pages/ProfilePage.java")) && oku(path.join(TEST, "otomasyon/takilan/profile", PK, "pages/ProfilePage.java")).includes("yokBoyle"), p)
  ok("gecenin sonunda hepsi birlikte koştu", x.plan.toplu?.senaryo === otekiler.length + 1 && x.plan.toplu.gecen === x.plan.toplu.senaryo, x.plan.toplu); ok("gece özeti", x.plan.gece?.bitir && x.plan.gece.gecen.length === otekiler.length && x.plan.gece.takilan.join() === "profile", x.plan.gece)
  ok("aynı gece ikinci kez başlamadı", (await sl(17000), x = await durum(), !x.surucu.calisiyor), x.surucu); ok("özet ekranda", await edge.bekle('/Son çalışma .*sayfa geçti, 1 sayfa takıldı/.test(document.querySelector("#otoGece").innerText)', 10)); await resim("3-sabah")
  ok("yarım dosya commit'lere girmedi", !git(TEST, "log", "--name-only", "--format=").includes("ProfilePage") && git(TEST, "status", "--porcelain", "src").length === 0, git(TEST, "status", "--porcelain")); await zaman("20:00", "07:00", HER, false)

  console.log("== yeniden deneme")
  await islem("yeniden", { ad: "profile" }); await islem("baslat"); await sl(1000); x = await bekle(durunca, 120); const dev = istek.ilk.findLast((m) => m.includes("daha önce başlanmıştı")); ok("ajana nerede kaldığı söylendi", /Kaydet düğmesi hiçbir şey yapmıyor/.test(dev) && /yerinde: src\/test\/java\/.*ProfilePage\.java/.test(dev), dev)
  ok("sayfa bu kez geçti", sayfa(x, "profile").tamam && !fs.existsSync(path.join(TEST, "otomasyon/takilan/profile")) && git(TEST, "show", "--name-only", "--format=").includes("ProfilePage.java"), [sayfa(x, "profile"), x.surucu])
}
async function topluBolumu() {
  console.log("== toplu koşu")
  await islem("sec", { sayfalar: ["profile", "transfer"], secili: false }); await islem("baslat"); await sl(1000); let x = await bekle(durunca, 120); ok("iki sayfa geçti", sayfa(x, "accounts").tamam && sayfa(x, "cards").tamam, x.surucu)
  const kalan = git(TEST, "status", "--porcelain", "--untracked-files=all").split("\n").filter(Boolean); ok("kurulum ve sayfalar eksiksiz commit edildi", kalan.every((y) => /^\?\? (engeller\.md|build\/.*)$/.test(y)) && ["pom.xml", ".gitignore", "run-tests.cmd", "src/test/java/com/kurum/testler/pages/AppPage.java"].every((y) => git(TEST, "ls-files").split("\n").includes(y)), [kalan, git(TEST, "ls-files")])
  edge = await require("./gizli-edge.cjs").ac(B, "p", TEST); await edge.js('document.querySelector("#otomasyon").click()'); await edge.bekle('document.querySelector("#otoTablo tr")')
  fs.writeFileSync(HESAP, oku(HESAP).replace('data-test-id="accounts-page"', 'data-test-id="accounts-sayfasi"')); const n = istek.ilk.length; await edge.bekle('[...document.querySelectorAll("#otoDugmeler button")].some((b)=>b.textContent==="Hepsini koş"&&!b.disabled)', 10); await edge.tikla("Hepsini koş"); await sl(1500); x = await bekle(durunca, 120)
  ok("bozulan sayfa bulundu", x.plan.toplu.dusen.map((s) => s.sayfa).join() === "accounts" && x.plan.toplu.senaryo === 3 && x.plan.toplu.gecen === 2 && !sayfa(x, "accounts").test.lokal && sayfa(x, "cards").tamam, x.plan.toplu); ok("koşu için model çağrılmadı", istek.ilk.length === n)
  fs.writeFileSync(HESAP, oku(HESAP).replace("accounts-sayfasi", "accounts-page")); await sl(500); await islem("baslat"); await sl(1000); x = await bekle(durunca, 60); ok("düzelince yalnızca koşularak geçti", sayfa(x, "accounts").tamam && istek.ilk.length === n, [sayfa(x, "accounts"), x.surucu])

  console.log("== gecenin bitişi")
  kes(vite); await zaman(SA(0), SA(4 * DK)); x = await bekle((y) => y.surucu.gece, 45); await islem("durdur"); await bekle(durunca, 20); await sl(17000); x = await durum(); ok("durdurulan gece kendiliğinden yeniden başlamadı", !x.surucu.calisiyor && x.surucu.not === "Durduruldu.", x.surucu)
  await zaman(SA(0), SA(75000)); x = await bekle((y) => y.surucu.gece, 45); ok("yeni pencerede yeniden başladı", x.surucu.gece, x.surucu); x = await bekle(durunca, 90); ok("saati gelince durdu", x.surucu.not === "Gece çalışmasının süresi doldu." && !x.surucu.hata && x.plan.gece.not === x.surucu.not, x.surucu)
  const h = (await api("GET", "/api/kurum/haber?son=0")).v, ilkSorgu = (await api("GET", "/api/kurum/haber")).v; ok("haberler sırada, açılışta eskiler yağmıyor", h.haberler.some((y) => y.baslik === "Gece çalışması bitti") && h.haberler.every((y) => y.klasor === TEST) && h.son === h.haberler.at(-1).id && ilkSorgu.haberler.length === 0 && ilkSorgu.son === h.son, h)
}
;(async () => {
  for (let i = 0; i < 150; i++) { if (await fetch(B + "/api/info", { headers: H }).then((r) => r.ok, () => false)) break; await sl(200) }
  await api("PUT", "/api/kurum/llm", { id: "g", name: "G", baseURL: `http://127.0.0.1:${P.llm}/v1`, model: "glm-5.3", modelName: "GLM", context: 262144, output: 8000, tools: true, key: "anahtar-A" })
  for (let i = 0; i < 100; i++) { if (await fetch(`http://127.0.0.1:${P.ui}/`).then((r) => r.ok, () => false)) break; await sl(300) }
  fs.mkdirSync(TEST); const once = (await api("GET", `${OT}?klasor=${encodeURIComponent(TEST)}`)).v.ayar
  await api("PUT", OT, { ayar: { ...once, test: TEST, ui: UI, mod: "lokal", tarayici: "chrome", derinlik: "acilis", kullanici: "deneme", lokal: { adres: `http://127.0.0.1:${P.ui}/`, baslat: "" } }, parola: "Cok-Gizli-9182" }); await bekle((y) => durunca(y) && y.plan.sayfalar.length === 4, 60)
  await { kural: kuralBolumu, gece: geceBolumu, toplu: topluBolumu }[MOD]()
  if (edge) ok("arayüzde hata yok", edge.hatalar.length === 0, edge.hatalar)
  const pencere = oku(PEN); ok("ekranda konsol penceresi açılmadı", pencere.includes("hazir") && !pencere.includes("YENI"), pencere)
  if (srvHata.trim()) console.log("  sunucu:", srvHata.slice(-800))
  bitir()
})().catch((e) => { console.log("istisna", e); hata++; bitir() })
