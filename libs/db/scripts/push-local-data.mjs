/**
 * Copies the agent's own records from the local SQLite file into a hosted
 * libSQL (Turso) database, so a deployment that has no disk keeps showing the
 * profile, channels and scanned postings built up in `pnpm dev`.
 *
 *     TURSO_DATABASE_URL=libsql://... TURSO_AUTH_TOKEN=... \
 *       node libs/db/scripts/push-local-data.mjs
 *
 * Only the agent tables are copied. Users, sessions and role links are left
 * alone: those belong to whoever signed up on the deployment. The tables
 * below are replaced on the target, because their ids are referenced by each
 * other (deadline_reminder.job_post_id) and a merge would duplicate rows.
 */
import { existsSync } from "node:fs"
import { resolve } from "node:path"
import process from "node:process"
import { createClient } from "@libsql/client"

const TABLES = [
  "candidate_profile",
  "job_post",
  "deadline_reminder",
  "notification",
]
const BATCH = 100

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : process.argv[index + 1]
}

// The local file is the default source; a real .env only supplies credentials.
if (existsSync(".env")) process.loadEnvFile(".env")

const from = resolve(arg("from", "data/job-apply-agent.db"))
const url = process.env.TURSO_DATABASE_URL ?? ""
const token = process.env.TURSO_AUTH_TOKEN ?? ""

if (!existsSync(from)) {
  console.error(`No database at ${from}. Run the app or seed it first.`)
  process.exit(1)
}
if (url.length === 0) {
  console.error(
    "TURSO_DATABASE_URL is empty. Set it (and TURSO_AUTH_TOKEN) to the libsql:// URL of the hosted database."
  )
  process.exit(1)
}
if (!url.startsWith("libsql://") && !url.startsWith("https://")) {
  console.warn(`Warning: ${url} is not a libsql:// or https:// URL.`)
}

const local = createClient({ url: `file:${from}` })
const remote = createClient({
  url,
  authToken:
    url.startsWith("libsql") || url.startsWith("https://") ? token : undefined,
})

async function columnsOf(client, table) {
  const result = await client.execute(`PRAGMA table_info("${table}")`)
  return result.rows.map((row) => String(row.name))
}

async function tableExists(client, table) {
  const result = await client.execute({
    sql: "select name from sqlite_master where type = 'table' and name = ?",
    args: [table],
  })
  return result.rows.length > 0
}

const copied = []

for (const table of TABLES) {
  if (!(await tableExists(local, table))) {
    console.log(`skip ${table}: not in the local file`)
    continue
  }
  if (!(await tableExists(remote, table))) {
    console.error(
      `The target has no "${table}" table. Deploy (or migrate) it first so the schema exists.`
    )
    process.exit(1)
  }

  const rows = await local.execute(`SELECT * FROM "${table}"`)
  if (rows.rows.length === 0) {
    console.log(`skip ${table}: nothing local to send`)
    continue
  }

  const remoteColumns = await columnsOf(remote, table)
  const columns = (await columnsOf(local, table)).filter((column) =>
    remoteColumns.includes(column)
  )
  if (columns.length === 0) {
    console.error(`"${table}" has no columns in common with the target.`)
    process.exit(1)
  }

  const list = columns.map((column) => `"${column}"`).join(", ")
  const placeholders = columns.map(() => "?").join(", ")
  const sql = `INSERT INTO "${table}" (${list}) VALUES (${placeholders})`

  const statements = [
    { sql: `DELETE FROM "${table}"`, args: [] },
    ...rows.rows.map((row) => ({
      sql,
      args: columns.map((column) => row[column] ?? null),
    })),
  ]

  const transaction = await remote.transaction("write")
  try {
    for (let index = 0; index < statements.length; index += BATCH) {
      await transaction.batch(statements.slice(index, index + BATCH))
    }
    await transaction.commit()
  } catch (error) {
    await transaction.rollback().catch(() => undefined)
    throw error
  }

  copied.push(`${table}: ${rows.rows.length}`)
  console.log(`copied ${table}: ${rows.rows.length} row(s)`)
}

if (copied.length === 0) console.log("Nothing was copied.")
else console.log(`Done. ${copied.join(", ")}`)

await local.close()
await remote.close()
