// Java testlerinin üstünde çalıştığı proje: ornek-java'nın kendi Git deposu olan kopyası (test/proje-java).
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process")
const PR = path.join(__dirname, "proje-java")
if (!fs.existsSync(path.join(PR, ".git"))) {
  fs.cpSync(path.join(__dirname, "ornek-java"), PR, { recursive: true, filter: (s) => path.basename(s) !== "target" })
  fs.writeFileSync(path.join(PR, ".gitignore"), "target/\n")
  const git = (...a) => execFileSync("git", ["-c", "core.autocrlf=false", ...a], { cwd: PR, stdio: "ignore" })
  git("init", "-q"); git("config", "core.autocrlf", "false"); git("add", "."); git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-qm", "ilk")
}
module.exports = { PR }
