export * as Kurallar from "./kurallar"

import type { Kit } from "@opencode/core/kurum/kit"
import { Settings } from "@opencode/util/kurum/settings"
import fs from "node:fs"
import path from "node:path"

/**
 * Bir sayfanın iş kuralları: test projesinde `is-kurallari/<sayfa>.md`. Tablo elle okunup düzenlenebilir ve Git ile
 * paylaşılır. Kuralı model koddan önerir, kullanıcı onaylar; onaylanmamış kural için test yazılmaz.
 */

export type Durum = "taslak" | "onayli" | "red"
export interface Kural {
  /** K01, K02 ... Reddedilenlerin numarası yeniden kullanılmaz. */
  readonly no: string
  kural: string
  kosul: string
  sonuc: string
  katman: string
  /** "dosya:satır"; kullanıcının eklediği kuralda boş. */
  kaynak: string
  veri: string
  guven: string
  durum: Durum
}

export const dosya = (p: Kit.Proje, sayfa: string) => path.join(p.test, "is-kurallari", `${sayfa}.md`)
const SUTUN = ["No", "Kural", "Koşul", "Beklenen sonuç", "Katman", "Kaynak", "Gereken veri", "Güven", "Onay"]
const ONAY: Record<string, Durum> = { evet: "onayli", bekliyor: "taslak" }

const temiz = (value: unknown, limit = 400) => String(value ?? "").replace(/\s+/g, " ").replace(/\|/g, "/").trim().slice(0, limit)

/** Ekran her tazelendiğinde bütün sayfaların kuralları sorulur; değişmeyen dosya yeniden okunmaz. */
const okunan = new Map<string, { readonly iz: string; readonly rules: readonly Kural[] }>()
export function oku(p: Kit.Proje, sayfa: string): Kural[] {
  const file = dosya(p, sayfa)
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  if (!stat) return []
  const iz = `${stat.mtimeMs}:${stat.size}`
  if (okunan.get(file)?.iz !== iz) okunan.set(file, { iz, rules: coz(file) })
  return okunan.get(file)!.rules.map((item) => ({ ...item }))
}

function coz(file: string): Kural[] {
  const lines = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)
  const rules: Kural[] = []
  let columns: string[] | undefined
  for (const line of lines) {
    if (line.trim().startsWith("|")) {
      const cells = line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim())
      if (!columns) {
        if (cells[0] === "No") columns = cells
        continue
      }
      const cell = (name: string) => cells[columns!.indexOf(name)] ?? ""
      const no = /^K\s*0*(\d+)$/i.exec(cell("No"))?.[1]
      if (!no) continue
      rules.push({
        no: `K${no.padStart(2, "0")}`, kural: cell("Kural"), kosul: cell("Koşul"), sonuc: cell("Beklenen sonuç"), katman: cell("Katman"),
        kaynak: cell("Kaynak").replace(/^-$/, ""), veri: cell("Gereken veri").replace(/^-$/, ""), guven: cell("Güven").replace(/^-$/, ""),
        // Elle yazılan dosyada sütun yoksa kararı kullanıcı uygulamada verir.
        durum: ONAY[cell("Onay").toLocaleLowerCase("tr")] ?? "taslak",
      })
      continue
    }
    const refused = /^- (K\d+): (.*?)(?: \(([^()]*:\d+)\))?$/.exec(line)
    if (refused) rules.push({ no: refused[1]!, kural: refused[2]!, kosul: "", sonuc: "", katman: "", kaynak: refused[3] ?? "", veri: "", guven: "", durum: "red" })
  }
  return rules
}

export function yaz(p: Kit.Proje, sayfa: string, rules: readonly Kural[]) {
  const kept = rules.filter((item) => item.durum !== "red")
  const refused = rules.filter((item) => item.durum === "red")
  const row = (item: Kural) =>
    `| ${[item.no, item.kural, item.kosul, item.sonuc, item.katman, item.kaynak, item.veri, item.guven, item.durum === "onayli" ? "evet" : "bekliyor"].map((cell) => temiz(cell) || "-").join(" | ")} |`
  Settings.writeAtomic(
    dosya(p, sayfa),
    [
      `Onay: ${kept.length > 0 && kept.every((item) => item.durum === "onayli") ? "evet" : "hayır"}`,
      "",
      `# ${sayfa}: iş kuralları`,
      "",
      "Onay sütunu `evet` olan her kural için test yazılır. Bu dosyayı elle de düzenleyebilirsiniz.",
      "",
      `| ${SUTUN.join(" | ")} |`,
      `|${SUTUN.map(() => "---").join("|")}|`,
      ...kept.map(row),
      ...(refused.length ? ["", "## Reddedilenler", "", ...refused.map((item) => `- ${item.no}: ${temiz(item.kural)}${item.kaynak ? ` (${item.kaynak})` : ""}`)] : []),
      "",
    ].join("\n"),
  )
}

