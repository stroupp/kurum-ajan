// Değişikliği parça parça geri alma: bun run test/parca.ts
import { applyPatch } from "../kaynak/packages/cli/src/kurum/files"
import { fileDiff } from "../kaynak/packages/core/src/tool/plugin/file-diff"
import { formatPatch, structuredPatch } from "../kaynak/packages/core/node_modules/diff"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
const K = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-parca-")), F = path.join(K, "a.txt")
let hata = 0
const ok = (ad: string, kosul: boolean, ek: unknown = "") => { console.log(kosul ? "  ✓" : "  ✗ HATA", ad, kosul ? "" : JSON.stringify(ek)?.slice(0, 600)); if (!kosul) hata++ }
const oku = () => (fs.existsSync(F) ? fs.readFileSync(F, "utf8") : undefined)
const yaz = (m: string | Uint8Array) => fs.writeFileSync(F, m)
const red = (is: () => unknown) => { try { is(); return "" } catch (e) { return (e as Error).message } }
const uygula = (yama: string, yon: "geri" | "ileri" = "geri", durum = "modified") => applyPatch(K, "a.txt", yama, durum, yon)
const parcalar = (yama: string) => yama.split(/^(?=@@ )/m).slice(1)
const satir = (n: number) => Array.from({ length: n }, (_, i) => `satır ${i + 1}`)
const eski = satir(40).join("\n") + "\n"
const yeni = eski.replace("satır 5\n", "satır beş\nek satır\n").replace("satır 20\n", "").replace("satır 35", "satır otuz beş")
const yama = fileDiff("a.txt", eski, yeni).patch
try {
  ok("üç ayrı parça", parcalar(yama).length === 3)
  yaz(yeni); uygula(parcalar(yama)[1]); ok("yalnızca seçilen parça geri alındı", oku() === yeni.replace("satır 21\n", "satır 20\nsatır 21\n"), oku())
  uygula(parcalar(yama)[1], "ileri"); ok("yeniden uygulandı", oku() === yeni)
  ok("iki kez uygulanmadı", /birebir durmuyor/.test(red(() => uygula(parcalar(yama)[1], "ileri"))) && oku() === yeni)
  uygula(yama); ok("dosyanın tamamı geri alındı", oku() === eski); ok("geri alınmışı ikinci kez almadı", /geri alınmış/.test(red(() => uygula(parcalar(yama)[0]))) && oku() === eski)
  yaz("yeni başlık\n" + yeni); uygula(parcalar(yama)[2]); ok("kaymış satırda doğru yer bulundu", oku() === "yeni başlık\n" + yeni.replace("satır otuz beş", "satır 35"))
  yaz(yeni.replace("satır 34", "satır 34 (ben değiştirdim)")); uygula(parcalar(yama)[2]); ok("çevresi değişmiş parça bulundu, elle yapılan değişiklik kaldı", oku() === yeni.replace("satır 34", "satır 34 (ben değiştirdim)").replace("satır otuz beş", "satır 35"))
  const d1 = yeni.replace("satır otuz beş", "bambaşka"); yaz(d1); ok("sonradan değişen satıra dokunmadı", /sonradan değişmiş/.test(red(() => uygula(parcalar(yama)[2]))) && oku() === d1)
  yaz(d1); ok("biri tutmazsa hiçbiri uygulanmadı", Boolean(red(() => uygula(yama))) && oku() === d1)
  // Aynı metin iki yerde: satır numarası tutan seçilir, tutmuyorsa sorulur.
  const cift = "a\nb\nc\nd\ne\nf\ng\n".repeat(3), cy = cift.split("\n"); cy[8] = "B"; const cyeni = cy.join("\n"), cyama = fileDiff("a.txt", cift, cyeni).patch
  yaz(cyeni); uygula(cyama); ok("yinelenen metinde doğru yer", oku() === cift, oku()); uygula(cyama, "ileri"); ok("yinelenen metinde ileri", oku() === cyeni, oku())
  // Geri alınmış parçaya yeniden basılınca başka bir yerdeki aynı satır değişmemeli.
  const metot = (a: string, b: string) => `void a() {\n  hazirla();\n  timeout = ${a};\n  bitir();\n}\n\nvoid b() {\n  oku();\n  timeout = ${b};\n  kapat();\n}\n`
  const my = fileDiff("a.txt", metot("30", "60"), metot("60", "60")).patch; yaz(metot("60", "60")); uygula(my); ok("aynı satırın doğru olanı değişti", oku() === metot("30", "60"), oku()); ok("ikinci basış öteki metoda dokunmadı", Boolean(red(() => uygula(my))) && oku() === metot("30", "60"), oku())
  // Windows satır sonu ve kodlaması
  const w = (m: string) => m.replaceAll("\n", "\r\n"); yaz(w(yeni)); uygula(parcalar(fileDiff("a.txt", w(eski), w(yeni)).patch)[0]); ok("satır sonları korundu", oku() === w(yeni.replace("satır beş\nek satır\n", "satır 5\n")), oku())
  const t = (m: string) => Uint8Array.from([...m], (c) => ({ ş: 0xfe, ı: 0xfd, ğ: 0xf0 })[c] ?? c.charCodeAt(0)); yaz(t("bir\nışık\nüç\n")); uygula(fileDiff("a.txt", "bir\nağaç\nüç\n", "bir\nışık\nüç\n").patch); ok("dosyanın kodlaması korundu", Buffer.from(t("bir\nağaç\nüç\n")).equals(fs.readFileSync(F)))
  // Oluşturulan, silinen ve boşaltılan dosya
  const olus = fileDiff("a.txt", "", "x\ny\n", "added").patch; yaz("x\ny\nz\n"); ok("sonradan değişmiş yeni dosya silinmedi", Boolean(red(() => uygula(olus, "geri", "added"))) && oku() === "x\ny\nz\n"); yaz("x\ny\n"); uygula(olus, "geri", "added"); ok("oluşturulan dosya kaldırıldı", oku() === undefined); uygula(olus, "ileri", "added"); ok("oluşturulan dosya geri geldi", oku() === "x\ny\n", oku())
  const sil = fileDiff("a.txt", "x\ny\n", "", "deleted").patch; ok("var olan dosyanın üstüne yazmadı", Boolean(red(() => uygula(sil, "geri", "deleted")))); fs.rmSync(F); uygula(sil, "geri", "deleted"); ok("silinen dosya geri geldi", oku() === "x\ny\n", oku())
  yaz(""); uygula(fileDiff("a.txt", "x\ny\n", "").patch); ok("boşaltılan dosya doldu", oku() === "x\ny\n", oku())
  // Dosya sonundaki satır sonu
  const son = (a: string, b: string) => { const y = formatPatch(structuredPatch("a.txt", "a.txt", a, b)); yaz(b); uygula(y); const g = oku() === a; uygula(y, "ileri"); return g && oku() === b }
  ok("dosya sonu satır sonu eklenince ve kalkınca", son("a\nb", "a\nb\n") && son("a\nb\n", "a\nb") && son("a\nb", "a\nc") && son("a\nb", "a\nb\nc\n") && son("a\nb\n", "a\nb\nc"))
  // Rastgele: her parça tek tek geri alınıp uygulanınca başa dönülür
  let r = 7; const sans = (n: number) => (r = (r * 1103515245 + 12345) & 0x7fffffff) % n; let bozuk = 0
  for (let k = 0; k < 400; k++) {
    const a = Array.from({ length: 5 + sans(60) }, () => ["{", "}", "", "x", `s${sans(500)}`][sans(5)]), b = a.flatMap((s) => (sans(8) === 0 ? [] : sans(8) === 0 ? [s, `n${sans(500)}`] : sans(8) === 0 ? [`d${sans(500)}`] : [s]))
    const [A, B] = [a.join("\n") + "\n", b.join("\n") + "\n"]; if (A === B || !b.length) continue
    const y = fileDiff("a.txt", A, B).patch; yaz(B); uygula(y); if (oku() !== A) bozuk++; uygula(y, "ileri"); if (oku() !== B) bozuk++
  }
  ok("400 rastgele değişiklikte gidiş dönüş", bozuk === 0, bozuk)
  ok("klasör dışı reddedildi", /dışında/.test(red(() => applyPatch(K, "../b.txt", yama, "modified", "geri"))))
} finally { fs.rmSync(K, { recursive: true, force: true }) }
console.log(hata ? `${hata} HATA` : "PARÇA GERİ ALMA: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0)
