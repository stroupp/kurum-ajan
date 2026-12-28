// Var olan testleri exe yerine npm ile kurulmuş paketle çalıştırır:  KURUM_NPM=<...\kurum-ajan\kurum-ajan.mjs> node -r ./npm-kip.cjs e2e.cjs
const cp = require("child_process"), path = require("path"), M = process.env.KURUM_NPM
if (!M) throw new Error("KURUM_NPM ile kurulu paketteki kurum-ajan.mjs yolunu verin.")
for (const ad of ["spawn", "spawnSync", "execFileSync", "execFile"]) {
  const asil = cp[ad]
  cp[ad] = function (f, a, o, ...k) {
    if (!/kurum-ajan\.exe$/i.test(String(f))) return asil.apply(this, arguments)
    const env = { ...(o?.env ?? process.env) }
    env.KURUM_VERI ??= path.join(path.dirname(String(f)), "veri")
    return asil.call(this, process.execPath, [M, ...(a ?? [])], { ...o, env, windowsHide: true }, ...k)
  }
}
