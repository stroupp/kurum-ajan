export * as KullanimRaporu from "./kullanim"

import type { Kullanim } from "@opencode/core/kurum/kullanim"
import { Settings } from "@opencode/util/kurum/settings"
import fs from "node:fs"
import path from "node:path"
import { Otomasyon } from "./otomasyon"
import { Rapor } from "./rapor"

/**
 * Bu bilgisayardaki kullanımın özeti. Rakamların hepsi sohbet kaydından, denetim kaydından ve test otomasyonunun
 * planından sayılır; tahmin (örneğin kazanılan insan süresi) içermez.
 */

const { kacis, sure, tablo, sayi, ozet, sayfa } = Rapor.bicim
const GUN = 24 * 60 * 60_000
const say = (value: number) => value.toLocaleString("tr-TR")
const kisaSay = (value: number) => (value < 1_000_000 ? say(value) : `${(value / 1_000_000).toLocaleString("tr-TR", { maximumFractionDigits: 1 })} milyon`)
const tarih = (time: number, year = false) => new Date(time).toLocaleDateString("tr-TR", { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}) })
const saniye = (ms: number) => Math.round(ms / 1000)
const ad = (folder: string) => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder

/** Araçlar kullanıcının anlayacağı işlere toplanır. */
const ISLER: readonly [string, readonly string[]][] = [
  ["Dosya okuma", ["read"]],
  ["Dosya değiştirme", ["edit", "write", "patch"]],
  ["Projede arama", ["grep", "glob"]],
  ["Komut çalıştırma", ["shell"]],
  ["Test koşma ve test araçları", ["test_kiti"]],
  ["Test veritabanından okuma", ["veritabani"]],
  ["Edge'i kullanma", ["browser"]],
  ["Masaüstü uygulaması kullanma", ["desktop"]],
  ["Görsel inceleme", ["gorsel_incele"]],
  ["Alt ajan başlatma", ["subagent"]],
]

interface Arac {
  readonly name: string
  readonly calls: number
  readonly failed: number
}

/** Dönemdeki denetim kayıtlarından sayılanlar. Araç satırları çok olduğu için yalnızca aranan türler çözülür. */
function denetim(from: number, to: number) {
  const found = { engellenen: 0, bekleme: 0, beklenen: 0, geri: 0 }
  const folder = path.join(Settings.root(), "denetim")
  if (!fs.existsSync(folder)) return found
  const day = (time: number) => new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
  for (const name of fs.readdirSync(folder)) {
    if (!name.endsWith(".jsonl") || name.slice(0, 10) < day(from) || name.slice(0, 10) > day(to)) continue
    for (const line of fs.readFileSync(path.join(folder, name), "utf8").split("\n")) {
      const tur = /"tur":"(engellendi|bekleme|geri-al)"/.exec(line)?.[1]
      if (!tur) continue
      try {
        const item = JSON.parse(line) as { zaman: string; saniye?: number; yon?: string }
        const time = Date.parse(item.zaman)
        if (time < from || time >= to) continue
        if (tur === "engellendi") found.engellenen++
        else if (tur === "bekleme") {
          found.bekleme++
          found.beklenen += item.saniye ?? 0
        } else found.geri += item.yon === "ileri" ? -1 : 1
      } catch {
        // Yarım kalmış satır.
      }
    }
  }
  return found
}

/** Gün başına iş; tek seri olduğu için açıklama kutusu yoktur, değerler tabloda da durur. */
function grafik(days: readonly { readonly gun: string; readonly is: number }[], from: number, count: number) {
  const values = Array.from({ length: count }, (_, index) => {
    const date = new Date(from + index * GUN + GUN / 2)
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
    return { time: +date, is: days.find((item) => item.gun === key)?.is ?? 0 }
  })
  const most = Math.max(...values.map((item) => item.is))
  if (most === 0) return ""
  // Eksen yuvarlak bir sayıda biter.
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((item) => item * 4 >= most) ?? Math.ceil(most / 4)
  const top = Math.ceil(most / step) * step
  const [w, h, left, base] = [760, 200, 36, 172]
  const band = (w - left) / count
  const bar = Math.min(24, Math.max(3, band - 2))
  const y = (value: number) => base - (value / top) * (base - 18)
  const round = (value: number) => Math.round(value * 10) / 10
  const lines = Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step)
  const ticks = [...new Set([0, Math.floor((count - 1) / 2), count - 1])]
  return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Günlere göre verilen iş sayısı; en çok ${most}">
