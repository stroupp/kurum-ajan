export * as JavaTool from "./java-tool.js"

import { ToolFailure } from "@opencode/ai/effect"
import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Location } from "../location.js"
import { Permission } from "../permission.js"
import { Java } from "./java.js"

export const name = "java_code"

const description = `Semantic Java code intelligence from the real compiler. More reliable than grep for Java:
- problems {path} : compile errors and warnings of one file as it is on disk
- symbols {symbol} : find classes, interfaces and enums by name across the project and its libraries
- definition {path, line, symbol} : where the symbol used on that line is declared
- references {path, line, symbol} : every use of the symbol, for example before changing a method signature
- reload : re-read pom.xml or build.gradle after changing dependencies
After you edit a .java file its compile errors are already added to the edit result; you don't need to call problems again.`

export const Input = Schema.Struct({
  action: Schema.Literals(["problems", "symbols", "definition", "references", "reload"]).annotate({ description: "What to do" }),
  path: Schema.optionalKey(Schema.String).annotate({ description: "Java file, relative to the project" }),
  line: Schema.optionalKey(Schema.Number).annotate({ description: "1-based line number where the symbol appears" }),
  symbol: Schema.optionalKey(Schema.String).annotate({ description: "Name of the class, method, field or variable" }),
})
type Input = typeof Input.Type

/** Sunucu hazır olana kadar bekler; büyük projede ilk yükleme dakikalar sürebilir. */
export async function ready(server: Java.Instance, limit = 180_000) {
  await server.start()
  const deadline = Date.now() + limit
  while (server.phase === "yukleniyor" || server.phase === "basliyor") {
    if (Date.now() > deadline) throw new Error("Java projesi hâlâ yükleniyor. Şimdilik grep kullan, birazdan yeniden dene.")
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  if (server.phase !== "hazir") throw new Error(server.message || "Java sunucusu çalışmıyor")
}

export const format = (problems: readonly Java.Problem[]) => problems.map((item) => `${item.severity} line ${item.line}:${item.column} ${item.message}`).join("\n")

async function run(input: Input, root: string) {
  const server = Java.get(root)
  await ready(server)
  const warning = server.importProblem()
  const note = warning ? `\n\nNote: the project is only partly loaded (${warning}). Errors about missing classes may be false; run the Maven build once, then use reload.` : ""
  const file = () => {
    if (!input.path) throw new Error(`${input.action} için path gerekli`)
    const target = path.resolve(server.root, input.path)
    if (path.relative(server.root, target).startsWith("..") || path.isAbsolute(path.relative(server.root, target))) throw new Error("Dosya proje klasörünün dışında")
    if (!fs.existsSync(target)) throw new Error(`Dosya yok: ${input.path}`)
    return target
  }
  const place = (uri: string, line: number) => {
    if (!uri.startsWith("file:")) return `${decodeURIComponent(uri.split("?")[0]!.replace(/^jdt:\/\/contents\//, ""))} (library)`
    const target = fileURLToPath(uri)
    const text = fs.existsSync(target) ? (fs.readFileSync(target, "utf8").split(/\r?\n/)[line] ?? "").trim().slice(0, 200) : ""
    return `${path.relative(server.root, target).replace(/\\/g, "/")}:${line + 1}: ${text}`
  }
  switch (input.action) {
    case "problems": {
      const list = (await server.check(file())) ?? []
      return (list.length ? format(list) : "No problems.") + note
    }
    case "symbols": {
      if (!input.symbol) throw new Error("symbols için symbol gerekli")
      const list = ((await server.request("workspace/symbol", { query: input.symbol })) ?? []) as any[]
      return list.slice(0, 40).map((item) => `${item.name}${item.containerName ? ` (${item.containerName})` : ""} — ${place(item.location.uri, item.location.range?.start.line ?? 0)}`).join("\n") || `No type named "${input.symbol}".`
    }
    case "definition":
    case "references": {
      const target = file()
      if (!input.line || !input.symbol) throw new Error(`${input.action} için line ve symbol gerekli`)
      const text = fs.readFileSync(target, "utf8")
      const character = (text.split(/\r?\n/)[input.line - 1] ?? "").search(new RegExp(`(?<![\\w$])${input.symbol.replace(/[$^*+?.()|[\]{}\\]/g, "\\$&")}(?![\\w$])`))
      if (character < 0) throw new Error(`"${input.symbol}" ${input.path} dosyasının ${input.line}. satırında yok. Satırı read ile doğrula.`)
      const uri = Java.toUri(target)
      const open = server.isOpen(uri)
      if (!open) server.sync(uri, text)
      try {
        const result = await server.request(`textDocument/${input.action}`, {
          textDocument: { uri }, position: { line: input.line - 1, character }, ...(input.action === "references" ? { context: { includeDeclaration: false } } : {}),
        }, 60_000)
        const list = ([] as any[]).concat(result ?? [])
        const shown = list.slice(0, 200).map((item) => place(item.uri, item.range.start.line))
        return (shown.length ? `${list.length} result(s)\n${shown.join("\n")}` : "Nothing found.") + note
      } finally {
        if (!open) server.close(uri)
      }
    }
    case "reload":
      server.reload()
      return "Reload started. It can take a while; call problems afterwards."
  }
}

export const Plugin = {
  id: "kurum.tool.java",
  effect: Effect.fn("KurumJavaTool.Plugin")(function* (ctx: Context) {
    const permission = yield* Permission.Service
    const location = yield* Location.Service
    yield* ctx.tool
      .transform((editor) => {
        if (!Java.enabled() || !Java.isJavaProject(location.directory)) return
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          execute: (input: Input, context) =>
            Effect.gen(function* () {
              // Yalnızca okur; dosya için ajanın okuma kuralları geçerlidir.
              if (input.path) yield* permission.assert({ action: "read", resources: [input.path.replace(/\\/g, "/")], save: ["*"], ...Permission.invocation(context) })
              return { content: yield* Effect.tryPromise({ try: () => run(input, location.directory), catch: (error) => error }) }
            }).pipe(
              Effect.mapError((error) => (error instanceof ToolFailure ? error : new ToolFailure({ message: error instanceof Error ? error.message : String(error) }))),
            ),
        })
      })
      .pipe(Effect.orDie)
  }),
}

/** Ajanın yazdığı Java dosyasının derleme hataları; sonuca eklenir ki hatayı test çalıştırmadan görsün. */
export async function afterEdit(root: string, relative: string): Promise<string | undefined> {
  if (!Java.enabled() || !Java.isJavaProject(root) || !/\.java$/i.test(relative)) return
  const server = Java.get(root)
  if (server.phase === "kapali") {
    // İlk düzenlemede arka planda açılır; sonraki düzenlemeler denetlenmiş olur.
    void server.start().catch(() => {})
    return
  }
  if (server.phase !== "hazir") return
  const file = path.resolve(root, relative)
  if (!fs.existsSync(file)) return
  const errors = ((await server.check(file)) ?? []).filter((item) => item.severity === "error")
  if (errors.length === 0) return "Java compiler: no errors in this file."
  // Proje eksik yüklendiyse "sınıf bulunamadı" hataları yanıltır; ajan olmayan hatayı düzeltmeye kalkmasın.
  if (server.importProblem()) return
  return `Java compiler errors in this file after your change:\n${format(errors.slice(0, 20))}${errors.length > 20 ? `\n… ${errors.length - 20} more` : ""}`
}
