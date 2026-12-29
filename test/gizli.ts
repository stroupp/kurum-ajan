// Modele giden metinde parolaların gizlenmesi: neyin gizlendiği, neyin gizlenmediği ve dosyaya geri yazma.
//   bun run test/gizli.ts
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
process.env.KURUM_VERI = fs.mkdtempSync(path.join(os.tmpdir(), "kurum-gizli-"))
const { Gizli } = await import("../kaynak/packages/util/src/kurum/gizli")
const { Audit } = await import("../kaynak/packages/util/src/kurum/audit")
let hata = 0
const ok = (ad: string, kosul: unknown, ek: unknown = "") => {
  if (!kosul) hata++
  console.log(kosul ? "  ✓" : "  ✗ HATA", ad, kosul ? "" : String(ek).slice(0, 900))
}
const T = /GIZLI_[0-9a-f]{10}/
/** Dosyayı ajanın `read` aracıyla okumuş gibi. */
const oku = (dosya: string, icerik: string) => {
  const metin = `Read file ${dosya}, lines 1-${icerik.split("\n").length}\n` + icerik.split("\n").map((s, i) => `${i + 1}: ${s}`).join("\n")
  const m = Gizli.mesajlar([
    { role: "assistant", content: [{ type: "tool-call", id: "a", name: "read", input: { path: dosya } }] },
    { role: "tool", content: [{ type: "tool-result", id: "a", name: "read", result: { type: "text", value: metin } }] },
  ] as never) as never as { content: { result: { value: string } }[] }[]
  return m[1]!.content[0]!.result.value
}
const arac = (name: string, input: unknown, value: string) =>
  (Gizli.mesajlar([
    { role: "assistant", content: [{ type: "tool-call", id: "a", name, input }] },
    { role: "tool", content: [{ type: "tool-result", id: "a", name, result: { type: "content", value: [{ type: "text", text: value }] } }] },
  ] as never) as never as { content: { result: { value: { text: string }[] } }[] }[])[1]!.content[0]!.result.value[0]!.text

console.log("== gizlenmesi gerekenler")
const gizli: [string, string, string][] = [
  ["application.yml", "spring:\n  datasource:\n    username: uygulama\n    password: oracle", "oracle"],
  ["application.yml", 'password: "Gizli Parola 1"', "Gizli Parola 1"],
  ["application.yml", "password: ${DB_PASSWORD:varsayilan9}", "varsayilan9"],
  ["application.yml", "ldap: { user: a, bind-password: iclik7 }", "iclik7"],
  ["application.yml", "password: 482913   # test", "482913"],
  ["k8s/deploy.yaml", "env:\n  - name: DB_PASSWORD\n    value: kubegizli\n  - name: DB_USER\n    value: uygulama", "kubegizli"],
  ["docker-compose.yml", "environment:\n  - POSTGRES_PASSWORD=pgsifre\n  - TZ=Europe/Istanbul", "pgsifre"],
  ["application.properties", "spring.datasource.password=zayif\nspring.datasource.url=jdbc:x", "zayif"],
  ["application-test.properties", "app.client-secret = abcdef", "abcdef"],
  [".env", "DB_USER=uyg\nDB_PASS=ab12\nPARTNER_API_KEY='k-9981'", "ab12"],
  [".env.local", "export PARTNER_API_KEY='k-9981'", "k-9981"],
  ["C:\\proje\\.npmrc", "//nexus.kurum/npm/:_authToken=npmgizli", "npmgizli"],
  ["settings.xml", "<server><id>nexus</id><username>u</username><password>mvnsifre</password></server>", "mvnsifre"],
  ["context.xml", '<Resource name="jdbc/x" username="u" password="tomcat1"/>', "tomcat1"],
  ["beans.xml", '<property name="password" value="beansifre"/>', "beansifre"],
  ["persistence.xml", '<entry key="db.password">entrysifre</entry>', "entrysifre"],
  ["deploy.sh", 'export DB_PASSWORD=betik\nif [ "$password" = "" ]; then exit 1; fi', "betik"],
  ["Dockerfile", "ENV DB_PASSWORD=dockersifre", "dockersifre"],
  ["appsettings.json", '{ "Db": { "Password": "oracle" } }', '"oracle"'],
  ["kur.sql", 'CREATE USER uyg IDENTIFIED BY sqlsifre;', "sqlsifre"],
  ["App.java", 'private static final String PASSWORD = "Test1234!";', "Test1234!"],
  ["App.java", 'ds.setPassword("Oracle123");', "Oracle123"],
  ["App.java", '@Value("${db.password:Spring987}") String p;', "Spring987"],
  ["config.json", '{ "user": "u", "password": "Js0n!pass" }', "Js0n!pass"],
  ["istemci.ts", 'const h = { Authorization: "Bearer abc.def-123456" }', "abc.def-123456"],
  ["notlar.md", "git clone https://kullanici:Bitb123@bitbucket.kurum/scm/x.git", "Bitb123"],
  ["tns.txt", "jdbc:oracle:thin:scott/tiger@db:1521/X", "tiger"],
  ["anahtar.pem", "-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA\n-----END RSA PRIVATE KEY-----", "MIIEpAIBAAKCAQEA"],
  ["log.txt", "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9P", "dozjgNryP4J3jVmNHl0w5N"],
]
for (const [dosya, icerik, deger] of gizli) { const s = oku(dosya, icerik); ok(`${dosya}: ${icerik.split("\n").find((x) => x.includes(deger))?.trim().slice(0, 60)}`, !s.includes(deger) && (T.test(s) || s.includes("[hidden]")) && s.includes(Gizli.NOT), s) }
ok("öteki satırlar aynı kaldı", (() => { const s = oku("application.yml", "spring:\n  datasource:\n    username: uygulama\n    password: oracle\n    pool-size: 5"); return s.includes("3:     username: uygulama") && /4:     password: GIZLI_[0-9a-f]{10}\n5:     pool-size: 5/.test(s) })())

