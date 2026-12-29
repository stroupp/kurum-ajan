// Günlük kullanım: haber verme, parça parça geri alma, dışa aktarma ve kullanım özeti (yalnızca model sahte).
// Görünmez Edge'de çalışır; Windows bildirimi göstermez, panoya dokunmaz.   node -r ./node-kip.cjs gunluk.cjs
const { spawn, spawnSync } = require("child_process"), fs = require("fs"), path = require("path"), http = require("http"), os = require("os")
const P = { srv: 4960, llm: 9560 }, B = `http://127.0.0.1:${P.srv}`, J = JSON.stringify, sl = (ms) => new Promise((r) => setTimeout(r, ms))
const K = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-gunluk-")), DEPO = path.join(K, "depo"), PROJE = path.join(DEPO, "limit-servis"), F = path.join(PROJE, "src/Limit.java")
let edge, hata = 0
const ok = (n, c, x = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : (typeof x === "string" ? x : J(x) ?? "").slice(0, 1200)); if (!c) hata++ }
const RESIM = process.env.KURUM_RESIM, resim = async (ad, koyu) => RESIM && edge.resim(path.join(RESIM, `gunluk-${ad}.png`), koyu)
const git = (...a) => { const r = spawnSync("git", ["-c", "user.name=Deneme", "-c", "user.email=d@ornek.test", "-c", "core.autocrlf=false", ...a], { cwd: PROJE, encoding: "utf8", windowsHide: true }); if (r.status) throw new Error(r.stderr); return r.stdout }
const JAVA = Array.from({ length: 40 }, (_, i) => `    int alan${i + 1} = ${i + 1};`).join("\n"), ILK = `class Limit {\n${JAVA}\n}\n`
fs.mkdirSync(path.dirname(F), { recursive: true }); fs.writeFileSync(F, ILK); spawnSync("git", ["init", "-q", "-b", "main"], { cwd: DEPO, windowsHide: true }); git("add", "."); git("commit", "-qm", "ilk")
const oku = () => fs.readFileSync(F, "utf8")

const YANIT = "## Sonuç\n\nLimit hesabı **düzeltildi**; `alan_1` ve `{musteri}` alanları okundu. Ayrıntı: [kayıt](https://jira.kurum.local/LIM-1)\n\n```java\nint x = 1; // {deneme}\n```\n\n| Alan | Değer |\n|---|---|\n| limit | 500 |\n\n1. Oku\n   - alt madde\n2. Yaz\n\nBağlantı: password=Cok-Gizli-9182 ile açıldı."
const gelen = []; let sira = 0
function karar(metin, sonuc) {
  const n = sonuc.length
  if (metin.includes("DUZENLE")) return [["read", { path: "src/Limit.java" }], ["edit", { path: "src/Limit.java", oldString: "int alan5 = 5;", newString: "int alan5 = 55;" }]][n] ?? "Düzenledim."
  if (metin.includes("COKLU")) return [["read", { path: "src/Limit.java" }], ["write", { path: "src/Limit.java", content: ILK.replace("alan5 = 5;", "alan5 = 55;").replace("alan20 = 20;", "alan20 = 200;").replace("alan35 = 35;", "alan35 = 350;") }], ["write", { path: "src/Yeni.java", content: "class Yeni {}\n" }]][n] ?? "Üç yeri değiştirdim."
  if (metin.includes("KOMUT")) return [["shell", { command: "echo merhaba", description: "Deneme" }]][n] ?? "Komut bitti."
  return YANIT
}
const LLM = http.createServer((q, r) => { let b = ""; q.on("data", (c) => (b += c)).on("end", () => {
  if (q.url.endsWith("/models")) return r.end('{"data":[{"id":"glm-5.3","max_model_len":262144}]}')
  const G = JSON.parse(b), M = G.messages, yazi = (m) => typeof m.content === "string" ? m.content : (m.content ?? []).map((x) => x.text ?? "").join("")
  r.setHeader("content-type", "text/event-stream"); const S = (d, f = null) => r.write("data: " + J({ choices: [{ index: 0, delta: d, finish_reason: f }] }) + "\n\n"), son = (t) => { S({ content: t }); S({}, "stop"); r.write("data: " + J({ choices: [], usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 } }) + "\n\n"); r.end("data: [DONE]\n\n") }
  if (!G.tools) return son("Limit düzeltmesi")
  const ku = M.findLastIndex((m) => m.role === "user"), metin = yazi(M[ku]), sonuc = M.slice(ku).filter((m) => m.role === "tool").map(yazi); if (!sonuc.length) gelen.push(metin)
  const k = karar(metin, sonuc); if (typeof k === "string") return son(k)
  S({ tool_calls: [{ index: 0, id: "c" + ++sira, type: "function", function: { name: k[0], arguments: J(k[1]) } }] }); S({}, "tool_calls"); r.end("data: [DONE]\n\n")
}) }).listen(P.llm, "127.0.0.1")

