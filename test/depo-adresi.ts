// Uzak depo adresinden sunucuyu bulma ve ana dal adları: ağ kilidi ve gönderme yasağı bunlara dayanır.
import { gorunen, sunucu, sunucuDenetle } from "../kaynak/packages/cli/src/kurum/ui-depo"
import { anaDal } from "../kaynak/packages/cli/src/kurum/files"
let hata = 0
const ok = (n: string, c: unknown, x: unknown = "") => { console.log(c ? "  ✓" : "  ✗ HATA", n, c ? "" : JSON.stringify(x)); if (!c) hata++ }
const ADRES: [string, string | undefined, string][] = [
  ["https://bitbucket.kurum.local/scm/lim/limit.git", "bitbucket.kurum.local", "bitbucket.kurum.local/scm/lim/limit"], ["https://ali:gizli@bitbucket.kurum.local/scm/x.git", "bitbucket.kurum.local", "bitbucket.kurum.local/scm/x"], ["ssh://git@bitbucket.kurum.local:7999/lim/limit.git", "bitbucket.kurum.local", "bitbucket.kurum.local/lim/limit"], ["git@bitbucket.kurum.local:lim/limit.git", "bitbucket.kurum.local", "bitbucket.kurum.local/lim/limit"], ["bitbucket:lim/limit.git", "bitbucket", "bitbucket/lim/limit"],
  ["C:/depolar/uzak.git", undefined, "uzak"], ["C:\\depolar\\uzak.git", undefined, "uzak"], ["../uzak.git", undefined, "uzak"], ["file:///C:/depolar/uzak.git", undefined, "uzak"],
  ["//8.8.8.8/x/y.git", "8.8.8.8", ""], ["\\\\8.8.8.8\\x\\y.git", "8.8.8.8", ""], ["file://8.8.8.8/x/y.git", "8.8.8.8", ""], ["file:////8.8.8.8/x/y.git", "8.8.8.8", ""], ["file://///8.8.8.8/x", "8.8.8.8", ""], ["file:///%2F%2F8.8.8.8/x", "8.8.8.8", ""], ["file:///\\\\8.8.8.8\\x", "8.8.8.8", ""],
]
const kacan = ADRES.filter(([url, s, g]) => sunucu(url) !== s || (g && gorunen(url) !== g)); ok(`adreslerin sunucusu ve görünen hali (${ADRES.length})`, kacan.length === 0, kacan.map(([u]) => [u, sunucu(u), gorunen(u)]))
const izin = async (url: string) => sunucuDenetle(url, "C:/").then(() => true, () => false); const gecen = []; for (const u of ["https://8.8.8.8/x.git", "//8.8.8.8/x", "file://8.8.8.8/x", "file:////8.8.8.8/x", "git@8.8.8.8:x.git", "ext::sh -c x", "git://8.8.8.8/x", "\\\\?\\UNC\\8.8.8.8\\x"]) if (await izin(u)) gecen.push(u); ok("dış adreslerin hiçbiri geçmedi", gecen.length === 0, gecen); ok("iç ağ ve yerel klasör geçti", (await izin("https://10.0.0.5/x.git")) && (await izin("C:/Windows")) && (await izin("file:///C:/Windows")))
const ana = ["main", "master", "Develop", "dev", "test", "uat", "prod", "production", "release", "release/1.2", "releases/1.2", "release-candidate", "release-rc1", "release_2026", "release1.2", "releasev2", "staging", "live"], degil = ["ozellik/limit", "test-duzeltme", "maintenance", "dev/ali", "released-notes", "release-notu-duzeltme", "release-rcx-degil", "feature/release/1", "devops", "liveness"]
ok("ana dal adları", ana.every(anaDal) && !degil.some(anaDal), [ana.filter((x) => !anaDal(x)), degil.filter(anaDal)])
console.log(hata ? `${hata} HATA` : "DEPO ADRESİ: HEPSİ GEÇTİ"); process.exit(hata ? 1 : 0)