console.log("== dokunulmaması gerekenler")
const acik: [string, string][] = [
  ["Login.tsx", "interface Giris {\n  username: string\n  password: string\n}"],
  ["Login.tsx", '<input type="password" name="password" autoComplete="current-password" data-test-id="login-password-input" value={password} onChange={e => setPassword(e.target.value)} />'],
  ["Login.tsx", 'const schema = z.object({ password: z.string().min(8, "Parola en az 8 karakter") })'],
  ["Login.tsx", 'label: { password: "Parola", token: "Onay kodu", passwordError: "Parola hatalı" }'],
  ["Login.tsx", 'const token = await getToken()\nif (token === undefined) return'],
  ["LoginPage.java", 'public String getPassword() { return password; }\nString password = request.getParameter("password");\nbyTestId("login-password").setValue(TestUser.password());'],
  ["LoginPage.java", 'private static final By PASSWORD = By.id("password");'],
  ["tr.json", '{ "login.password": "Şifreniz", "login.passwordHint": "En az 8 karakter" }'],
  ["i18n/messages_tr.properties", "login.password=Şifre\nlogin.password.error=Şifre hatalı"],
  ["locales/tr.yml", "tr:\n  password: Parola"],
  ["application.yml", "password: ${DB_PASSWORD}\ntoken: ${{ secrets.TOKEN }}\npassword-min-length: 8\ntoken-validity: 3600\ntoken: 3600"],
  ["application.yml", "security:\n  token:\n    issuer: x\n  secret:\n    name: y"],
  [".env.example", "DB_PASSWORD=\nAPI_KEY=buraya"],
  ["pom.xml", "<password>${env.NEXUS_PASS}</password><keyAlias>uygulama</keyAlias>"],
  ["strings.xml", '<string name="password">Parola</string>'],
  ["Limit.java", "int maxTokens = 65536; String tokenType = \"Bearer\"; Map<String, String> passwords;"],
  ["tokens.json", '{ "color": { "token": "blue-500" } }'],
  ["kur.sh", 'PASSWORD=$1\nTOKEN=$(cat x)\nif [ -z "$PASSWORD" ]; then exit 1; fi'],
  ["README.md", "Parola: yöneticiden isteyin. Token süresi 1 saat."],
]
for (const [dosya, icerik] of acik) { const s = oku(dosya, icerik); ok(`${dosya}: ${icerik.split("\n")[0]!.slice(0, 70)}`, !T.test(s) && !s.includes(Gizli.NOT), s) }

console.log("== öteki araçlar")
const g = arac("grep", { pattern: "gizli" }, "Found 3 matches\nC:\\p\\src\\application.yml:\n  Line 3:     password: gizliyml\n\nC:\\p\\Login.tsx:\n  Line 9:   password: string\n\nC:\\p\\app.properties:\n  Line 1 (2 matches, showing the first): db.password=gizliprop")
ok("grep: dosya başına kural", !g.includes("gizliyml") && !g.includes("gizliprop") && g.includes("password: string"), g)
let s = arac("shell", { command: "type src\\main\\resources\\application.properties" }, "db.password=zayif\nx=1"); ok("komut: ayar dosyasını yazdırma", !s.includes("zayif") && s.includes("x=1"), s)
s = arac("shell", { command: "git diff" }, "diff --git a/application.yml b/application.yml\n--- a/application.yml\n+++ b/application.yml\n@@ -1 +1 @@\n-  password: eskisi\n+  password: yenisi\n--- a/A.ts\n+++ b/A.ts\n+  password: string"); ok("komut: git diff", !s.includes("eskisi") && !s.includes("yenisi") && s.includes("+  password: string"), s)
s = arac("shell", { command: "findstr /n password *" }, "src/application.yml:12:  password: bulunan\nsrc/A.ts:3:  password: string"); ok("komut: dosya adıyla başlayan satır", !s.includes("bulunan") && s.includes("password: string"), s)
s = arac("shell", { command: "mvn test" }, "[INFO] -Ddb.password=Maven123 -Dx=1\n[ERROR] Tests run: 3"); ok("komut: parametredeki parola", !s.includes("Maven123") && s.includes("-Dx=1"), s)
s = arac("kurum_kayit_oku", {}, '{"kullanici":"u","password":"Mcp!2026"}'); ok("MCP yanıtı", !s.includes("Mcp!2026"), s)
const kul = (text: string) => ((Gizli.mesajlar([{ role: "user", content: [{ type: "text", text }] }] as never) as never as { content: { text: string }[] }[])[0]!.content[0]!.text)
s = kul("\n\nAttached file: application.yml\n\npassword: ekteki"); ok("eklenen dosya", !s.includes("ekteki"), s)
s = kul('<background-result kind="shell" id="1" state="completed" command="type application.properties">\ndb.password=arkada\n</background-result>'); ok("arka planda biten komut", !s.includes("arkada"), s)
ok("elle yazılana dokunulmadı", kul("deneme kullanıcısıyla gir, parola: Test1234!") === "deneme kullanıcısıyla gir, parola: Test1234!")

