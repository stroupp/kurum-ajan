// Gece penceresi: bun run test/zaman.ts
import { pencere, sonrakiBaslama } from "../kaynak/packages/cli/src/kurum/otomasyon"
let hata = 0
const ok = (ad: string, kosul: boolean, ek: unknown = "") => { console.log(kosul ? "  ✓" : "  ✗ HATA", ad, kosul ? "" : JSON.stringify(ek)); if (!kosul) hata++ }
// 2027-01-04 pazartesidir.
const an = (gun: number, saat: string) => +new Date(2027, 0, 3 + gun, ...(saat.split(":").map(Number) as [number, number]))
const yaz = (ms: number | undefined) => (ms === undefined ? "-" : new Date(ms).toLocaleString("tr-TR", { weekday: "short", hour: "2-digit", minute: "2-digit" }))
const z = { acik: true, basla: "20:00", bitir: "07:00", gunler: [1, 2, 3, 4, 5] }
const p = (ms: number, v = z) => { const w = pencere(v, ms); return w ? `${yaz(w.basla)}-${yaz(w.bitir)}` : "" }
ok("akşam başlar", p(an(1, "20:00")) === `${yaz(an(1, "20:00"))}-${yaz(an(2, "07:00"))}`, p(an(1, "20:00")))
ok("gece yarısından sonra aynı pencere", p(an(2, "03:00")) === p(an(1, "23:00")) && p(an(2, "03:00")) !== "")
ok("mesaide kapalı", p(an(2, "07:00")) === "" && p(an(2, "12:00")) === "" && p(an(1, "19:59")) === "")
ok("cuma gecesi cumartesi sabahına uzar", p(an(6, "06:59")) === `${yaz(an(5, "20:00"))}-${yaz(an(6, "07:00"))}`)
ok("cumartesi akşamı ve pazartesi sabahı çalışmaz", p(an(6, "21:00")) === "" && p(an(1, "02:00")) === "")
ok("gün içi pencere", p(an(3, "13:00"), { ...z, basla: "12:00", bitir: "14:00" }) !== "" && p(an(3, "14:00"), { ...z, basla: "12:00", bitir: "14:00" }) === "")
ok("sonraki başlama: bugün, yarın, hafta sonu atlanır", sonrakiBaslama(z, an(1, "08:00")) === an(1, "20:00") && sonrakiBaslama(z, an(1, "20:00")) === an(2, "20:00") && sonrakiBaslama(z, an(5, "21:00")) === an(8, "20:00"), yaz(sonrakiBaslama(z, an(5, "21:00"))))
ok("yalnızca bir gün seçiliyse gelecek hafta", sonrakiBaslama({ ...z, gunler: [1] }, an(1, "21:00")) === an(8, "20:00"))
console.log(hata ? `${hata} HATA` : "GECE PENCERESİ: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0)
