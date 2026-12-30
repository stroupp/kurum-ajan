export * as KurumPolicy from "./policy.js"

import { ToolFailure } from "@opencode/ai/effect"
import { define, type Context } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Audit } from "@opencode/util/kurum/audit"
import { Gizli } from "@opencode/util/kurum/gizli"
import { Memory } from "@opencode/util/kurum/memory"
import { GuardProxy } from "@opencode/util/kurum/proxy"
import { Settings } from "@opencode/util/kurum/settings"
import { Effect, Schema } from "effect"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { Location } from "../location.js"
import { Permission } from "../permission.js"
import { GitKomut } from "./git-komut.js"
import { JavaTool } from "./java-tool.js"
import { Kit } from "./kit.js"

/** Komut ağı kilidi, denetim kaydı, kullanıcı kancaları, gizli değerler ve kalıcı hafıza. */

const HOOK_TIMEOUT = 60_000

/** Kancayı çalıştırır; olay standart girdiden JSON olarak verilir. */
function runHook(command: string, cwd: string, event: unknown) {
  return new Promise<{ readonly code: number; readonly output: string }>((resolve) => {
    const child =
      process.platform === "win32"
        ? spawn("cmd.exe", ["/d", "/s", "/c", `"${command}"`], { cwd, windowsHide: true, windowsVerbatimArguments: true })
        : spawn("/bin/sh", ["-c", command], { cwd })
    let output = ""
    const add = (chunk: Buffer) => (output = (output + chunk.toString("utf8")).slice(-8000))
    child.stdout.on("data", add)
    child.stderr.on("data", add)
    const timer = setTimeout(() => {
      child.kill()
      resolve({ code: -1, output: `Kanca ${HOOK_TIMEOUT / 1000} saniyede bitmedi: ${command}` })
    }, HOOK_TIMEOUT)
    child.once("error", (error) => (clearTimeout(timer), resolve({ code: -1, output: error.message })))
    child.once("close", (code) => (clearTimeout(timer), resolve({ code: code ?? -1, output: output.trim() })))
    child.stdin.on("error", () => {})
    child.stdin.end(JSON.stringify(event))
  })
}

const matches = (hook: Settings.Hook, tool: string) => !hook.arac || hook.arac.split(/[|,\s]+/).includes(tool)

/** Yer tutucunun yalnızca metin olarak geçtiği, hiçbir yere değer göndermeyen araçlar. */
const TEXT_TOOLS = new Set(["read", "grep", "glob", "todowrite", "question", "remember", "subagent", "skill", "java", "gorsel_incele"])

/** Ajanın düzenlemesindeki yer tutucuları gerçek değere çevirir; başka bir yerde kullanılmalarını durdurur. */
function restoreSecrets(tool: string, input: unknown, directory: string): ReturnType<typeof Gizli.geri> {
  if (TEXT_TOOLS.has(tool) || !Gizli.iceriyor(input)) return { input }
  if (tool !== "edit" && tool !== "write")
    return { error: "GIZLI_… placeholders stand for hidden secrets and only work in the edit and write tools. Do not send them to commands or other systems; use a configuration key or an environment variable, or ask the user to run this step." }
  const { path: named, filePath } = input as { path?: unknown; filePath?: unknown }
  const file = named ?? filePath
  let current: string | undefined
  try {
    if (typeof file === "string") current = fs.readFileSync(path.resolve(directory, file), "utf8")
  } catch {
    // Dosya henüz yok: gizli değer yeni bir dosyaya yazılamaz.
  }
  return Gizli.geri(input, current)
}

