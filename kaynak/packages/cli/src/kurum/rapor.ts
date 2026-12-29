export * as Rapor from "./rapor"

import type { Kit } from "@opencode/core/kurum/kit"
import { Settings } from "@opencode/util/kurum/settings"
import path from "node:path"
import { Kurallar } from "./kurallar"
import type { Plan, Sayfa } from "./otomasyon"

/**
 * Test otomasyonunun durum raporu: tek dosyalık, dışarıya bağlanmayan bir HTML. Yalnızca programın kendi ölçtüğünü yazar;
 * kazanılan insan süresi gibi ölçülmemiş bir sayı içermez.
 */

const kacis = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
const gun = (value: string | undefined) => (value ? new Date(value).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-")
const sure = (seconds: number) => (seconds < 60 ? `${seconds} sn` : seconds < 5400 ? `${Math.round(seconds / 60)} dk` : `${(seconds / 3600).toLocaleString("tr-TR", { maximumFractionDigits: 1 })} sa`)
const kisa = (value: string, limit = 600) => (value.length > limit ? `${value.slice(0, limit)}…` : value)

const STIL = `body{font:14px/1.5 "Segoe UI",system-ui,sans-serif;color:#172022;background:#fff;margin:0;padding:32px;max-width:1080px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:32px 0 8px}h3{font-size:14px;margin:18px 0 6px}
p{margin:0 0 8px}.soluk{color:#5a6a6c}
.ozet{display:flex;flex-wrap:wrap;gap:10px 36px;margin:24px 0;padding:16px 0;border-block:1px solid #d9e0e0}
.ozet div{min-width:130px}.ozet b{display:block;font-size:24px;line-height:1.25;font-variant-numeric:tabular-nums}.ozet small{color:#5a6a6c;display:block}
table{border-collapse:collapse;width:100%;margin:8px 0}th,td{text-align:left;vertical-align:top;padding:6px 10px 6px 0;border-bottom:1px solid #e3e9e9}
th{font-weight:600;color:#5a6a6c;font-size:12.5px}td.sayi,th.sayi{text-align:right;font-variant-numeric:tabular-nums}
.iyi{color:#1c7a45}.kotu{color:#b3261e;font-weight:600}pre{white-space:pre-wrap;font:12.5px/1.45 Consolas,monospace;margin:4px 0 0}
svg{display:block;width:100%;max-width:760px}svg text{font:12px "Segoe UI",system-ui,sans-serif;fill:#5a6a6c}summary{cursor:pointer;color:#5a6a6c}
@media print{body{padding:0;max-width:none}h2{break-after:avoid}tr,svg{break-inside:avoid}}`
/** Sayı olan başlık ve hücre; sağa yaslanır. */
const sayi = (value: string | number) => `\u0001${value}`
const hucre = (etiket: string, value: string) => (value.startsWith("\u0001") ? `<${etiket} class="sayi">${value.slice(1)}</${etiket}>` : `<${etiket}>${value}</${etiket}>`)
const tablo = (heads: string[], rows: string[][]) => `<table><thead><tr>${heads.map((head) => hucre("th", head)).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => hucre("td", cell)).join("")}</tr>`).join("")}</tbody></table>`
export type Olgu = readonly [ad: string, deger: string, not: string]
const ozet = (facts: readonly Olgu[]) => `<div class="ozet">${facts.map(([label, value, note]) => `<div>${label}<b>${kacis(value)}</b><small>${kacis(note)}</small></div>`).join("")}</div>`
const sayfa = (baslik: string, govde: string) => `<!doctype html>\n<html lang="tr"><head><meta charset="utf-8"><title>${kacis(baslik)}</title>\n<style>\n${STIL}\n</style></head><body>\n${govde}\n</body></html>\n`
/** Kullanım özeti de aynı biçimi kullanır. */
export const bicim = { kacis, gun, sure, tablo, sayi, ozet, sayfa }

/** Bir sayfanın kuralları ve her birinin bu akıştaki durumu. */
function kurallar(p: Kit.Proje, item: Sayfa) {
  const tested = new Set(item.test[p.mod]?.kurallar ?? [])
  return Kurallar.oku(p, item.ad)
    .filter((rule) => rule.durum !== "red")
    .map((rule) => {
      const note = item.kuralNot?.[rule.no]
      const [sinif, durum] =
        rule.durum === "taslak" ? ["", "Onay bekliyor"]
        : note?.tur === "product-bug" ? ["kotu", "Uygulama uymuyor"]
        : note ? ["", "Test edilemedi"]
        : tested.has(rule.no) ? ["iyi", "Testi geçiyor"]
        : ["", "Testi yazılacak"]
      return { rule, note, sinif: sinif!, durum: durum! }
    })
}

export function hazirla(p: Kit.Proje, plan: Plan, tamam: (item: Sayfa) => boolean) {
  const pages = plan.sayfalar.filter((item) => item.secili)
  const rules = new Map(pages.map((item) => [item.ad, kurallar(p, item)]))
  const all = [...rules.values()].flat()
  const approved = all.filter((item) => item.rule.durum === "onayli")
  const level = (item: Sayfa) => ({ acilis: 1, ana: 2, kural: 3 })[item.test[p.mod]?.seviye ?? "acilis"]
  const done = pages.filter(tamam)
  const stuck = pages.filter((item) => item.engel?.mod === p.mod)
  const bugs = [
    ...stuck.filter((item) => item.engel!.tur === "Olası uygulama hatası").map((item) => ({ sayfa: item.ad, ne: "Akış", metin: item.engel!.neden, zaman: item.engel!.zaman })),
    ...pages.flatMap((item) => rules.get(item.ad)!.filter(({ note }) => note?.tur === "product-bug").map(({ rule, note }) => ({ sayfa: item.ad, ne: `${rule.no}: ${rule.kural}`, metin: note!.neden, zaman: note!.zaman }))),
  ]
  const scenarios = pages.reduce((sum, item) => sum + (item.test[p.mod]?.senaryo ?? 0), plan.giris.test[p.mod]?.senaryo ?? 0)
  const spent = pages.reduce((sum, item) => ({ sure: sum.sure + (item.olcum?.sure ?? 0), kosu: sum.kosu + (item.olcum?.kosu ?? 0), kosuSure: sum.kosuSure + (item.olcum?.kosuSure ?? 0), duzeltme: sum.duzeltme + (item.olcum?.duzeltme ?? 0), sayfa: sum.sayfa + (item.olcum ? 1 : 0) }), { sure: 0, kosu: 0, kosuSure: 0, duzeltme: 0, sayfa: 0 })
  const full = plan.toplu?.mod === p.mod ? plan.toplu : undefined
  const place = p.mod === "lokal" ? `Lokal (${p.lokal.adres})` : `Test ortamı (${p.ortam.adres})`
  const name = path.basename(p.test)
  const facts: Olgu[] = [
    ["Tamamlanan sayfa", `${done.length} / ${pages.length}`, stuck.length ? `${stuck.length} sayfa takıldı` : ""],
    ["Geçen senaryo", String(scenarios), "Programın kendi koşusunda"],
    ...(all.length ? [["Testi geçen iş kuralı", `${approved.filter((item) => item.durum === "Testi geçiyor").length} / ${approved.length}`, all.length > approved.length ? `${all.length - approved.length} kural onay bekliyor` : ""] as const] : []),
    ["Olası uygulama hatası", String(bugs.length), bugs.length ? "Geliştirici doğrulamalı" : ""],
    ["Son toplu koşu", full ? `${full.gecen} / ${full.senaryo}` : "Yapılmadı", full ? `${gun(full.zaman)}, ${sure(full.sure)}${full.kararsiz ? `; ${full.kararsiz} senaryo yalnızca tek başına geçti` : ""}` : "Testlerin birlikte de geçtiği henüz görülmedi"],
  ]
  const tick = (ok: boolean) => (ok ? '<span class="iyi">✓</span>' : "-")
  const ruled = pages.filter((item) => rules.get(item.ad)!.length > 0)
  const outside = plan.sayfalar.filter((item) => !item.secili)
  const nights = (plan.geceler ?? []).slice(-7).reverse()

  const html = sayfa(`Test otomasyonu durum raporu: ${name}`, `<h1>Test otomasyonu durum raporu</h1>
