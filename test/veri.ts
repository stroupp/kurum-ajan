// Test veritabanı adresleri ve kayıtları: bun run test/veri.ts
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
const K = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-vt-"))
process.env.KURUM_VERI = path.join(K, "veri")
const { Veri } = await import("../kaynak/packages/core/src/kurum/veri")
const { Kit } = await import("../kaynak/packages/core/src/kurum/kit")
let hata = 0
const ok = (ad: string, kosul: unknown, ek: unknown = "") => { console.log(kosul ? "  ✓" : "  ✗ HATA", ad, kosul ? "" : JSON.stringify(ek)?.slice(0, 500)); if (!kosul) hata++ }
const red = async (is: () => Promise<unknown>) => { try { await is(); return "" } catch (e) { return (e as Error).message } }
const s = (u: string) => Veri.sunucular(u).join(), k = (adres: string, ad = "limit") => ({ ad, adres, sema: "LIMITLER", kullanici: "okuyan" })
try {
  ok("tek sunuculu adresler", s("jdbc:oracle:thin:@db1:1521:SID") === "db1" && s("jdbc:oracle:thin:@//db1.ic:1521/svc") === "db1.ic" && s("jdbc:oracle:thin:@tcps://db1:2484/svc") === "db1" && s("jdbc:oracle:thin:@db1/svc") === "db1")
  ok("yedekli adreste bütün sunucular", s("jdbc:oracle:thin:@//ic:1521,dis.ornek.com:1521/svc") === "ic,dis.ornek.com" && s("jdbc:oracle:thin:@(DESCRIPTION=(ADDRESS=(HOST=a)(PORT=1))(ADDRESS=( HOST = b )(PORT=2)))") === "a,b", s("jdbc:oracle:thin:@//ic:1521,dis.ornek.com:1521/svc"))
  ok("h2 adresleri", s("jdbc:h2:tcp://127.0.0.1:9170/./x;IFEXISTS=TRUE") === "127.0.0.1" && s("jdbc:h2:mem:x") === "")
  ok("ikinci sunucusu dışarıda olan adres reddedildi", Boolean(await red(() => Veri.kaydet(k("jdbc:oracle:thin:@//127.0.0.1:1521,8.8.8.8:1521/svc"), undefined, "p", true)))); ok("adresteki parola reddedildi", /parola olmasın/.test(await red(() => Veri.kaydet(k("jdbc:oracle:thin:scott/tiger@//127.0.0.1:1521/svc"), undefined, "p", true))))
  await Veri.kaydet(k("127.0.0.1:1521/TEST"), undefined, "Gizli-1", false); await Veri.kaydet(k("127.0.0.1:1521/TEST", "kart"), undefined, undefined, false)
  const p = { ...Kit.bosProje(path.join(K, "t")), kaynaklar: ["limit", "kart"] }; fs.mkdirSync(p.test); Kit.kaydet(p); const secili = () => Kit.proje(p.test)!.kaynaklar.join()
  await Veri.kaydet(k("127.0.0.1:1521/TEST", "limitler"), "limit", undefined, false); ok("adı değişen veritabanı projede de değişti", secili() === "limitler,kart", secili()); await Veri.sil("kart"); ok("silinen veritabanı projeden düştü", secili() === "limitler", secili())
  const env = await Veri.ortam(["limitler"]); ok("teste yalnızca seçilen veritabanı verildi", env.HEAL_DB_LIMITLER_PASSWORD === "Gizli-1" && Object.keys(env).filter((x) => x.endsWith("_URL")).length === 1, Object.keys(env)); ok("parola ayar dosyasında yok", !fs.readFileSync(path.join(process.env.KURUM_VERI!, "ayar/veritabani.json"), "utf8").includes("Gizli-1"))
} finally { fs.rmSync(K, { recursive: true, force: true }) }
console.log(hata ? `${hata} HATA` : "VERİTABANI KAYITLARI: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0)
