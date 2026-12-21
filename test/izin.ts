// İzin düzeyleri: kuralların kendisi ve yöneticinin "Hiç sorma"yı kapatması.
import { MODES, enforceMode, migratePermissions, modeAllowed, modeOf, permissions } from "../kaynak/packages/cli/src/kurum/defaults"
let hata = 0
const ok = (n: string, c: unknown) => { console.log(c ? "  ✓" : "  ✗ HATA", n); if (!c) hata++ }
for (const m of MODES) ok("geri okunuyor: " + m, modeOf(permissions(m)) === m && modeOf(migratePermissions(permissions(m))) === m)
const yasak = (m: (typeof MODES)[number]) => permissions(m).filter((x) => x.effect === "deny").map((x) => x.action + x.resource).join()
ok("Hiç sorma'da 'sor' kuralı yok", permissions("hic").every((x) => x.effect !== "ask"))
ok("yasaklar her düzeyde aynı", MODES.every((m) => yasak(m) === yasak("sor")) && yasak("hic").includes("git push"))
ok("yönetici kapatınca seçilemez, öncekiler seçilir", !modeAllowed("hic", ["hicsorma"]) && modeAllowed("otomatik", ["hicsorma"]) && modeAllowed("hic", []))
ok("önceden açılmışsa bir alt düzeye iner", modeOf(enforceMode(permissions("hic"), ["hicsorma"])) === "otomatik" && modeOf(enforceMode(permissions("hic"), [])) === "hic" && modeOf(enforceMode(permissions("sor"), ["hicsorma"])) === "sor")
console.log(hata ? `${hata} HATA` : "İZİN DÜZEYLERİ: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0)
