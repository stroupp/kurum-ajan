// Selenide + Cucumber test kitini (github.com/stroupp/selenide-heal-kit) uygulamaya alır:
//   node tools/kit-al.cjs <kit klasörü>
// Yalnızca aşağıdaki dosyalar kopyalanır; dosyalar.ts bunları metin olarak derlemeye gömer.
const fs = require("fs"), path = require("path")
const kit = path.resolve(process.argv[2] ?? ""), hedef = path.join(__dirname, "../kaynak/packages/core/src/kurum/test-kiti")
const araclar = ["lib", "llm", "moduller", "naming", "catalog", "audit-testids", "verify-testids", "heal", "step-catalog", "adimlar", "kurallar", "test-kontrol", "id-fark", "sayfalar", "iskelet", "uc-haritasi", "kural"]
const java = ["RunCucumberTest", "hooks/FailureHooks", "hooks/ServiceCalls", "hooks/BrowserHooks", "support/Shell", "support/Database"]
const dosyalar = [...araclar.map((ad) => `tools/${ad}.mjs`), "tools/db/HealDbProbe.java", "run-tests.cmd", ...java.map((ad) => `src/test/java/com/example/microui/${ad}.java`)]
if (!fs.existsSync(path.join(kit, "tools/lib.mjs"))) throw new Error("Kit klasörünü verin: node tools/kit-al.cjs <klasör>")
fs.rmSync(hedef, { recursive: true, force: true })
for (const ad of dosyalar) {
  const dosya = path.join(hedef, ad)
  fs.mkdirSync(path.dirname(dosya), { recursive: true })
  fs.writeFileSync(dosya, fs.readFileSync(path.join(kit, ad), "utf8").replace(/\r\n/g, "\n"))
}
// Gömülmeyen bir araca bağlı kalan dosya çalışırken düşer; burada yakalanır.
for (const ad of araclar)
  for (const [, bagli] of fs.readFileSync(path.join(hedef, `tools/${ad}.mjs`), "utf8").matchAll(/from '\.\/([\w-]+)\.mjs'/g))
    if (!araclar.includes(bagli)) throw new Error(`${ad}.mjs, listede olmayan ${bagli}.mjs dosyasını kullanıyor`)
const surum = /KIT_VERSION = '([^']+)'/.exec(fs.readFileSync(path.join(hedef, "tools/lib.mjs"), "utf8"))[1]
fs.writeFileSync(path.join(hedef, "dosyalar.ts"), `// @ts-nocheck: dosyalar metin olarak alınır. Bu dosyayı tools/kit-al.cjs yazar.
${dosyalar.map((ad, i) => `import d${i} from "./${ad}" with { type: "text" }`).join("\n")}

export const surum = "${surum}"
export const dosyalar: Record<string, string> = {
${dosyalar.map((ad, i) => `  "${ad}": d${i},`).join("\n")}
}
`)
console.log(`Kit ${surum}: ${dosyalar.length} dosya alındı.`)