${lines.map((value) => `<line x1="${left}" x2="${w}" y1="${round(y(value))}" y2="${round(y(value))}" stroke="${value === 0 ? "#aebaba" : "#e3e9e9"}"/><text x="${left - 8}" y="${round(y(value)) + 4}" text-anchor="end">${say(value)}</text>`).join("")}
${values.flatMap((item, index) => {
  if (item.is === 0) return []
  const x = round(left + index * band + (band - bar) / 2)
  const height = base - y(item.is)
  const r = Math.min(4, bar / 2, height)
  return `<path fill="#00799c" d="M${x},${base}v${-round(height - r)}q0,${-r} ${r},${-r}h${round(bar - 2 * r)}q${r},0 ${r},${r}v${round(height - r)}z"><title>${kacis(tarih(item.time))}: ${say(item.is)} iş</title></path>`
}).join("")}
${ticks.map((index) => `<text x="${round(left + index * band + band / 2)}" y="${h - 8}" text-anchor="${index === 0 ? "start" : index === count - 1 ? "end" : "middle"}">${kacis(tarih(values[index]!.time))}</text>`).join("")}
</svg>`
}

export async function hazirla(period: number, now = Date.now()) {
  const count = [7, 30, 90].includes(period) ? period : 30
  const midnight = new Date(now)
  midnight.setHours(0, 0, 0, 0)
  const from = new Date(midnight).setDate(midnight.getDate() - (count - 1))
  const stats = (await Otomasyon.cagir("GET", `/api/experimental/session/stats?from=${from}&to=${now}&tools=detail`)).data as {
    readonly tokens: { readonly input: number; readonly output: number; readonly reasoning: number; readonly cache: { readonly read: number; readonly write: number } }
    readonly tools: { readonly usage: readonly Arac[] }
    readonly kurum: Kullanim.Ozet
  }
  const k = stats.kurum
  const log = denetim(from, now)
  const projects = Otomasyon.projeler()
  const passed = projects.reduce((sum, item) => sum + item.gecisler.filter((time) => time >= from).length, 0)
  const rest = new Map(stats.tools.usage.map((item) => [item.name, item]))
  const work = [
    ...ISLER.map(([label, names]) => {
      const own = names.flatMap((name) => rest.get(name) ?? [])
      for (const name of names) rest.delete(name)
      return { label, calls: own.reduce((sum, item) => sum + item.calls, 0), failed: own.reduce((sum, item) => sum + item.failed, 0) }
    }),
    { label: "Diğer", calls: [...rest.values()].reduce((sum, item) => sum + item.calls, 0), failed: [...rest.values()].reduce((sum, item) => sum + item.failed, 0) },
  ].filter((item) => item.calls > 0)
  const active = k.gunler.filter((item) => item.is > 0).length
  const range = `${tarih(from)} – ${tarih(now, true)}`
  const facts: Rapor.Olgu[] = [
    ["Verilen iş", say(k.is), `${say(k.sohbet)} sohbette`],
    ["Ajanın çalıştığı süre", sure(saniye(k.sure)), k.ortanca ? `Bir iş ortanca ${sure(saniye(k.ortanca))}` : ""],
    ["Kullanılan gün", `${active} / ${count}`, ""],
    ["Değiştirilen dosya", say(k.dosya), k.dosya ? `+${say(k.eklenen)} −${say(k.silinen)} satır` : ""],
    ...(projects.length ? [["Testi geçen sayfa", say(passed), "Bu dönemde, test otomasyonunda"] as const] : []),
  ]
  const input = stats.tokens.input + stats.tokens.cache.read + stats.tokens.cache.write
  const output = stats.tokens.output + stats.tokens.reasoning
  const html = sayfa(`Kurum Ajan kullanım özeti: ${range}`, `<h1>Kurum Ajan kullanım özeti</h1>