const iz = (value: string) => value.toLocaleLowerCase("tr").replace(/[^a-z0-9çğıöşü]+/g, " ").trim()
const sonraki = (rules: readonly Kural[]) => `K${String(Math.max(0, ...rules.map((item) => Number(item.no.slice(1)))) + 1).padStart(2, "0")}`

/** kural.mjs çıktısı. */
export interface Taslak {
  readonly rules: readonly { readonly layer: string; readonly source: string; readonly rule: string; readonly when: string; readonly then: string; readonly data: string; readonly confidence: string; readonly code: string }[]
  readonly calls: number
  readonly requests: number
  readonly failed: number
  readonly dropped: number
  readonly layers?: Record<"bff" | "be", { readonly root?: string; readonly note?: string; readonly matched: number }>
}

/**
 * Yeni taslakları ekler; onaylananlara, reddedilenlere ve sizin yazdıklarınıza dokunmaz, aynı kuralı ikinci kez önermez.
 * Kodun bir bölümü okunamadıysa eski taslaklar da kalır.
 */
export function ekle(p: Kit.Proje, sayfa: string, taslak: Taslak) {
  const rules = oku(p, sayfa).filter((item) => item.durum !== "taslak" || !item.kaynak || taslak.failed > 0)
  const known = new Set(rules.flatMap((item) => [iz(item.kural), ...(item.kaynak ? [item.kaynak] : [])]))
  let added = 0
  for (const item of taslak.rules) {
    if (known.has(iz(item.rule)) || known.has(item.source)) continue
    known.add(iz(item.rule))
    rules.push({
      no: sonraki(rules), kural: temiz(item.rule), kosul: temiz(item.when), sonuc: temiz(item.then), katman: item.layer, kaynak: item.source,
      veri: /^yok$/i.test(item.data) ? "" : temiz(item.data), guven: item.confidence, durum: "taslak",
    })
    added++
  }
  if (rules.length) yaz(p, sayfa, rules)
  return added
}

/** Kuralın dayandığı kod satırları; onay ekranında gösterilir. */
export function kod(p: Kit.Proje, sayfa: string): Record<string, string> {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(p.test, "target", "flow", `${sayfa}-kurallar.json`), "utf8")) as Taslak
    return Object.fromEntries(value.rules.map((item) => [item.source, item.code]))
  } catch {
    return {}
  }
}

/** Kullanıcının onay ekranındaki kararları. Metni değişen ya da onayı kalkan kuralların numaralarını döndürür: testleri artık geçerli değildir. */
export function karar(p: Kit.Proje, sayfa: string, input: readonly Record<string, unknown>[]) {
  const rules = oku(p, sayfa)
  const changed: string[] = []
  for (const item of input) {
    const text = { kural: temiz(item.kural), kosul: temiz(item.kosul), sonuc: temiz(item.sonuc) }
    const durum: Durum = item.durum === "onayli" ? "onayli" : item.durum === "red" ? "red" : "taslak"
    const found = rules.find((other) => other.no === item.no)
    if (!found) {
      if (text.kural && durum !== "red") rules.push({ no: sonraki(rules), ...text, katman: "", kaynak: "", veri: "", guven: "kullanıcı", durum })
      continue
    }
    if (found.durum === "onayli" && (durum !== "onayli" || text.kural !== found.kural || text.kosul !== found.kosul || text.sonuc !== found.sonuc)) changed.push(found.no)
    if (durum !== "red") Object.assign(found, text)
    found.durum = durum
  }
  yaz(p, sayfa, rules)
  return changed
}

export const metin = (item: Kural) =>
  `- ${item.no}: ${item.kural}${item.kosul ? `\n  Koşul: ${item.kosul}` : ""}${item.sonuc ? `\n  Beklenen: ${item.sonuc}` : ""}${item.kaynak ? `\n  Kaynak: ${item.katman} ${item.kaynak}` : ""}${item.veri ? `\n  Veri: ${item.veri}` : ""}`
