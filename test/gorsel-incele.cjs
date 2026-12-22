// Sohbete eklenen görüntü: GLM, gorsel_incele aracıyla göz modeline sorar, yanıtla işe devam eder.
// Ayrıca göz modelinin sunucunun listesinden kendiliğinden bulunması, silinince geri gelmemesi ve başka adresten eklenmesi.
// Eklenti sunucusuyla: node -r ./node-kip.cjs gorsel-incele.cjs
const { spawn } = require("child_process"), fs = require("fs"), path = require("path"), http = require("http"), zlib = require("zlib")
const T = __dirname, B = "http://127.0.0.1:4770", PR = path.join(T, "proje")
fs.mkdirSync(path.join(PR, "target"), { recursive: true })
const RENK = { kirmizi: [220, 20, 30], yesil: [20, 160, 60], mavi: [30, 90, 220], sari: [245, 210, 20] }
const AD = { kirmizi: "kırmızı", yesil: "yeşil", mavi: "mavi", sari: "sarı" }
function png(w, h, renk) {
  const ham = Buffer.alloc(h * (1 + w * 3))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) ham.set(RENK[renk], y * (1 + w * 3) + 1 + x * 3)
  const parca = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), u = Buffer.alloc(4), c = Buffer.alloc(4); u.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([u, b, c]) }
  const bas = Buffer.alloc(13); bas.writeUInt32BE(w, 0); bas.writeUInt32BE(h, 4); bas[8] = 8; bas[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), parca("IHDR", bas), parca("IDAT", zlib.deflateSync(ham)), parca("IEND", Buffer.alloc(0))])
}
function renkOku(buf) {
  let p = 8; const idat = []
  while (p < buf.length) { const n = buf.readUInt32BE(p), t = buf.toString("latin1", p + 4, p + 8); if (t === "IDAT") idat.push(buf.subarray(p + 8, p + 8 + n)); p += 12 + n }
  const w = buf.readUInt32BE(16), ham = zlib.inflateSync(Buffer.concat(idat))
  const oku = (x) => { const r = [...ham.subarray(1 + x * 3, 4 + x * 3)]; return Object.keys(RENK).find((k) => RENK[k].every((v, i) => Math.abs(v - r[i]) < 10)) ?? "bilinmiyor" }
  return [oku(0), oku(w - 1)]
}
fs.writeFileSync(path.join(PR, "target", "hata.png"), png(40, 30, "mavi"))
fs.writeFileSync(path.join(PR, "notlar.md"), "metin\n")
let sira = 0, gozIstekleri = [], araclar = [], denenen = [], gozVar = false
const GORMEYEN = "acme/Kor-VL-7B", GOREN = "acme/Qwen3.6-35B-A3B-AWQ"
const LLM = http.createServer((q, r) => {
  let b = ""
  q.on("data", (c) => (b += c)).on("end", () => {
    if (q.url.endsWith("/models")) return r.end(JSON.stringify({ data: [{ id: "glm-5.3", max_model_len: 262144 }, { id: "acme/Kod-Next" }, ...(gozVar ? [{ id: GOREN, max_model_len: 131072 }, { id: GORMEYEN }] : [])] }))
    const J = JSON.parse(b), M = J.messages
    if (J.model === GORMEYEN) { denenen.push(GORMEYEN); r.statusCode = 400; return r.end('{"error":{"message":"not a multimodal model"}}') }
    const gorselli = Array.isArray(M[0]?.content) && M[0].content.some((x) => x.type === "image_url")
    if (J.model === GOREN && gorselli) {
      const icerik = M[0].content, resim = icerik.find((x) => x.type === "image_url"), soru = icerik.find((x) => x.type === "text").text
      const [renk, sag] = renkOku(Buffer.from(resim.image_url.url.split(",")[1], "base64")), deneme = /sol yarı/i.test(soru)
      if (deneme) denenen.push(GOREN)
      gozIstekleri.push({ auth: q.headers.authorization, dusunme: J.chat_template_kwargs?.enable_thinking, soru: (/as you can: (.*)/.exec(soru)?.[1] ?? soru).slice(0, 160), renk, akis: J.stream })
      const metin = deneme ? `${AD[renk]}, ${AD[sag]}` : /renk|rengi/i.test(/as you can: (.*)/.exec(soru)?.[1] ?? soru) ? (renk === "kirmizi" ? "kırmızı" : renk === "yesil" ? "Resim yeşil renkte." : `Resim ${renk} renkte.`) : `Ekranda "Bağlantı reddedildi" hata kutusu var. Zemin ${renk}.`
      if (J.stream) { r.setHeader("content-type", "text/event-stream"); r.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: { content: metin }, finish_reason: null }] }) + "\n\n"); r.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) + "\n\n"); return r.end("data: [DONE]\n\n") }
      r.setHeader("content-type", "application/json"); return r.end(JSON.stringify({ choices: [{ message: { content: metin } }] }))
    }
    if (J.tools) araclar = J.tools.map((t) => t.function.name)
    const ku = M.findLastIndex((m) => m.role === "user"), ic = M[ku].content, metin = typeof ic === "string" ? ic : ic.map((x) => x.text ?? "").join("")
    const sonuclar = M.slice(ku).filter((m) => m.role === "tool").map((m) => String(typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
    const ek = /\[Görsel: (ek-[\w-]+\.\w+)\]/.exec(metin)?.[1]
    let a = null
    if (J.tools && ek) a = [{ gorsel: ek, soru: "Ekrandaki hata mesajı ne?" }, { gorsel: ek, soru: "Resmin rengi ne?" }][sonuclar.length]
    else if (J.tools && metin.includes("PROJEDOSYA")) a = sonuclar.length ? null : { gorsel: "target/hata.png", soru: "Resmin rengi ne?" }
    else if (J.tools && metin.includes("DISARI")) a = sonuclar.length ? null : { gorsel: "../../gizli.png" }
    else if (J.tools && metin.includes("METINDOSYA")) a = sonuclar.length ? null : { gorsel: "notlar.md" }
    r.setHeader("content-type", "text/event-stream")
    const S = (d, f = null) => r.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: d, finish_reason: f }] }) + "\n\n")
    if (a && J.tools?.some((t) => t.function.name === "gorsel_incele")) { S({ tool_calls: [{ index: 0, id: "c" + ++sira, type: "function", function: { name: "gorsel_incele", arguments: JSON.stringify(a) } }] }); S({}, "tool_calls") }
    else if (!J.tools) { S({ content: "Başlık" }); S({}, "stop") }
    else if (J.tools?.some((t) => t.function.name === "dosya_oku") && M.at(-1).role === "tool") { S({ content: "mavi-kalem-42" }); S({}, "stop") }
    else if (J.tools?.some((t) => t.function.name === "dosya_oku")) { S({ tool_calls: [{ index: 0, id: "p1", type: "function", function: { name: "dosya_oku", arguments: '{"yol":"ornek.txt"}' } }] }); S({}, "tool_calls") }
    else { S({ content: "SONUÇ: " + sonuclar.join(" | ").slice(0, 500) }); S({}, "stop") }
    r.end("data: [DONE]\n\n")
  })
}).listen(9351, "127.0.0.1")
const srv = spawn(path.join(T, "../paket/kurum-ajan.exe"), ["serve", "--port", "4770"], { env: { ...process.env, OPENCODE_PASSWORD: "p", KURUM_VERI: path.join(T, "veri-gorsel-" + Date.now()) }, cwd: T, stdio: "ignore" })
const H = { authorization: "Basic " + Buffer.from("opencode:p").toString("base64"), "content-type": "application/json" }
const api = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b && JSON.stringify(b) }); const t = await r.text(); try { return JSON.parse(t) } catch { return t } }
const sl = (ms) => new Promise((r) => setTimeout(r, ms))
let hata = 0
const ok = (n, c, x = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : JSON.stringify(x)?.slice(0, 900)); if (!c) hata++ }
const bitir = () => { srv.kill(); LLM.close(); console.log(hata ? `${hata} HATA` : "GÖRSEL İNCELEME: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0) }
setTimeout(() => { console.log("süre doldu"); hata++; bitir() }, 85000)
;(async () => {
  for (let i = 0; i < 150; i++) { if (await fetch(B + "/api/info", { headers: H }).then((r) => r.ok, () => false)) break; await sl(200) }
  const GLM = { id: "g", name: "G", baseURL: "http://127.0.0.1:9351/v1", model: "glm-5.3", modelName: "GLM", context: 262144, output: 8000, tools: true, key: "anahtar-A" }
  await api("PUT", "/api/kurum/llm", GLM)
  const loc = "location[directory]=" + encodeURIComponent(PR)
  for (let i = 0; i < 40; i++) { if ((await api("GET", "/api/model?" + loc))?.data?.length) break; await sl(200) }
  const kos = async (text, cevap = "once") => {
    const s = (await api("POST", "/api/session", { agent: "build", model: { providerID: "g", id: "glm-5.3" }, location: { directory: PR } })).data.id
    await api("POST", `/api/session/${s}/prompt`, { text })
    const izin = []; let bos = 0
    for (let i = 0; i < 200 && bos < 3; i++) { await sl(120); for (const q of (await api("GET", `/api/session/${s}/permission`)).data ?? []) { izin.push(q.action + ":" + q.resources.join("|")); await api("POST", `/api/session/${s}/permission/${q.id}/reply`, { decision: cevap }) } bos = i > 3 && !(await api("GET", "/api/session/active")).data[s] ? bos + 1 : 0 }
    const m = (await api("GET", `/api/session/${s}/message?limit=30&order=asc`)).data
    return { izin, t: m.flatMap((x) => x.content ?? []).filter((p) => p.type === "tool"), son: m.filter((x) => x.type === "assistant").flatMap((x) => x.content).filter((p) => p.type === "text").map((p) => p.text).join(" ") }
  }
  const bekleGoz = async () => { let d; for (let i = 0; i < 80; i++) { d = await api("GET", "/api/kurum/durum"); if (d.gozArama.durum !== "araniyor") break; await sl(120) } return d }
  // 1) Sunucuda görsel model yokken: nedeni yazar, araç sunulmaz
  let d = await bekleGoz()
  ok("masaüstü ve görsel kip açık geliyor", d.ayar.masaustu === true && d.ayar.gorsel === true, d.ayar)
  ok("listede görsel model yoksa nedeni yazıyor", d.goz === false && d.gozArama.durum === "yok" && /görsel okuyabilen bulunamadı/.test(d.gozArama.ayrinti), d.gozArama)
  await kos("merhaba"); ok("göz yokken gorsel_incele sunulmuyor", araclar.length > 0 && !araclar.includes("gorsel_incele"), araclar)
  // 2) Yalnızca ana model kaydedilir; göz sunucunun listesinden bulunur, gerçekten görüp görmediği denenir
  gozVar = true; gozIstekleri = []
  await api("PUT", "/api/kurum/llm", GLM); d = await bekleGoz()
  const goz = d.llm.find((m) => m.images)
  ok("ana model kaydedilince göz kendiliğinden eklendi", d.goz === true && d.ayar.goz === "kurum-goz/" + GOREN && d.gozArama.durum === "bulundu", [d.ayar.goz, d.gozArama])
  ok("görüntü okuyamayan model denendi ve elendi", denenen.join() === [GORMEYEN, GOREN].join(), denenen)
  ok("denemede ana modelin anahtarı kullanıldı, düşünme kapalı", gozIstekleri.at(-1)?.auth === "Bearer anahtar-A" && gozIstekleri.at(-1).dusunme === false, gozIstekleri.at(-1))
  ok("bağlamı listeden aldı, anahtarı kaydetti", goz?.context === 131072 && goz.hasKey === true && goz.modelName === "Qwen3.6-35B-A3B-AWQ", goz)
  ok("ana model varsayılan kaldı", d.llm.find((m) => m.default)?.id === "g", d.llm)
  ok("bulundu bilgisi bir kez veriliyor", (await api("GET", "/api/kurum/durum")).gozArama.durum === "bos")
  // Kullanıcı silerse geri gelmez; isterse yalnızca adresi yazıp yeniden bağlar
  await api("DELETE", "/api/kurum/llm", { id: "kurum-goz", model: GOREN }); await api("PUT", "/api/kurum/llm", GLM); d = await bekleGoz()
  ok("silinen göz kendiliğinden geri gelmedi", d.goz === false && d.ayar.goz === "" && !d.llm.some((m) => m.images), d.ayar)
  let r = await api("POST", "/api/kurum/goz-bul", { baseURL: "http://127.0.0.1:9351/bos" , model: "yok-boyle" })
  ok("bulunamayınca nedeni döndü", /yok-boyle/.test(r.error ?? ""), r)
  r = await api("POST", "/api/kurum/goz-bul", { baseURL: "https://example.com/v1" }); ok("dış adres reddedildi", !!r.error, r)
  r = await api("POST", "/api/kurum/goz-bul", { baseURL: GLM.baseURL + "/chat/completions" })
  ok("yalnızca adresle yeniden bağlandı", r.model === GOREN && (await api("GET", "/api/kurum/durum")).goz === true, r)
  r = await api("POST", "/api/kurum/test", { ...goz, body: undefined, thinking: "off" })
  ok("bağlantı testinde görüntü okuma adımı geçti", r.steps.some((s) => s.name === "Görüntü okuma" && s.ok), r.steps)
  await api("POST", "/api/location/reload"); await sl(400)
  // 3) Ek yükleme
  r = await api("POST", "/api/kurum/ek", { veri: "data:image/png;base64," + png(60, 40, "kirmizi").toString("base64") }); const ad = r.ad
  ok("görüntü eklendi", /^ek-[\w-]+\.png$/.test(ad ?? ""), r)
  ok("eklenen görüntü geri okunuyor", (await fetch(`${B}/api/kurum/ek?ad=${ad}`, { headers: H })).headers.get("content-type") === "image/png")
  ok("görüntü olmayan veri reddedildi", !!(await api("POST", "/api/kurum/ek", { veri: "data:text/html;base64,PGI+" })).error)
  ok("ek adıyla dosya yolu okunamıyor", (await fetch(`${B}/api/kurum/ek?ad=..%2F..%2Fayar%2Fopencode.json`, { headers: H })).status === 404)
  // 4) Asıl akış: kullanıcı görüntü ekler, GLM iki soru sorar, yanıtla işini bitirir
  gozIstekleri = []
  let k = await kos(`Bu hatayı çöz\n[Görsel: ${ad}]`)
  ok("GLM görüntüyü iki kez inceletti", k.t.length === 2 && k.t.every((x) => x.name === "gorsel_incele" && x.state.status === "completed"), k.t.map((x) => [x.name, x.state.input, x.state.error]))
  ok("göz modeli doğru görüntüye ve soruya baktı", gozIstekleri.length === 2 && gozIstekleri.every((x) => x.renk === "kirmizi") && /hata mesajı/.test(gozIstekleri[0].soru) && /rengi/.test(gozIstekleri[1].soru), gozIstekleri)
  ok("yanıtlar GLM'e döndü ve iş bitti", /Bağlantı reddedildi/.test(k.son) && /kırmızı/.test(k.son), k.son)
  ok("eklenen görüntü için izin sorulmadı", k.izin.length === 0, k.izin)
  ok("göz isteği de ağ kilidinden ve anahtarla geçti", gozIstekleri.every((x) => x.auth === "Bearer anahtar-A"), gozIstekleri)
  // 5) Projedeki görüntü (örneğin UI testinin hata ekranı), proje dışı ve görüntü olmayan dosya
  k = await kos("PROJEDOSYA target altındaki ekranı incele"); ok("projedeki görüntü incelendi", /mavi/.test(k.son) && k.t[0]?.state.status === "completed", [k.son, k.t[0]?.state])
  k = await kos("DISARI", "reject"); ok("proje dışındaki dosya için izin istendi, reddedilince bakılmadı", k.izin.some((x) => x.startsWith("external_directory")) && k.t[0]?.state.status !== "completed", [k.izin, k.t[0]?.state.error])
  k = await kos("METINDOSYA"); ok("görüntü olmayan dosya reddedildi", /görüntü dosyası değil/.test(k.t[0]?.state.error?.message ?? ""), k.t[0]?.state)
  bitir()
})().catch((e) => { console.log("istisna", e); hata++; bitir() })
