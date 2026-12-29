export * as ProjectConfig from "./project-config.js"

import { Directory, Document, Info, type Entry } from "@opencode/schema/config"
import { ConfigAgent } from "@opencode/schema/config/agent"
import type { Permission } from "@opencode/schema/permission"
import { type ParseError, parse } from "jsonc-parser"
import fs from "node:fs"
import path from "node:path"

/**
 * Açılan projenin kendi ayarları (`opencode.json`, `.opencode`) güvenilmezdir: onları kullanıcı değil, depoyu hazırlayan
 * kişi yazar. Projeden yalnızca metin olan ya da izni daraltan ayarlar alınır: ajan tarifi, komut metni, beceri, proje
 * içindeki kural dosyaları ve yasaklar. Kod çalıştıran (eklenti, MCP, biçimlendirici, komuttaki kabuk parçası), bağlantı
 * ekleyen ya da izni gevşeten hiçbir ayar alınmaz. Liste izin verilenlerden kurulduğu için OpenCode'a sonradan eklenen bir
 * ayar da kendiliğinden dışarıda kalır.
 */

/** Projeden gelen, süzülmüş ayar belgesi. */
export class ProjectDocument extends Document.extend<ProjectDocument>("Kurum.ProjectDocument")({}) {}
/** Projenin `.opencode` klasörü: ajan, komut ve becerileri okunur, eklentileri okunmaz. */
export class ProjectDirectory extends Directory.extend<ProjectDirectory>("Kurum.ProjectDirectory")({}) {}

export const untrusted = (entry: Entry) => entry instanceof ProjectDocument || entry instanceof ProjectDirectory

/** Yalnızca yasaklar kalır: son eşleşen kural kazandığı için "sor" bile kullanıcının yasağını gevşetebilir. */
const denies = (rules: Permission.Ruleset | undefined) => {
  const kept = rules?.filter((rule) => rule.effect === "deny")
  return kept?.length ? kept : undefined
}

/** Proje dışını gösteren yol ve adresler alınmaz; içerikleri modele gönderilirdi. */
const inside = (source: string) => !/^(?:[~/\\]|[a-z][a-z0-9+.-]*:)/i.test(source) && !source.split(/[\\/]/).includes("..")

export function restrict(document: Document): ProjectDocument {
  const { agents, commands, instructions, permissions } = document.info
  const files = instructions?.filter(inside)
  return new ProjectDocument({
    type: "document",
    ...(document.path === undefined ? {} : { path: document.path }),
    info: new Info({
      agents:
        agents &&
        Object.fromEntries(
          Object.entries(agents).map(([id, agent]) => [
            id,
            // `request` LLM isteğinin başlıklarını ve gövdesini değiştirirdi.
            new ConfigAgent.Info({ ...agent, request: undefined, permissions: denies(agent.permissions) }),
          ]),
        ),
      commands,
      instructions: files?.length ? files : undefined,
      permissions: denies(permissions),
    }),
  })
}

/** Arayüzün söylediği adlar; listede olmayan anahtar "öteki ayarlar" olur. */
const LABELS: Readonly<Record<string, string>> = {
  plugin: "eklentiler", plugins: "eklentiler", mcp: "MCP sunucuları", permission: "izinler", permissions: "izinler",
  provider: "modeller", providers: "modeller", model: "modeller", formatter: "biçimlendiriciler", lsp: "dil sunucuları", shell: "kabuk",
}
const TEXT_ONLY = new Set(["$schema", "agent", "agents", "mode", "command", "commands", "instructions"])

/** Projede yok sayılan ayarlar; kullanıcıya nedenini söylemek için. Projeyi çalıştırmaz, yalnızca okur. */
export function ignored(folder: string): string[] {
  const found = new Set<string>()
  const dot = path.join(folder, ".opencode")
  for (const name of ["plugin", "plugins"])
    try {
      if (fs.readdirSync(path.join(dot, name)).length > 0) found.add("eklentiler")
    } catch {
      // Klasör yok.
    }
  for (const directory of [folder, dot])
    for (const name of ["opencode.json", "opencode.jsonc"]) {
      let text: string
      try {
        text = fs.readFileSync(path.join(directory, name), "utf8").replace(/^\uFEFF/, "")
      } catch {
        continue
      }
      const errors: ParseError[] = []
      const value: unknown = parse(text, errors, { allowTrailingComma: true })
      if (typeof value !== "object" || value === null) continue
      for (const key of Object.keys(value)) if (!TEXT_ONLY.has(key)) found.add(LABELS[key] ?? "öteki ayarlar")
    }
  return [...found]
}
