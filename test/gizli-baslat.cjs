// Testlerin exe ile başlattığı programlar pencere açmasın:  node -r ./gizli-baslat.cjs e2e.cjs
const cp = require("child_process")
for (const ad of ["spawn", "spawnSync", "execFile", "execFileSync"]) {
  const asil = cp[ad]
  cp[ad] = function (f, a, o, ...k) { return Array.isArray(a) ? asil.call(this, f, a, { windowsHide: true, ...(typeof o === "function" ? {} : o) }, ...(typeof o === "function" ? [o] : k)) : asil.apply(this, arguments) }
}
