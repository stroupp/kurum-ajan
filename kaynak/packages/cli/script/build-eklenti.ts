#!/usr/bin/env bun
// VS Code eklentisi için sunucuyu tek JavaScript dosyasına derler. Yerel program (.exe, .dll, .node) içermez:
// arama ve terminal VS Code'un kendi bileşenlerini kullanır.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { build, mergeConfig } from "vite"
import { compiledModelsSnapshotModule, bundledModelsSnapshot } from "../../core/script/models-snapshot"
import { nodeTarget, photonWasmAsset } from "../src/node/target"
import { appArchiveAsset, mainConfig } from "../vite.node.config"
import { buildAppArchive } from "./app-assets"

const cli = path.resolve(import.meta.dirname, "..")
process.chdir(cli)
const out = path.resolve(process.argv[2] ?? "dist-node")
const version = process.env.OPENCODE_VERSION ?? "local"
const channel = process.env.OPENCODE_CHANNEL ?? "local"
await rm(out, { recursive: true, force: true })
const asset = async (name: string, body: Uint8Array) => {
  const file = path.join(out, "assets", name)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, body)
}
await asset(appArchiveAsset, await buildAppArchive(channel, version))
await asset(photonWasmAsset, await readFile(fileURLToPath(import.meta.resolve(photonWasmAsset))))
const base = mainConfig({
  version,
  channel,
  modelsSnapshot: compiledModelsSnapshotModule(await bundledModelsSnapshot()),
  assetHash: "eklenti",
  target: nodeTarget("win32", "x64"),
})
await build(mergeConfig(base, { logLevel: "warn", build: { target: "node22", outDir: out, minify: process.env.KURUM_OKUNUR !== "1" } }))
console.log("Hazır:", path.join(out, "opencode.mjs"))
process.exit(0)