export const Plugin = define({
  id: "kurum.policy",
  effect: Effect.fn("KurumPolicy.Plugin")(function* (ctx) {
    const location = yield* Location.Service
    const started = new Map<string, number>()

    yield* ctx.shell.hook("create.before", (event) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => GitKomut.ortam(event.env, event.cwd))
        if (!Settings.get().komutAgi) return
        const url = `http://127.0.0.1:${yield* Effect.promise(() => GuardProxy.port())}`
        // Vekil ayarına uyan araçlar (curl, git, npm, pip, dotnet) yalnızca iç ağa çıkabilir.
        for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) event.env[key] = url
        event.env.NO_PROXY = event.env.no_proxy = "localhost,127.0.0.1,::1"
        // Araçların kendi kullanım bildirimleri.
        Object.assign(event.env, { DO_NOT_TRACK: "1", DOTNET_CLI_TELEMETRY_OPTOUT: "1", NEXT_TELEMETRY_DISABLED: "1", NPM_CONFIG_UPDATE_NOTIFIER: "false" })
      }),
    )

    yield* ctx.tool.hook("execute.before", (event) =>
      Effect.gen(function* () {
        started.set(event.id, Date.now())
        Audit.write("arac", {
          durum: "basladi", arac: event.tool, oturum: event.sessionID, ajan: event.agent, klasor: location.directory, girdi: Audit.summarize(event.input),
        })
        for (const hook of Settings.get().kancalar.aracOncesi) {
          if (!matches(hook, event.tool)) continue
          const result = yield* Effect.promise(() =>
            runHook(hook.komut, location.directory, { olay: "aracOncesi", arac: event.tool, oturum: event.sessionID, girdi: event.input }),
          )
          if (result.code === 0) continue
          Audit.write("kanca", { arac: event.tool, komut: hook.komut, sonuc: "engelledi" })
          return yield* Effect.fail(new ToolFailure({ message: `Kurum kancası bu işlemi durdurdu: ${result.output || `çıkış kodu ${result.code}`}` }))
        }
        const refused = event.agent === "test-otomasyonu" ? Kit.yasakKod(event.tool, event.input) : undefined
        if (refused) return yield* Effect.fail(new ToolFailure({ message: refused }))
        // Denetim kaydı ve kancalar yer tutucuyu görür; gerçek değer yalnızca aracın kendisine gider.
        const restored = restoreSecrets(event.tool, event.input, location.directory)
        if ("error" in restored) return yield* Effect.fail(new ToolFailure({ message: restored.error }))
        event.input = restored.input
      }),
    )

    yield* ctx.tool.hook("execute.after", (event) =>
      Effect.gen(function* () {
        const begin = started.get(event.id)
        started.delete(event.id)
        Audit.write("arac", {
          durum: event.status === "completed" ? "bitti" : "hata",
          arac: event.tool,
          oturum: event.sessionID,
          ...(begin ? { sureMs: Date.now() - begin } : {}),
          ...(event.status === "error" ? { hata: Audit.mask(event.error.message).slice(0, 400) } : {}),
        })
        if (event.status === "completed" && event.tool === "patch") {
          const files = (event.result.metadata as { files?: readonly { file?: unknown }[] } | undefined)?.files ?? []
          Kit.yazma.bildir(event.sessionID, files.flatMap((item) => (typeof item.file === "string" ? [path.resolve(location.directory, item.file)] : [])))
        }
        const input = event.input as { path?: unknown; filePath?: unknown } | undefined
        const edited = event.tool === "edit" || event.tool === "write" ? (input?.path ?? input?.filePath) : undefined
        if (event.status === "completed" && typeof edited === "string") {
          Kit.yazma.bildir(event.sessionID, [path.resolve(location.directory, edited)])
          const note = yield* Effect.promise(() => JavaTool.afterEdit(location.directory, edited).catch(() => undefined))
          if (note && event.result.content !== undefined) {
            const content = event.result.content
            const list = typeof content === "string" ? [{ type: "text" as const, text: content }] : [...content!]
            event.result = { ...event.result, content: [...list, { type: "text" as const, text: note }] }
          }
        }
        for (const hook of Settings.get().kancalar.aracSonrasi)
          if (matches(hook, event.tool))
            yield* Effect.promise(() =>
              runHook(hook.komut, location.directory, { olay: "aracSonrasi", arac: event.tool, oturum: event.sessionID, durum: event.status, girdi: event.input }),
            )
      }),
    )

    // Sohbet, özet, başlık ve hedef denetimi: LLM'e giden her istekte parolalar gizlenir.
    const hideSecrets = (event: Pick<SessionHooks["context"], "messages">) =>
      Effect.sync(() => {
        if (Settings.get().gizle) event.messages = Gizli.mesajlar(event.messages)
      })
    for (const name of ["context", "compaction", "generate", "title"] as const) yield* ctx.session.hook(name, hideSecrets)

    yield* ctx.session.hook("context", (event) =>
      Effect.sync(() => {
        if (!Settings.get().hafiza) return
        const text = Memory.prompt(location.directory)
        if (text) event.system.push({ type: "text", text })
      }),
    )
  }),
})

const RememberInput = Schema.Struct({
  note: Schema.String.annotate({ description: "One short, self-contained sentence" }),
  scope: Schema.Literals(["project", "general"]).annotate({ description: "project: only this project. general: the user's preferences everywhere." }),
})

export const RememberPlugin = {
  id: "kurum.tool.remember",
  effect: Effect.fn("KurumRemember.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service
    const location = yield* Location.Service
    yield* ctx.tool
      .transform((editor) => {
        if (!Settings.get().hafiza) return
        editor.add({
          name: "remember",
          options: { codemode: false },
          description:
            "Saves one note for future conversations. Use it when the user corrects you, states a lasting preference, or when you learn a non-obvious project fact such as the exact test command. Do not save what the code or AGENTS.md already says, temporary task details, customer data, passwords or keys.",
          input: RememberInput,
          execute: (input: typeof RememberInput.Type, context) =>
            Effect.gen(function* () {
              const note = input.note.replace(/\s+/g, " ").trim().slice(0, 500)
              if (!note) return yield* Effect.fail(new ToolFailure({ message: "Not boş olamaz" }))
              if (Audit.mask(note) !== note)
                return yield* Effect.fail(new ToolFailure({ message: "Not bir parola veya anahtar içeriyor gibi görünüyor; kaydedilmedi." }))
              yield* permission.assert({ action: "remember", resources: [input.scope], save: ["*"], metadata: { not: note }, ...Permission.invocation(context) })
              const added = yield* Effect.try({
                try: () => Memory.add(note, input.scope === "general" ? undefined : location.directory),
                catch: (error) => new ToolFailure({ message: `Not yazılamadı: ${error instanceof Error ? error.message : String(error)}` }),
              })
              return { content: added ? "Not kaydedildi." : "Bu not zaten kayıtlı." }
            }).pipe(
              Effect.mapError((error) =>
                error instanceof ToolFailure ? error : new ToolFailure({ message: error instanceof Error ? error.message : String(error) }),
              ),
            ),
        })
      })
      .pipe(Effect.orDie)
  }),
}