<p class="soluk">${kacis(name)} · ${kacis(place)} · ${gun(new Date().toISOString())}</p>
${ozet(facts)}
${bugs.length ? `<h2>Olası uygulama hataları</h2><p class="soluk">Test ajanının gördüğü ve uygulamanın yanlış davrandığını düşündüğü durumlar. Hata sayılması için bir geliştiricinin doğrulaması gerekir.</p>${tablo(["Sayfa", "Kural ya da akış", "Ne görüldü", "Zaman"], bugs.map((item) => [kacis(item.sayfa), kacis(item.ne), kacis(kisa(item.metin)), gun(item.zaman)]))}` : ""}
${stuck.length ? `<h2>Takılan sayfalar</h2>${tablo(["Sayfa", "Neden", "Ayrıntı", "Zaman"], stuck.map((item) => [kacis(item.ad), kacis(item.engel!.tur), `<pre>${kacis(kisa(item.engel!.neden))}</pre>`, gun(item.engel!.zaman)]))}` : ""}
<h2>Sayfalar</h2>
${tablo(["Sayfa", "Modül", "Adres", "Açılış", "Ana akış", ...(ruled.length ? ["İş kuralı"] : []), sayi("Senaryo"), "Son geçiş", sayi("Çalışma"), sayi("Koşu"), sayi("Düzeltme")], pages.map((item) => {
  const own = item.test[p.mod]
  const list = rules.get(item.ad)!.filter((other) => other.rule.durum === "onayli")
  return [
    kacis(item.ad), kacis(item.modul), kacis(item.rota || "-"), tick(own !== undefined), tick(own !== undefined && level(item) >= 2),
    ...(ruled.length ? [list.length ? `${list.filter((other) => other.durum === "Testi geçiyor").length} / ${list.length}` : "-"] : []),
    sayi(own?.senaryo ?? 0), gun(own?.zaman), sayi(item.olcum ? sure(item.olcum.sure) : "-"), sayi(item.olcum?.kosu ?? 0), sayi(item.olcum?.duzeltme ?? 0),
  ]
}))}
${ruled.length ? `<h2>İş kuralları</h2>${ruled.map((item) => `<h3>${kacis(item.ad)}</h3>${tablo(["No", "Kural", "Beklenen", "Kaynak", "Durum"], rules.get(item.ad)!.map(({ rule, note, sinif, durum }) => [rule.no, kacis([rule.kural, rule.kosul].filter(Boolean).join(" Koşul: ")), kacis(rule.sonuc || "-"), kacis(rule.kaynak || "Kullanıcı"), `<span class="${sinif}">${durum}</span>${note && note.tur === "not-testable" ? `<br><small class="soluk">${kacis(kisa(note.neden, 200))}</small>` : ""}`]))}`).join("")}` : ""}
${nights.length ? `<h2>Gece çalışmaları</h2>${tablo(["Başlangıç", "Bitiş", sayi("Geçen sayfa"), sayi("Takılan sayfa"), "Sonuç"], nights.map((item) => [gun(item.basla), gun(item.bitir), sayi(item.gecen.length), sayi(item.takilan.length), kacis(item.not ?? "-")]))}` : ""}
<h2>Ölçümler</h2>
<p>${spent.sayfa ? `${spent.sayfa} sayfa için program toplam ${sure(spent.sure)} çalıştı; sayfa başına ortalama ${sure(Math.round(spent.sure / spent.sayfa))}. Testler ${spent.kosu} kez koşuldu (${sure(spent.kosuSure)}), ${spent.duzeltme} kez düzeltme gerekti.` : "Henüz ölçüm yok."}</p>
<h2>Nasıl okunmalı?</h2>
<p>Bir sayfa, testi yazan modelin sözüyle değil, programın kendi koşusunda geçince tamamlanmış sayılır. Testin geçmesi sayfada hata olmadığını göstermez; yalnızca yazılan senaryolar denenmiştir. Çalışma süresi programın harcadığı süredir, kazanılan insan süresi ölçülmemiştir.</p>
${outside.length ? `<p class="soluk">Kapsam dışında bırakılan ${outside.length} sayfa: ${kacis(outside.map((item) => item.ad).join(", "))}.</p>` : ""}`)
  const stamp = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  const dosya = path.join(p.test, "otomasyon", "rapor", `rapor-${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}.html`)
  Settings.writeAtomic(dosya, html)
  const metin = [
    `Test otomasyonu durumu: ${name}, ${gun(stamp.toISOString())}`,
    ...facts.map(([label, value, note]) => `- ${label}: ${value}${note ? ` (${note})` : ""}`),
    ...(bugs.length ? ["", "Olası uygulama hataları:", ...bugs.map((item) => `- ${item.sayfa}, ${item.ne}: ${kisa(item.metin, 200).replace(/\s+/g, " ")}`)] : []),
    ...(stuck.length ? ["", "Takılan sayfalar:", ...stuck.map((item) => `- ${item.ad}: ${item.engel!.tur}`)] : []),
  ].join("\n")
  return { html, dosya, metin }
}