<p class="soluk">${kacis(range)} · bu bilgisayardaki kullanım</p>
${ozet(facts)}
${k.is ? `<h2>Günlere göre verilen iş</h2>
${grafik(k.gunler, from, count)}
<details><summary>Tablo olarak göster</summary>${tablo(["Gün", sayi("Verilen iş"), sayi("Ajanın çalıştığı süre")], k.gunler.map((item) => [kacis(tarih(Date.parse(`${item.gun}T12:00:00`), true)), sayi(say(item.is)), sayi(sure(saniye(item.sure)))]))}</details>
<h2>Projeler</h2>
${tablo(["Proje", sayi("Sohbet"), sayi("Verilen iş"), sayi("Ajanın çalıştığı süre"), sayi("Değiştirilen dosya")], k.klasorler.slice(0, 20).map((item) => [kacis(ad(item.klasor)), sayi(say(item.sohbet)), sayi(say(item.is)), sayi(sure(saniye(item.sure))), sayi(say(item.dosya))]))}` : "<p>Bu dönemde sohbet yok.</p>"}
${projects.length ? `<h2>Test otomasyonu</h2>
<p class="soluk">Projelerin bugünkü hali; ayrıntısı her projenin kendi durum raporundadır.</p>
${tablo(["Test projesi", sayi("Tamamlanan sayfa"), sayi("Geçen senaryo"), sayi("Testli iş kuralı"), sayi("Programın çalıştığı süre"), "Son toplu koşu"], projects.map((item) => [kacis(ad(item.klasor)), sayi(`${item.tamam} / ${item.toplam}`), sayi(say(item.senaryo)), sayi(say(item.kural)), sayi(sure(item.sure)), item.toplu ? `${item.toplu.gecen} / ${item.toplu.senaryo} geçti, ${Rapor.bicim.gun(item.toplu.zaman)}` : "Yapılmadı"]))}` : ""}
${work.length ? `<h2>Ajan neler yaptı?</h2>
${tablo(["İşlem", sayi("Kez"), sayi("Hata veren")], work.toSorted((a, b) => b.calls - a.calls).map((item) => [item.label, sayi(say(item.calls)), sayi(say(item.failed))]))}` : ""}
<h2>Güvenlik ve sunucu kullanımı</h2>
${tablo(["Ölçüm", sayi("Değer")], [
  ["Kurum dışına gitmesi engellenen bağlantı", sayi(say(log.engellenen))],
  ["Kullanıcının elle geri aldığı değişiklik parçası", sayi(say(Math.max(0, log.geri)))],
  ["Model sunucusunun istek sınırında bekleme", sayi(log.bekleme ? `${say(log.bekleme)} kez, ${sure(log.beklenen)}` : "0")],
  ["Modele gönderilen / modelden gelen metin (token)", sayi(`${kisaSay(input)} / ${kisaSay(output)}`)],
])}
<h2>Nasıl ölçüldü?</h2>
<p>Verilen iş, sohbete yazılan her mesajdır. Ajanın çalıştığı süre, modelin yanıtları ve çalıştırdığı araçlar için geçen süredir; onay beklenen süre ayrılamadığı için tek adım en çok 15 dakika sayılır. Test otomasyonunun kendi sohbetleri bu iki sayıya girmez. Kazanılan insan süresi ölçülmemiştir ve burada yer almaz.</p>`)
  const metin = [`Kurum Ajan kullanım özeti (${range})`, ...facts.map(([label, value, note]) => `- ${label}: ${value}${note ? ` (${note})` : ""}`), `- Kurum dışına gitmesi engellenen bağlantı: ${say(log.engellenen)}`].join("\n")
  return { html, metin, gun: count }
}

export function kaydet(html: string, count: number) {
  const now = new Date()
  const file = path.join(Settings.root(), "disa-aktarilan", `kullanim-ozeti-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}-${count}-gun.html`)
  Settings.writeAtomic(file, html)
  return file
}
