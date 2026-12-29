// Tarayıcı sürücüsünün bulunması, UI başlatma önerisi ve hazır test projesinin tanınması: bun run test/surucu.ts
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
const K = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-surucu-"))
process.env.KURUM_VERI = path.join(K, "veri")
const eski = { USERPROFILE: process.env.USERPROFILE, PATH: process.env.PATH }
process.env.USERPROFILE = path.join(K, "kullanici"); process.env.PATH = path.join(K, "arac"); delete process.env.OneDrive; delete process.env.OneDriveCommercial; process.env.SystemDrive = K
for (const k of ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]) process.env[k] = path.join(K, "program")
const { WebSurucu } = await import("../kaynak/packages/core/src/kurum/web-surucu")
const { Kit } = await import("../kaynak/packages/core/src/kurum/kit")
let hata = 0
const ok = (ad: string, kosul: unknown, ek: unknown = "") => { console.log(kosul ? "  ✓" : "  ✗ HATA", ad, kosul ? "" : JSON.stringify(ek)?.slice(0, 500)); if (!kosul) hata++ }
const yaz = (f: string, m: string | Buffer) => { const d = path.join(K, f); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.writeFileSync(d, m); return d }
/** Windows dosya bilgisi taşıyan, program olmayan dosya. */
const exe = (surum: string) => Buffer.concat([Buffer.from("MZ".padEnd(300, "x")), Buffer.from(`FileVersion\0\0${surum}\0\0InternalName\0`, "utf16le")])
try {
  fs.mkdirSync(path.join(K, "program/Microsoft/Edge/Application/159.0.4402.72"), { recursive: true }); fs.mkdirSync(path.join(K, "program/Microsoft/Edge/Application/159.0.4402.78"), { recursive: true })
  ok("tarayıcı sürümü klasörden okundu", WebSurucu.tarayiciSurumu("edge") === "159.0.4402.78" && WebSurucu.tarayiciSurumu("chrome") === undefined, WebSurucu.tarayiciSurumu("edge"))
  ok("sürücü yokken nereye konacağı yazıyor", !WebSurucu.anlat("edge", "").tamam && WebSurucu.anlat("edge", "").metin.includes(path.join(K, "veri", "surucu")), WebSurucu.anlat("edge", ""))
  const indirilen = yaz("kullanici/Downloads/edgedriver_win64/msedgedriver.exe", exe("159.0.4402.70")); WebSurucu.ara("edge", true)
  ok("İndirilenler'deki dosya kendiliğinden çalıştırılmaz, gösterilir", WebSurucu.kendiliginden("edge") === undefined && WebSurucu.anlat("edge", "").metin.includes(indirilen) && !WebSurucu.anlat("edge", "").tamam, WebSurucu.anlat("edge", ""))
  yaz("arac/msedgedriver.exe", exe("142.0.1.2")); const uyan = yaz("veri/surucu/msedgedriver.exe", exe("159.0.4402.60")); WebSurucu.ara("edge", true)
  ok("aynı ana sürümdeki kurulu sürücü seçildi", WebSurucu.kendiliginden("edge")?.yol === uyan && WebSurucu.anlat("edge", "").tamam && WebSurucu.dosyaSurumu(uyan) === "159.0.4402.60", WebSurucu.ara("edge")); ok("seçilen sürücünün sürümü uymuyorsa söylenir", /142 sürümü, Edge 159 ile çalışmaz/.test(WebSurucu.anlat("edge", path.join(K, "arac/msedgedriver.exe")).metin) && WebSurucu.anlat("edge", uyan).tamam, WebSurucu.anlat("edge", path.join(K, "arac/msedgedriver.exe")))
  const ui = (ad: string, pkg: unknown, ek: Record<string, string> = {}) => { yaz(`${ad}/package.json`, JSON.stringify(pkg)); for (const [f, m] of Object.entries(ek)) yaz(`${ad}/${f}`, m); return Kit.uiOneri(path.join(K, ad)) }
  ok("başlatma komutu ve adres önerisi", JSON.stringify(ui("u1", { scripts: { start: "react-scripts start" } })) === JSON.stringify({ adres: "http://localhost:3000/", baslat: "npm start", kesin: false }) && ui("u2", { scripts: { dev: "vite" } }, { "vite.config.ts": "export default { server: { port: 4310 } }" })?.adres === "http://localhost:4310/" && ui("u3", { scripts: { start: "webpack serve --port 9001" } })?.kesin === true && ui("u4", { scripts: { build: "x" } }) === undefined && Kit.uiOneri(path.join(K, "yok")) === undefined)
  yaz("t1/pom.xml", "<dependency><artifactId>cucumber-java</artifactId></dependency>"); yaz("t2/pom.xml", "<project><artifactId>selenide</artifactId></project>"); yaz("t3/pom.xml", "<parent/>"); yaz("t3/src/test/resources/features/giris.feature", "Feature: x"); yaz("t4/build.gradle", "testImplementation 'io.cucumber:cucumber-java:7'"); const bag = (ad: string) => Kit.aracProjesi(path.join(K, ad)), p = bag("t1")
  ok("Cucumber projesi kendiliğinden bağlanır, adresi projeden gelir", p !== undefined && Kit.adres(p) === "" && Kit.proje(path.join(K, "t1")) === undefined && bag("t3") !== undefined && bag("t2") === undefined && bag("u1") === undefined)
  const once = bag("t4"); yaz("t4/heal.config.json", JSON.stringify({ testCommand: "gradlew.bat test" })); ok("Gradle projesi komutu yazılınca bağlanır", once === undefined && bag("t4") !== undefined)
  const komut = async (config: unknown, env = "") => { yaz("t1/heal.config.json", JSON.stringify(config)); yaz("t1/heal.env", env); return JSON.stringify(await Kit.projeKomutlari(p!)) }
  ok("varsayılan ayar komut sayılmaz", (await komut({ testIdPrefix: "limit", testCommand: ".\\run-tests.cmd", extraTestArgs: [] }, "HEAL_LLM_ENDPOINT=http://x\nHEAL_DB_USER=A\nAPP_USERNAME=B\n")) === "[]", await Kit.projeKomutlari(p!))
  ok("çalışanı değiştiren her ayar görünür, gizli değer yazılmaz", (await komut({ testCommand: "gradlew.bat test" }, "# not=1\nmaven_opts=-javaagent:x.jar\nHEAL_DB_DRIVER_JAR=C:\\x.jar\nX_TOKEN=gizli\n")) === JSON.stringify([["heal.config.json: testCommand", "gradlew.bat test"], ["heal.env: MAVEN_OPTS", "-javaagent:x.jar"], ["heal.env: HEAL_DB_DRIVER_JAR", "C:\\x.jar"], ["heal.env: X_TOKEN", "****"]]), await Kit.projeKomutlari(p!))
  ok("koşucu sınıfı aranır", !Kit.kosucuVar(p!) && (yaz("t1/src/test/java/a/Kosucu.java", "@CucumberOptions(glue = \"a\") class Kosucu {}"), Kit.kosucuVar(p!)))
  const iz = async (config: unknown) => { await komut(config); return Kit.komutIzi(await Kit.projeKomutlari(p!)) }
  ok("onayın izi yalnızca komut değişince değişir", (await iz({ testIdPrefix: "a" })) === "" && (await iz({ testCommand: "x" })) === (await iz({ testCommand: "x", testIdPrefix: "b" })) && (await iz({ testCommand: "x" })) !== (await iz({ testCommand: "x y" })))
  await komut({ javaTestRoot: "../t2" }); ok("proje dışını gösteren test klasörü bilinir ve kullanılmaz", !Kit.kosucuVar(p!) && JSON.stringify(await Kit.projeKomutlari(p!)) === '[["heal.config.json: javaTestRoot","../t2"]]', await Kit.projeKomutlari(p!))
} finally { Object.assign(process.env, eski); fs.rmSync(K, { recursive: true, force: true }) }
console.log(hata ? `${hata} HATA` : "SÜRÜCÜ VE ÖNERİLER: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0)
