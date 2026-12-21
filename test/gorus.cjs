// Görsel kip (ekranı gören computer use) ve "Hiç sorma" modu, gerçek pencerede. Göz modeli sahtedir ama görüntünün piksellerine gerçekten bakar.
// Fareyi oynatır. Eklenti sunucusuyla: node -r ./node-kip.cjs gorus.cjs
const { spawn, execFileSync } = require("child_process"), fs = require("fs"), path = require("path"), http = require("http"), zlib = require("zlib")
const T = __dirname, B = "http://127.0.0.1:4750", PR = path.join(T, "proje"), G = path.join(T, "proje-form")
fs.mkdirSync(PR, { recursive: true }); fs.mkdirSync(G, { recursive: true })
const RENK = { mavi: [30, 90, 220], yesil: [20, 160, 60], alan: [250, 220, 90], pembe: [220, 30, 200] }
function coz(buf) {
  let p = 8, w, h, tip; const idat = []
  while (p < buf.length) { const n = buf.readUInt32BE(p), t = buf.toString("latin1", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + n); if (t === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); tip = d[9] } if (t === "IDAT") idat.push(d); p += 12 + n }
  const k = tip === 6 ? 4 : 3, ham = zlib.inflateSync(Buffer.concat(idat)), s = w * k, px = Buffer.alloc(s * h)
  for (let y = 0, q = 0; y < h; y++) { const f = ham[q++]; for (let x = 0; x < s; x++) { const a = x >= k ? px[y * s + x - k] : 0, b = y ? px[(y - 1) * s + x] : 0, c = x >= k && y ? px[(y - 1) * s + x - k] : 0; let v = ham[q++]; if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1; else if (f === 4) { const r = a + b - c, i = Math.abs(r - a), j = Math.abs(r - b), l = Math.abs(r - c); v += i <= j && i <= l ? a : j <= l ? b : c } px[y * s + x] = v } }
  return { w, h, renk: (x, y) => [px[y * s + x * k], px[y * s + x * k + 1], px[y * s + x * k + 2]] }
}
function png(w, h, kutular) {
  const ham = Buffer.alloc(h * (1 + w * 3), 245)
  for (let y = 0; y < h; y++) ham[y * (1 + w * 3)] = 0
  for (const [ad, X, Y, W, H] of kutular) for (let y = Y; y < Y + H; y++) for (let x = X; x < X + W; x++) Buffer.from(RENK[ad]).copy(ham, y * (1 + w * 3) + 1 + x * 3)
  const parca = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), u = Buffer.alloc(4), c = Buffer.alloc(4); u.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([u, b, c]) }
  const bas = Buffer.alloc(13); bas.writeUInt32BE(w, 0); bas.writeUInt32BE(h, 4); bas[8] = 8; bas[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), parca("IHDR", bas), parca("IDAT", zlib.deflateSync(ham)), parca("IEND", Buffer.alloc(0))]).toString("base64")
}
const benzer = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 14)
const merkez = (r, ad) => { let n = 0, sx = 0, sy = 0; for (let y = 0; y < r.h; y += 3) for (let x = 0; x < r.w; x += 3) if (benzer(r.renk(x, y), RENK[ad])) { n++; sx += x; sy += y } return n > 40 ? [sx / n, sy / n] : null }
let gozSayi = 0, sira = 0, sonArac, uyumsuz = false, pikselModu = false, kor1 = false
const LLM = http.createServer((q, r) => {
  let b = ""
  q.on("data", (c) => (b += c)).on("end", () => {
    if (q.url.endsWith("/models")) return r.end('{"data":[{"id":"glm-5.3"},{"id":"qwen-goz"}]}')
    const J = JSON.parse(b), M = J.messages
    if (J.model === "qwen-goz") {
      gozSayi++
      const [resim, yazi] = M[0].content, im = coz(Buffer.from(resim.image_url.url.split(",")[1], "base64")), p = yazi.text
      const cevap = (t) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ choices: [{ message: { content: t } }] })) }
      const ad = Object.keys(RENK).find((x) => new RegExp(x, "i").test(/element: "(.*)"|it is "(.*?)"/.exec(p)?.slice(1).join("") ?? ""))
      if (p.includes("red cross")) { const c = im.renk(Math.min(im.w - 1, (im.w >> 1) + 9), Math.min(im.h - 1, (im.h >> 1) + 9)); const g = Object.keys(RENK).find((x) => benzer(c, RENK[x])); return cevap(JSON.stringify({ label: g ?? "boşluk", matches: !uyumsuz && g === ad })) }
      if (p.includes("Find this") && kor1) return cevap('{"found": true, "x": 500, "y": 500, "label": "?"}')
      if (p.includes("Find this")) { const m = ad && merkez(im, ad); const px = p.includes("in pixels"); return cevap(m ? "İşte:\n```json\n" + JSON.stringify({ found: true, x: Math.round(px || pikselModu ? m[0] : (m[0] / im.w) * 1000), y: Math.round(px || pikselModu ? m[1] : (m[1] / im.h) * 1000), label: ad }) + "\n```" : '{"found": false, "reason": "yok"}') }
      return cevap("Görünen kutular: " + Object.keys(RENK).filter((x) => merkez(im, x)).join(", "))
    }
    const ku = M.findLastIndex((m) => m.role === "user"), istek = JSON.stringify(M[ku].content), ar = M.slice(ku).filter((m) => m.role === "tool")
    r.setHeader("content-type", "text/event-stream")
    const S = (d, f = null) => r.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: d, finish_reason: f }] }) + "\n\n")
    sonArac = J.tools?.find((t) => t.function.name === "desktop") ?? sonArac
    const adim = /ADIM (\{.*?\})(?= SON)/.exec(M[ku].content?.[0]?.text ?? M[ku].content ?? "")?.[1]
    const KOR = [{ action: "look", window: "Kurum Kör Uygulama" }, { action: "click", target: "mavi düğme" }, { action: "type", target: "sarı alan", text: "Ayşe 42" }, { action: "click", target: "yesil düğme" }]
    let a
    if (!J.tools) a = "Baslik"
    else if (adim) a = ar.length ? "bitti" : JSON.parse(adim)
    else if (istek.includes("KORUYG")) a = KOR[ar.length] ?? "bitti"
    else a = "bitti"
    if (typeof a === "string") { S({ content: a }); S({}, "stop") } else { S({ tool_calls: [{ index: 0, id: "c" + ++sira, type: "function", function: { name: "desktop", arguments: JSON.stringify(a) } }] }); S({}, "tool_calls") }
    r.end("data: [DONE]\n\n")
  })
}).listen(9010, "127.0.0.1")
const OLAY = path.join(G, "kor-olay.txt"); fs.writeFileSync(OLAY, "")
const KOR = path.join(G, "KorUygulama.exe")
execFileSync(path.join(process.env.SystemRoot, "Microsoft.NET/Framework64/v4.0.30319/csc.exe"), ["/nologo", "/target:winexe", "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", "/out:" + KOR, path.join(T, "kor-form.cs")])
const kor = spawn(KOR, [OLAY], { stdio: "ignore" })
const srv = spawn(path.join(T, "../paket/kurum-ajan.exe"), ["serve", "--port", "4750"], { env: { ...process.env, OPENCODE_PASSWORD: "p", KURUM_VERI: path.join(T, "veri-gorus-" + Date.now()) }, cwd: T, stdio: "ignore" })
const H = { authorization: "Basic " + Buffer.from("opencode:p").toString("base64"), "content-type": "application/json" }
const api = async (m, u, b) => { const r = await fetch(B + u, { method: m, headers: H, body: b && JSON.stringify(b) }); const t = await r.text(); try { return JSON.parse(t) } catch { return t } }
const sl = (ms) => new Promise((r) => setTimeout(r, ms))
let hata = 0
const ok = (n, c, x = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : JSON.stringify(x)?.slice(0, 1100)); if (!c) hata++ }
const bitir = () => { srv.kill(); kor.kill(); LLM.close(); console.log(hata ? `${hata} HATA` : "GÖRSEL KİP: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0) }
setTimeout(() => { console.log("süre doldu"); hata++; bitir() }, 100000)
;(async () => {
  for (let i = 0; i < 150; i++) { if (await fetch(B + "/api/info", { headers: H }).then((r) => r.ok, () => false)) break; await sl(200) }
  const L = { id: "g", name: "G", baseURL: "http://127.0.0.1:9010/v1", model: "glm-5.3", modelName: "GLM", context: 262144, output: 8000, tools: true }
  await api("PUT", "/api/kurum/llm", L); await api("PUT", "/api/kurum/llm", { ...L, id: "q", model: "qwen-goz", modelName: "Qwen", context: 131072, images: true })
  ok("metin modeli göz olarak seçilemez", !!(await api("PUT", "/api/kurum/ayar", { goz: "g/glm-5.3" })).error)
  await api("PUT", "/api/kurum/ayar", { masaustu: true, gorsel: true, goz: "q/qwen-goz" })
  const loc = "location[directory]=" + encodeURIComponent(PR)
  for (let i = 0; i < 40; i++) { if ((await api("GET", "/api/model?" + loc))?.data?.length) break; await sl(200) }
  const kos = async (text) => {
    const s = (await api("POST", "/api/session", { agent: "build", model: { providerID: "g", id: "glm-5.3" }, location: { directory: PR } })).data.id
    await api("POST", `/api/session/${s}/prompt`, { text })
    const izin = []; let bos = 0
    for (let i = 0; i < 300 && bos < 5; i++) { await sl(150); for (const q of (await api("GET", `/api/session/${s}/permission`)).data ?? []) { izin.push(q.action + ":" + q.resources.join("|")); await api("POST", `/api/session/${s}/permission/${q.id}/reply`, { decision: "always" }) } bos = i > 3 && !(await api("GET", "/api/session/active")).data[s] ? bos + 1 : 0 }
    return { izin, t: (await api("GET", `/api/session/${s}/message?limit=60&order=asc`)).data.flatMap((x) => x.content ?? []).filter((p) => p.type === "tool") }
  }
  const ozet = (k) => k.t.map((x) => [x.state.input, x.state.error?.message ?? x.state.content?.[0]?.text?.slice(0, 260)])
  const tek = (a) => kos("ADIM " + JSON.stringify(a) + " SON")
  // 1) Kör uygulama
  let k = await kos("KORUYG kullan"), olay = () => fs.readFileSync(OLAY, "utf8").trim().split("\n")
  ok("ekrana bakıp tarif etti", /mavi, yesil, alan/.test(k.t[0]?.state.content?.[0]?.text ?? ""), ozet(k))
  ok("doğru noktalara tıkladı ve yazdı", olay().join() === ["mavi", "alan", ..."Ayşe 42"].map((x, i) => (i < 2 ? x : "tus " + x)).concat("yesil").join(), [olay(), ozet(k)])
  ok("sonuç yeniden görüldü (kutu pembeye döndü)", /pembe/.test(k.t[1]?.state.content?.[0]?.text ?? ""), ozet(k)[1]); ok("görüntü sohbete eklendi", !!k.t[1]?.state.metadata?.ekran)
  ok("ekran görüntüsü için ayrıca izin istendi", k.izin.some((x) => x.includes("(ekran görüntüsü)")), k.izin); console.log("    izinler:", k.izin.join(" · "))
  uyumsuz = true; const n = olay().length; k = await tek({ action: "click", window: "Kurum Kör Uygulama", target: "mavi düğme" }); uyumsuz = false
  ok("ikinci bakış tutmazsa tıklamaz", olay().length === n && /doğrulanamadı/.test(ozet(k)[0]?.[1] ?? ""), ozet(k))
  k = await tek({ action: "click", window: "Kurum Kör Uygulama", target: "Gönder yazan mavi düğme" }); ok("kritik ada benzeyen hedef ayrıca soruldu", k.izin.some((x) => x.startsWith("desktop_critical")), k.izin)
  // 2) Göz testi: yerleri bilinen kutular; modelin koordinat biçimi kendiliğinden bulunur
  const resim = png(1200, 750, [["mavi", 100, 130, 180, 46], ["yesil", 860, 380, 200, 46], ["alan", 340, 640, 150, 46]])
  const hedefler = [["mavi", 190, 153, 180], ["yesil", 960, 403, 200], ["alan", 415, 663, 150]].map(([ad, x, y, w]) => ({ ad, x, y, w, h: 46 }))
  const goz = () => api("POST", "/api/kurum/goz", { png: "data:image/png;base64," + resim, genislik: 1200, yukseklik: 750, hedefler })
  let g = await goz(); ok("göz testi: 0-1000 kullanan model geçti", g.tamam && (await api("GET", "/api/kurum/durum")).ayar.gozOlcek === "bin", g)
  pikselModu = true; g = await goz(); ok("göz testi: piksel kullanan model de tanındı", g.tamam && (await api("GET", "/api/kurum/durum")).ayar.gozOlcek === "piksel", g)
  const oncePiksel = olay().length; k = await tek({ action: "click", window: "Kurum Kör Uygulama", target: "yesil düğme" }); ok("piksel kullanan modelle de doğru yere tıkladı", olay().slice(oncePiksel).join() === "yesil", [olay().slice(oncePiksel), ozet(k)]); pikselModu = false
  kor1 = true; g = await goz(); ok("isabetsiz model göz testinde kaldı", g.tamam === false && g.sonuclar.length === 3, g); kor1 = false; await goz()
  // 3) Tarayıcı ve ajanın kendi penceresi görsel kipte de yasak
  for (const p of ["msedge", "chrome", "Code"]) { k = await tek({ action: "look", window: p }); ok("yasak pencere: " + p, !!k.t[0]?.state.error, ozet(k)) }
  // 4) Hiç sorma
  await api("PUT", "/api/kurum/izin", { mode: "hic" }); ok("mod kaydedildi", (await api("GET", "/api/kurum/durum")).mode === "hic"); await api("POST", "/api/location/reload"); await sl(500)
  k = await tek({ action: "click", window: "Kurum Kör Uygulama", target: "Gönder yazan mavi düğme" }); ok("Hiç sorma: kritik düğmede bile sormadı", k.izin.length === 0 && k.t[0]?.state.status === "completed", [k.izin, ozet(k)])
  console.log("    göz isteği:", gozSayi); bitir()
})().catch((e) => { console.log("istisna", e); hata++; bitir() })
