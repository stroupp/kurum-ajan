// Takılan sayfanın dosyalarını kenara alma ve geri koyma: bun run test/taban.ts
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
const K = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-taban-"))
process.env.KURUM_VERI = path.join(K, "veri")
const { Taban } = await import("../kaynak/packages/cli/src/kurum/taban")
const { Kit } = await import("../kaynak/packages/core/src/kurum/kit")
let hata = 0
const ok = (ad: string, kosul: unknown, ek: unknown = "") => { console.log(kosul ? "  ✓" : "  ✗ HATA", ad, kosul ? "" : JSON.stringify(ek)?.slice(0, 500)); if (!kosul) hata++ }
const p = Kit.bosProje(path.join(K, "testler")), D = (f: string) => path.join(p.test, "src/test", f), yaz = (f: string, m: string) => { fs.mkdirSync(path.dirname(D(f)), { recursive: true }); fs.writeFileSync(D(f), m) }, oku = (f: string) => (fs.existsSync(D(f)) ? fs.readFileSync(D(f), "utf8") : undefined), kenar = (f: string) => path.join(p.test, "otomasyon/takilan/limit/src/test", f)
try {
  yaz("Ortak.java", "eski ortak"); yaz("Senin.java", "senin"); yaz("buyuk.json", "x".repeat(3 * 1024 * 1024))
  Taban.al(p, "limit", [])
  // Ajan üç dosya yazar, biri çok büyüktür; siz o sırada başka bir dosyayı ve ajanın bir dosyasını değiştirirsiniz.
  yaz("Limit.java", "ajan"); yaz("Ortak.java", "ajan ortak"); yaz("Ortak2.java", "ajan iki"); yaz("buyuk.json", "ajan büyük"); Taban.yazildi(p, [D("Limit.java"), D("Ortak.java"), D("Ortak2.java"), D("buyuk.json"), path.join(p.test, "pom.xml")])
  yaz("Senin.java", "senin yeni"); yaz("Ortak2.java", "siz düzelttiniz")
  ok("elle düzenlenen bilindi", Taban.elleDegisen(p).join() === "src/test/Ortak2.java", Taban.elleDegisen(p))
  const alinan = Taban.kenaraAl(p, "limit").toSorted()
  ok("yalnızca ajanın dosyaları kenara kondu", alinan.join() === "src/test/Limit.java,src/test/Ortak.java", alinan); ok("proje önceki haline döndü", oku("Limit.java") === undefined && oku("Ortak.java") === "eski ortak")
  ok("sizin dosyalarınıza dokunulmadı", oku("Senin.java") === "senin yeni" && oku("Ortak2.java") === "siz düzelttiniz"); ok("eski hali saklanmayan büyük dosya silinmedi", oku("buyuk.json") === "ajan büyük"); ok("kenardaki kopya tam", fs.readFileSync(kenar("Limit.java"), "utf8") === "ajan")
  Taban.kapat(p); ok("adım kapandı", Taban.acik(p) === undefined)
  // Yeniden denenir: ortak dosya bu arada başka bir sayfa için değişmiştir.
  yaz("Ortak.java", "başka sayfa"); Taban.al(p, "limit", []); const geri = Taban.geriKoy(p, "limit")
  ok("dosyalar geri geldi, değişen ortak dosya ezilmedi", geri.konan.join() === "src/test/Limit.java" && geri.atlanan.join() === "src/test/Ortak.java" && oku("Limit.java") === "ajan" && oku("Ortak.java") === "başka sayfa", geri)
  ok("geri gelenler ajanın sayıldı", Object.keys(Taban.acik(p)!.yazilan).join() === "src/test/Limit.java" && Taban.degisen(p).join() === "src/test/Limit.java")
  Taban.kuruldu(p, ["pom.xml", ".gitignore (3 satır)", "src\\test\\java\\A.java"]); ok("kurulum dosyaları bilindi", Taban.acik(p)!.kurulum.join() === "pom.xml,.gitignore,src/test/java/A.java", Taban.acik(p)!.kurulum)
  // Ajanın yazmasına izin verilmeyen test kodu
  const y = (t: string) => Kit.yasakKod("write", { content: t }); ok("kendi veritabanı bağlantısı ve program başlatma reddedildi", ["import java.sql.Connection;", "DriverManager.getConnection(u)", 'System.getenv("HEAL_DB_LIMIT_PASSWORD")', "Runtime . getRuntime().exec(x)", "new ProcessBuilder(x)"].every(y) && Boolean(Kit.yasakKod("edit", { newString: "HEAL_DB_X" })))
  ok("olağan test kodu geçti", ![`Database.findOne("limit", "SELECT AD FROM T WHERE NO = ?", no)`, "TestUser.password()", "LocalDate.now()", "ServiceCalls.last(\"/api\")"].some(y) && Kit.yasakKod("read", { path: "java.sql" }) === undefined)
} finally { fs.rmSync(K, { recursive: true, force: true }) }
console.log(hata ? `${hata} HATA` : "KENARA ALMA: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0)
