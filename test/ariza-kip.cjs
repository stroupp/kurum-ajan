// Kurulu npm paketini, bu bilgisayarda kurulamayan koşulları taklit ederek çalıştırır:
//   KURUM_NPM=<...\kurum-ajan\kurum-ajan.mjs> KURUM_ARIZA=<ag|disk> node -r ./ariza-kip.cjs dal.cjs <geri|koruma|saglam>
//   KURUM_NPM=<...> node -r ./ariza-kip.cjs dal.cjs ariza
// ag: sabit bağlantısı ve dosya numarası olmayan ağ sürücüsü.  disk: .git, projeden başka bir diskte.
// "ariza" parçası hataları test sürerken açıp kapatır; adlarını veri klasörünün yanındaki ariza.txt dosyasına yazar.
const cp = require("child_process"), fs = require("fs"), path = require("path"), M = process.env.KURUM_NPM
const calisan = path.basename(process.argv[1] ?? "")
if (!M) throw new Error("KURUM_NPM ile kurulu paketteki kurum-ajan.mjs yolunu verin.")

if (calisan === "opencode.mjs") {
  const { linkSync, lstatSync, renameSync, copyFileSync, readFileSync } = fs, dosya = path.join(process.env.KURUM_VERI, "..", "ariza.txt")
  const acik = (ad) => process.env.KURUM_ARIZA === ad || (fs.existsSync(dosya) && readFileSync(dosya, "utf8").split(" ").includes(ad))
  const icerde = (yol) => /[\\/]\.git[\\/]kurum-ajan[\\/]/.test(String(yol))
  const hata = (code, syscall, yol) => Object.assign(new Error(`${code}: taklit edilen hata, ${syscall} '${yol}'`), { code, syscall, path: String(yol) })
  fs.linkSync = (from, to) => {
    if (acik("ag")) throw hata("ENOTSUP", "link", from)
    if (acik("disk") && icerde(from) !== icerde(to)) throw hata("EXDEV", "link", from)
    return linkSync(from, to)
  }
  fs.lstatSync = (yol, secenek) => {
    if (acik("erisim") && /[\\/]z\.txt$/.test(String(yol))) throw hata("EPERM", "lstat", yol)
    const sonuc = lstatSync(yol, secenek)
    if (sonuc && secenek?.bigint && acik("ag")) sonuc.ino = 0n
    return sonuc
  }
  fs.renameSync = (from, to) => {
    if (acik("erisim") && /[\\/]z\.txt$/.test(String(to))) throw hata("EPERM", "rename", to)
    if (acik("dizin") && /index\.lock$/.test(String(from))) throw hata("EPERM", "rename", from)
    if (acik("disk") && icerde(from) !== icerde(to)) throw hata("EXDEV", "rename", from)
    return renameSync(from, to)
  }
  fs.readFileSync = (yol, ...ek) => {
    if (acik("okunmaz") && /[\\/]\.git[\\/]index$/.test(String(yol))) throw hata("EBUSY", "open", yol)
    return readFileSync(yol, ...ek)
  }
  fs.copyFileSync = (from, to, ...ek) => {
    if (acik("dolu") && /[\\/]cop[\\/]/.test(String(to))) throw hata("ENOSPC", "copyfile", to)
    return copyFileSync(from, to, ...ek)
  }
} else if (calisan === "kurum-ajan.mjs") {
  const { spawn } = cp
  cp.spawn = (f, a, ...ek) => spawn(f, a.some((x) => /opencode\.mjs$/.test(x)) ? ["--require", __filename, ...a] : a, ...ek)
  require("module").syncBuiltinESMExports()
} else {
  const { spawn } = cp
  cp.spawn = (f, a, o, ...ek) => (/kurum-ajan\.exe$/i.test(String(f)) ? spawn(process.execPath, ["--require", __filename, M, ...a], { ...o, windowsHide: true }, ...ek) : spawn(f, a, o, ...ek))
}
