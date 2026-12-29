export * as Kullanim from "./kullanim.js"

import { Effect } from "effect"
import { sql } from "drizzle-orm"
import { Database } from "../database/database.js"
import { SessionMessageTable, SessionPartTable, SessionTable } from "../session/sql.js"

/**
 * Kullanım özetinin veritabanından okunan bölümü. İş, kullanıcının sohbete yazdığı bir mesajdır; süresi, o mesajdan sonraki
 * adımların toplamıdır. Test otomasyonunun kendi sohbetleri ayrı sayılır.
 */

/** Onay beklerken geçen süre adımdan ayrılamaz; bekleyen adım toplamı şişirmesin diye sınırlanır. */
export const EN_UZUN_ADIM = 15 * 60_000

export interface Klasor {
  readonly klasor: string
  sohbet: number
  is: number
  /** Milisaniye. */
  sure: number
  dosya: number
}
export interface Ozet {
  readonly sohbet: number
  readonly is: number
  readonly sure: number
  readonly ortanca: number
  readonly gunler: { readonly gun: string; is: number; sure: number }[]
  readonly klasorler: Klasor[]
  readonly dosya: number
  readonly eklenen: number
  readonly silinen: number
}

const gun = (time: number) => {
  const date = new Date(time)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

export const oku = Effect.fn("Kullanim.oku")(function* (from: number, to: number) {
  const db = (yield* Database.Service).db
  // Alt ajanlar üst sohbetin adımı içinde çalışır; ayrıca sayılmaz.
  const range = sql`message.time_created >= ${from} AND message.time_created < ${to}
    AND session.parent_id IS NULL AND coalesce(session.agent, '') <> 'test-otomasyonu'
    AND (session.fork_session_id IS NULL OR message.time_created >= session.time_created)`
  const messages = yield* db
    .all<{ oturum: string; klasor: string; tur: "user" | "assistant"; basla: number; bitis: number | null }>(
      sql`
      SELECT message.session_id AS oturum, session.directory AS klasor, message.type AS tur, message.time_created AS basla,
        json_extract(message.data, '$.time.completed') AS bitis
      FROM ${SessionMessageTable} AS message
      JOIN ${SessionTable} AS session ON session.id = message.session_id
      WHERE message.type IN ('user', 'assistant') AND ${range}
      ORDER BY message.session_id, message.seq
    `,
    )
    .pipe(Effect.orDie)
  const files = yield* db
    .all<{ klasor: string; dosya: string; eklenen: number | null; silinen: number | null }>(
      sql`
      SELECT session.directory AS klasor, json_extract(file.value, '$.file') AS dosya,
        sum(json_extract(file.value, '$.additions')) AS eklenen, sum(json_extract(file.value, '$.deletions')) AS silinen
      FROM ${SessionPartTable} AS part
      JOIN ${SessionMessageTable} AS message ON message.id = part.message_id
      JOIN ${SessionTable} AS session ON session.id = message.session_id
      JOIN json_each(part.data, '$.state.metadata.files') AS file
      WHERE part.type = 'tool' AND json_extract(part.data, '$.name') IN ('edit', 'write', 'patch')
        AND json_extract(part.data, '$.state.status') = 'completed' AND ${range}
      GROUP BY 1, 2
    `,
    )
    .pipe(Effect.orDie)

  const folders = new Map<string, Klasor>()
  const folder = (klasor: string) => {
    const found = folders.get(klasor) ?? { klasor, sohbet: 0, is: 0, sure: 0, dosya: 0 }
    folders.set(klasor, found)
    return found
  }
  const days = new Map<string, Ozet["gunler"][number]>()
  const day = (time: number) => {
    const name = gun(time)
    const found = days.get(name) ?? { gun: name, is: 0, sure: 0 }
    days.set(name, found)
    return found
  }
  const tasks: number[] = []
  const sessions = new Set<string>()
  let current = ""
  for (const row of messages) {
    if (!sessions.has(row.oturum)) {
      sessions.add(row.oturum)
      folder(row.klasor).sohbet++
    }
    if (row.tur === "user") {
      current = row.oturum
      tasks.push(0)
      folder(row.klasor).is++
      day(row.basla).is++
      continue
    }
    if (row.bitis === null) continue
    const spent = Math.min(Math.max(0, row.bitis - row.basla), EN_UZUN_ADIM)
    // Dönemden önce verilmiş işin süren adımları toplam süreye girer, ortancaya girmez.
    if (current === row.oturum) tasks[tasks.length - 1]! += spent
    folder(row.klasor).sure += spent
    day(row.basla).sure += spent
  }
  for (const row of files) folder(row.klasor).dosya++
  const sorted = tasks.filter((item) => item > 0).sort((a, b) => a - b)
  return {
    sohbet: sessions.size,
    is: tasks.length,
    sure: [...folders.values()].reduce((sum, item) => sum + item.sure, 0),
    ortanca: sorted[Math.floor(sorted.length / 2)] ?? 0,
    gunler: [...days.values()].sort((a, b) => a.gun.localeCompare(b.gun)),
    klasorler: [...folders.values()].sort((a, b) => b.sure - a.sure || b.is - a.is),
    dosya: files.length,
    eklenen: files.reduce((sum, item) => sum + (item.eklenen ?? 0), 0),
    silinen: files.reduce((sum, item) => sum + (item.silinen ?? 0), 0),
  } satisfies Ozet
})