const srv = spawn(path.join(__dirname, "../paket/kurum-ajan.exe"), ["serve", "--port", String(P.srv)], { env: { ...process.env, OPENCODE_PASSWORD: "p", KURUM_VERI: path.join(K, "veri") }, cwd: K, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] })
let srvHata = ""; srv.stderr.on("data", (c) => (srvHata = (srvHata + c).slice(-3000)))
const H = { authorization: "Basic " + Buffer.from("opencode:p").toString("base64"), "content-type": "application/json" }
const api = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b && J(b) }); const t = await r.text(); let v; try { v = JSON.parse(t) } catch { v = t } return { s: r.status, v } }
const bitir = () => { edge?.kapat(); spawnSync("taskkill", ["/PID", String(srv.pid), "/T", "/F"], { windowsHide: true }); LLM.close(); if (!hata) try { fs.rmSync(K, { recursive: true, force: true, maxRetries: 5 }) } catch {} else console.log("  klasör:", K); console.log(hata ? `${hata} HATA` : "GÜNLÜK KULLANIM: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0) }
setTimeout(() => { console.log("süre doldu"); hata++; bitir() }, 170000).unref()

;(async () => {
  for (let i = 0; i < 150; i++) { if (await fetch(B + "/api/info", { headers: H }).then((r) => r.ok, () => false)) break; await sl(200) }
  await api("PUT", "/api/kurum/llm", { id: "g", name: "G", baseURL: `http://127.0.0.1:${P.llm}/v1`, model: "glm-5.3", modelName: "GLM", context: 262144, output: 8000, tools: true, key: "anahtar-A" }); await api("PUT", "/api/kurum/izin", { mode: "duzenle" })
  edge = await require("./gizli-edge.cjs").ac(B, "p", PROJE)
  const { js, bekle, tikla } = edge, icerik = (s) => js(`return document.querySelector(${J(s)})?.innerText ?? ""`)
  if (!(await bekle('document.querySelector("#girdi")', 20))) { console.log("  açılış:", (await icerik("#ekran")).slice(0, 600)); await js('document.querySelector("#ayarlar").click()'); await bekle('document.querySelector("#girdi")', 10) }
  // Bildirim ve pano sayfanın içinde taklit edilir.
  await js(`window.bildirimler=[];window.Notification=class{static permission="granted";static async requestPermission(){window.soruldu=true;return this.permission="granted"}constructor(b,o){bildirimler.push([b,o.body,o.tag]);window.sonBildirim=this}close(){}};
    window.onde=true;document.hasFocus=()=>window.onde;
    document.execCommand=()=>{const v=new DataTransfer(),e=new ClipboardEvent("copy",{clipboardData:v,bubbles:true,cancelable:true});document.dispatchEvent(e);window.kopya={duz:v.getData("text/plain"),html:v.getData("text/html")};return e.defaultPrevented};
    navigator.clipboard.writeText=async(x)=>{window.kopya={duz:x}}`)
  const calisiyor = async () => Object.keys((await api("GET", "/api/session/active")).v.data).length > 0
  const gonder = async (metin, bekleme = true) => { const n = gelen.length; await js(`const a=document.querySelector("#girdi");a.value=${J(metin)};a.dispatchEvent(new Event("input"));document.querySelector("#gonder").click()`); for (let i = 0; i < 100 && (gelen.length === n || (bekleme && (await calisiyor()))); i++) await sl(150); await sl(500) }
  const tamamla = async () => { for (let i = 0; i < 60; i++) { const oturum = Object.keys((await api("GET", "/api/session/active")).v.data)[0]; if (!oturum) return sl(500); for (const p of (await api("GET", `/api/session/${oturum}/permission`)).v.data ?? []) await api("POST", `/api/session/${oturum}/permission/${p.id}/reply`, { decision: "once" }); await sl(200) } }

  console.log("== haber verme")
  await gonder("KOMUT çalıştır", false); ok("pencere öndeyken bildirim çıkmadı", await bekle('document.querySelector("#akis .kart")', 15) && (await js("return bildirimler.length")) === 0); await tamamla()
  await js("window.onde=false"); await gonder("KOMUT bir daha", false); ok("onay beklerken haber verdi", await bekle('bildirimler.some((x)=>x[0]==="Ajan onayınızı bekliyor"&&/komut çalıştırmak istiyor/.test(x[1]))', 15), await js("return bildirimler")); ok("pencere başlığı da işaretlendi", (await js("return document.title")).startsWith("● Ajan onayınızı bekliyor"))
  await js("const g=Date.now;Date.now=()=>g()+60000"); await tamamla(); ok("uzun iş bitince haber verdi", await bekle('bildirimler.some((x)=>x[0]==="İş bitti")', 10), await js("return bildirimler"))
  await js('sonBildirim.onclick();window.onde=true;dispatchEvent(new Event("focus"))'); ok("pencereye dönünce işaret kalktı", (await js("return document.title")) === "Kurum Ajan")
  await js('window.onde=false;Notification.permission="default";bildirimler.length=0'); await gonder("KOMUT üçüncü", false); ok("izin yoksa pencerede soruldu", await bekle('/bildirimi göstereyim mi/.test(document.querySelector("#ustbilgi").innerText)', 15)); await resim("1-haber"); await tikla("Göster", 'document.querySelector("#ustbilgi")'); ok("tarayıcı izni istendi, şerit kapandı", (await js("return window.soruldu")) && (await bekle('!/bildirimi göstereyim/.test(document.querySelector("#ustbilgi").innerText)', 5))); await tamamla()
  await api("PUT", "/api/kurum/ayar", { haber: false }); await js('document.querySelector("#ayarlar").click()'); await sl(500); await js('document.querySelector("#ayarlar").click();bildirimler.length=0'); await bekle('document.querySelector("#girdi")', 8); await gonder("KOMUT dördüncü", false); await bekle('document.querySelector("#akis .kart")', 15); ok("kapatılınca sustu", (await js("return bildirimler.length")) === 0); await tamamla(); await js("window.onde=true")

  console.log("== parça parça geri alma")
  await js('document.querySelector("#yeni").click()'); await sl(300); await gonder("DUZENLE", false); await tamamla(); ok("ajan dosyayı değiştirdi", oku().includes("alan5 = 55;"))
  await js('document.querySelectorAll("#akis details.arac").forEach((x)=>x.open=true)'); ok("kartta parça düğmesi", await bekle('[...document.querySelectorAll("#akis .parca button")].some((b)=>b.textContent==="Bu parçayı geri al")', 8), await icerik("#akis")); await resim("2-parca")
  await tikla("Bu parçayı geri al"); ok("geri alındı", (await bekle('[...document.querySelectorAll("#akis .parca button")].some((b)=>b.textContent==="Yeniden uygula")', 8)) && oku() === ILK, oku().slice(0, 300)); await tikla("Yeniden uygula"); await bekle('[...document.querySelectorAll("#akis .parca button")].some((b)=>b.textContent==="Bu parçayı geri al")', 8); ok("yeniden uygulandı", oku().includes("alan5 = 55;")); await tikla("Bu parçayı geri al"); await bekle('document.querySelector("#akis .parca.alindi")', 8)
  await gonder("COKLU yap", false); await tamamla(); ok("ajana geri alındığı söylendi", /elle geri aldım/.test(gelen.at(-1)) && /src\/Limit\.java, \d+\. satır çevresi/.test(gelen.at(-1)), gelen.at(-1)); await gonder("KOMUT son", false); await tamamla(); ok("not bir kez gitti", !/elle geri aldım/.test(gelen.at(-1)))
  await tikla("Değişiklikler"); ok("sohbetteki bütün değişiklikler parçalı", await bekle('document.querySelectorAll("#klasor details.arac").length===2', 8), await icerik("#klasor")); await js('document.querySelectorAll("#klasor details").forEach((x)=>x.open=true)'); await resim("3-degisiklikler"); await resim("3-degisiklikler-koyu", true)
  await js('const k=[...document.querySelectorAll("#klasor details")].find((x)=>/Limit/.test(x.querySelector("b").textContent));[...k.querySelectorAll(".parca button")][1].click()'); ok("ortadaki parça geri alındı, ötekiler kaldı", (await bekle('[...document.querySelectorAll("#klasor details")].find((x)=>/Limit/.test(x.querySelector("b").textContent))?.querySelectorAll(".parca").length===2', 8)) && /alan20 = 20;/.test(oku()) && /alan5 = 55;/.test(oku()) && /alan35 = 350;/.test(oku()), oku()); ok("kalan parçalar yine geri alınabiliyor", (await js('return [...document.querySelectorAll("#klasor .parca button")].map((b)=>b.textContent).join()')) === "Bu parçayı geri al,Bu parçayı geri al,Dosyayı kaldır", await js('return [...document.querySelectorAll("#klasor .parca button")].map((b)=>b.textContent).join()'))
  await tikla("Dosyayı kaldır", 'document.querySelector("#klasor")'); ok("oluşturulan dosya çöpe taşındı", (await bekle('document.querySelectorAll("#klasor details.arac").length===1', 8)) && !fs.existsSync(path.join(PROJE, "src/Yeni.java")) && fs.readdirSync(path.join(K, "veri/cop")).some((x) => x.endsWith("Yeni.java"))); await tikla("Dosyadaki hepsini geri al", 'document.querySelector("#klasor")'); ok("dosyadaki hepsi geri alındı", (await bekle('/Değişen dosya yok/.test(document.querySelector("#klasor").innerText)', 8)) && oku() === ILK && git("status", "--porcelain") === ""); await tikla("Kapat", 'document.querySelector("#klasor")')

  fs.writeFileSync(F, ILK.replace("alan10 = 10;", "alan10 = 100;").replace("alan30 = 30;", "alan30 = 300;")); await js('document.querySelector("[data-panel=git]").click()'); await bekle('document.querySelector("#gitListe .ad")', 10); await js('document.querySelector("#gitListe .ad").click()')
  // Dar görünüm: imleç değişen satıra konur, kısayola basılır. Olaylar yalnızca görünmez tarayıcıya gider.
  // Fark hesaplanınca satırlar kayar; yer, iki ölçüm aynı çıkınca kullanılır.
  await bekle('document.querySelector("#fark .char-insert") && [...document.querySelectorAll("#fark .editor.modified .view-line")].some((x)=>/alan10.=.100/.test(x.textContent))', 20); let satir; for (let i = 0, once = ""; i < 40; i++) { satir = await js('const x=[...document.querySelectorAll("#fark .editor.modified .view-line")].find((y)=>/alan10.=.100/.test(y.textContent)).getBoundingClientRect();return [x.left+60,x.top+x.height/2]'); if (once === satir.join()) break; once = satir.join(); await sl(250) }
  for (const type of ["mousePressed", "mouseReleased"]) await edge.cdp("Input.dispatchMouseEvent", { type, x: satir[0], y: satir[1], button: "left", clickCount: 1 }); const tus = async (key, code) => { for (const type of ["keyDown", "keyUp"]) await edge.cdp("Input.dispatchKeyEvent", { type, modifiers: 2, key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: code }) }
  await tus("k", 75); await tus("r", 82); ok("düzenleyicide imleçteki değişiklik geri alındı", await bekle('[...document.querySelectorAll("#fark .editor.modified .view-line")].some((x)=>/alan10.=.10;/.test(x.textContent))', 8) && !(await js('return [...document.querySelectorAll("#fark .editor.modified .view-line")].some((x)=>/alan10.=.100/.test(x.textContent))'))); await tus("s", 83); for (let i = 0; i < 20 && oku().includes("alan10 = 100;"); i++) await sl(200); ok("kaydedince yalnızca o parça döndü", oku() === ILK.replace("alan30 = 30;", "alan30 = 300;"))
  await edge.cdp("Emulation.setDeviceMetricsOverride", { width: 1900, height: 900, deviceScaleFactor: 1, mobile: false }); const okVar = await bekle('document.querySelector("#fark .revertButton")', 15); await resim("3-duzenleyici"); if (okVar) await js('document.querySelector("#fark .revertButton").click()'); ok("geniş görünümde ok değişikliği geri alıyor", okVar && (await bekle('[...document.querySelectorAll("#fark .editor.modified .view-line")].some((x)=>/alan30.=.30;/.test(x.textContent))', 8))); await tus("s", 83); for (let i = 0; i < 20 && oku() !== ILK; i++) await sl(200); ok("dosya ilk haline döndü", oku() === ILK); await edge.cdp("Emulation.clearDeviceMetricsOverride")
  fs.writeFileSync(F, ILK); await js('document.querySelector("[data-panel=sohbetler]").click()')

  console.log("== dışa aktarma")
  await js('document.querySelector("#yeni").click()'); await sl(300); await gonder("Limit hesabını düzelt, parola: Kotu-Parola-55"); await tikla("Dışa aktar"); await bekle('document.querySelector(".onizleme textarea")', 8); const jira = await js('return document.querySelector(".onizleme textarea").value')
  ok("Jira biçimi", jira === "h2. Sonuç\n\nLimit hesabı *düzeltildi*; {{alan\\_1}} ve {{\\{musteri\\}}} alanları okundu. Ayrıntı: [kayıt|https://jira.kurum.local/LIM-1]\n\n{code:java}\nint x = 1; // {deneme}\n{code}\n\n||Alan||Değer||\n|limit|500|\n\n# Oku\n#* alt madde\n# Yaz\n\nBağlantı: password=**** ile açıldı.", jira); ok("gizlenen parola söylendi", /1 yerde parola/.test(await icerik("#klasor"))); await resim("4-aktar")
  await tikla("Kopyala", 'document.querySelector("#klasor")'); ok("kopyalandı", (await js("return kopya.duz")) === jira)
  const secim = (i, v) => js(`const s=document.querySelectorAll("#klasor select")[${i}];s.value=${J(v)};s.dispatchEvent(new Event("change"))`); await secim(1, "zengin"); await bekle('document.querySelector(".onizleme table")', 8); await tikla("Kopyala", 'document.querySelector("#klasor")'); const z = await js("return kopya"); ok("Word ve Outlook için biçimli", /<table style="border-collapse:collapse">/.test(z.html) && /<strong>düzeltildi<\/strong>/.test(z.html) && !/Cok-Gizli/.test(z.html + z.duz) && !/\*\*düzeltildi/.test(z.duz), z)
  await secim(1, "md"); await secim(0, "hepsi"); await bekle('/## Soru/.test(document.querySelector(".onizleme textarea")?.value)', 8); const md = await js('return document.querySelector(".onizleme textarea").value'); ok("bütün sohbet, sorudaki parola da gizli", /# Limit düzeltmesi/.test(md) && /## Soru\n\nLimit hesabını düzelt, parola: \*\*\*\*/.test(md) && /## Yanıt/.test(md), md)
  await tikla("Dosyaya kaydet", 'document.querySelector("#klasor")'); await bekle('/Kaydedildi: /.test(document.querySelector("#klasor").innerText)', 8); const dosya = /Kaydedildi: (.+)/.exec(await icerik("#klasor"))?.[1].trim(); ok("dosyaya kaydedildi", dosya?.endsWith(".md") && fs.readFileSync(dosya, "utf8").includes("## Yanıt") && !fs.readFileSync(dosya, "utf8").includes("Kotu-Parola"), dosya); await tikla("Kapat", 'document.querySelector("#klasor")')

  console.log("== kullanım özeti")
  await js('document.querySelector("#ayarlar").click()'); await bekle('document.querySelector(".sekmeler")', 8); await tikla("Kullanım"); const cer = 'document.querySelector("iframe.rapor")?.contentDocument?.body'; ok("özet açıldı", await bekle(`${cer}?.innerText.includes("kullanım özeti")`, 10), edge.hatalar); const o = await js(`return ${cer}.innerText`), isler = gelen.length
  ok("sayılar kayıtla aynı", new RegExp(`Verilen iş\\s*${isler}\\s*3 sohbette`).test(o) && /Kullanılan gün\s*1 \/ 30/.test(o) && /Değiştirilen dosya\s*2\s*\+\d+ −\d+ satır/.test(o) && new RegExp(`limit-servis\\s+3\\s+${isler}\\s`).test(o), [isler, o]); ok("işlemler ve geri alma sayıldı", /Dosya değiştirme\s+3\s+0/.test(o) && /Komut çalıştırma\s+5\s+0/.test(o) && /elle geri aldığı değişiklik parçası\s+[45]/.test(o), o)
  ok("grafikte tek sütun, değeri üstüne gelince okunuyor", (await js(`return ${cer}.querySelectorAll("svg path").length`)) === 1 && (await js(`return ${cer}.querySelector("svg path title").textContent`)).endsWith(`: ${isler} iş`)); await resim("5-kullanim"); await tikla("Dosyaya kaydet"); await sl(500); const ozet = fs.readdirSync(path.join(K, "veri/disa-aktarilan")).find((x) => x.startsWith("kullanim-ozeti")); ok("özet dosyası dışarıya bağlanmıyor", ozet && !/(src|href)=|@import|url\(|<script/i.test(fs.readFileSync(path.join(K, "veri/disa-aktarilan", ozet), "utf8")))
  await js('const s=document.querySelector("#ekran select");s.value="7";s.dispatchEvent(new Event("change"))'); ok("dönem değişti", await bekle(`/Kullanılan gün\\s*1 \\/ 7/.test(${cer}?.innerText)`, 8))

  ok("arayüzde hata yok", edge.hatalar.length === 0, edge.hatalar); if (srvHata.trim()) console.log("  sunucu:", srvHata.slice(-600))
  bitir()
})().catch((e) => { console.log("istisna", e); hata++; bitir() })