console.log("== dosyaya geri yazma")
const dosya = "a: 1\npassword: oracle\n"
const yt = T.exec(oku("application.yml", dosya))![0]
const geri = Gizli.geri({ path: "application.yml", oldString: `password: ${yt}`, newString: `password: ${yt}\npool: 5` }, dosya) as { input?: { oldString: string; newString: string }; error?: string }
ok("yer tutucu gerçek değere döndü", geri.input?.oldString === "password: oracle" && geri.input.newString === "password: oracle\npool: 5", JSON.stringify(geri))
ok("başka dosyaya kopyalanamadı", "error" in Gizli.geri({ content: yt }, "bos dosya") && "error" in Gizli.geri({ content: yt }, undefined))
ok("bilinmeyen yer tutucu reddedildi", "error" in Gizli.geri({ content: "GIZLI_0000000000" }, "x"))
ok("aynı değer hep aynı yer tutucu", oku("b.properties", "db.password=oracle").includes(yt))
ok("yer tutucu yeniden gizlenmedi", oku("application.yml", `password: ${yt}`).includes(`password: ${yt}`))
ok("verilen mesaj değişmedi", (() => { const m = [{ role: "tool", content: [{ type: "tool-result", id: "z", name: "read", result: { type: "text", value: "Read file .env, lines 1-1\n1: A_PASSWORD=x1" } }] }]; const once = JSON.stringify(m); Gizli.mesajlar(m as never); return JSON.stringify(m) === once })())
ok("ajanın eski düzenlemesindeki parola", !JSON.stringify(Gizli.mesajlar([{ role: "assistant", content: [{ type: "tool-call", id: "e", name: "write", input: { path: "application.yml", content: "password: eskiyazim" } }] }] as never)).includes("eskiyazim"))

console.log("== hız ve kayıt")
for (const [ad, metin] of [["1 MB tek satır base64", "A".repeat(1_000_000)], ["parola sözcüklü uzun satır", "password".repeat(60_000)], ["20 bin satır kod", "const password = form.password // token key\n".repeat(20_000)], ["uzun adres", "http://" + "a:".repeat(200_000)]] as const) {
  const t = performance.now(); oku("x.ts", metin); oku("x.yml", metin); const ms = performance.now() - t; ok(`${ad}: ${Math.round(ms)} ms`, ms < 1500)
}
ok("denetim kaydı anahtarı maskeledi", !Audit.mask('curl -H "Authorization: Bearer ORNEK-ANAHTAR"').includes("ORNEK-ANAHTAR") && !Audit.mask("git clone https://u:Parola9@x/y").includes("Parola9") && !Audit.mask("password=abc").includes("abc"), Audit.mask('curl -H "Authorization: Bearer ORNEK-ANAHTAR"'))
// Dışa aktarma: yanıtlar Markdown'dır, parola etiketin yanında durur.
const disari = Gizli.disari(["**Parola:** Kotu-Sifre-1", "**Parola**: Kotu-Sifre-2", "Veritabanı şifresi: `Kotu-Sifre-3`", "| Kullanıcı | Parola |", "| Test parolası | Kotu-Sifre-4 |", "```yaml", "password: Kotu-Sifre-5", "```", "Token: **abcDEF123456ghiJKL789**"].join("\n"))
ok("dışa aktarılan yanıtta etiketli parolalar gizlendi", !/Kotu-Sifre|abcDEF/.test(disari.metin) && disari.sayi === 6, JSON.stringify(disari)); const duz = "Parola politikası: en az sekiz karakter\n**Şifre:** zorunlu alandır\nToken sayısı: 9.600\nAnahtar kelime: limit"; ok("olağan cümleler değişmedi", Gizli.disari(duz).metin === duz && Gizli.disari(duz).sayi === 0, Gizli.disari(duz).metin)
fs.rmSync(process.env.KURUM_VERI!, { recursive: true, force: true })
console.log(hata ? `${hata} HATA` : "GİZLİ DEĞERLER: HEPSİ GEÇTİ")
process.exit(hata ? 1 : 0)
