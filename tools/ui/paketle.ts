// Düzenleyici ve terminali tek dosyalık varlıklara çevirir. Çıktı kaynak/packages/kurum-ui/assets/uc altına yazılır.
import fs from "node:fs"; import path from "node:path"
const out = path.resolve(import.meta.dir, "../../kaynak/packages/kurum-ui/assets/uc"); fs.rmSync(out, { recursive: true, force: true })
const esm = path.join(import.meta.dir, "node_modules/monaco-editor/esm/vs")
const yap = async (entrypoints: string[], naming: string, format: "esm" | "iife") => {
  const r = await Bun.build({ entrypoints, outdir: out, naming: { entry: naming, asset: "[name].[ext]" }, minify: true, format, target: "browser", loader: { ".ttf": "file" }, publicPath: "/assets/uc/" })
  if (!r.success) { console.error(r.logs); process.exit(1) }
}
await yap([path.join(import.meta.dir, "giris.js")], "duzenleyici.[ext]", "esm")
for (const [ad, yol] of Object.entries({ editor: "editor/editor.worker.js", css: "language/css/css.worker.js", html: "language/html/html.worker.js", json: "language/json/json.worker.js", ts: "language/typescript/ts.worker.js" })) await yap([path.join(esm, yol)], `${ad}.worker.[ext]`, "iife")
const lisans = ["monaco-editor/LICENSE", "monaco-editor/ThirdPartyNotices.txt", "@xterm/xterm/LICENSE"].map((f) => `===== ${f} =====\n${fs.readFileSync(path.join(import.meta.dir, "node_modules", f), "utf8")}`).join("\n\n")
fs.writeFileSync(path.join(out, "LISANSLAR.txt"), lisans)
for (const f of fs.readdirSync(out)) console.log(f, (fs.statSync(path.join(out, f)).size / 1e6).toFixed(2) + " MB")
