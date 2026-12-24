/**
 * Gives every profile an empty channel list the starter channels.
 *
 * Profiles created by an older build got `channels: []`, so their scans read
 * nothing. This fills only the empty lists once; a list a user edits is never
 * touched, so removing a channel still sticks.
 *
 *   node --env-file=.env scripts/backfill-default-channels.mjs
 */
const url = process.env.TURSO_DATABASE_URL.replace("libsql://", "https://")
const token = process.env.TURSO_AUTH_TOKEN

/** Mirrors DEFAULT_TELEGRAM_CHANNELS in libs/db/src/schemas/agent-schema.ts. */
const DEFAULT_CHANNELS = [
  "https://t.me/josad_software",
  "https://t.me/shegerjobs",
  "https://t.me/ethio_tech_jobs",
]

const run = async (sql, args = []) => {
  const res = await fetch(`${url}/v2/pipeline`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      requests: [
        { type: "execute", stmt: { sql, args: args.map(toValue) } },
        { type: "close" },
      ],
    }),
  })
  const json = await res.json()
  const first = json.results?.[0]
  if (first?.type === "error") throw new Error(first.error.message)
  const cols = first.response.result.cols.map((column) => column.name)
  return first.response.result.rows.map((row) =>
    Object.fromEntries(
      row.map((value, index) => [cols[index], value.value ?? value.type])
    )
  )
}

const toValue = (value) => {
  if (typeof value === "number")
    return { type: "integer", value: String(value) }
  return { type: "text", value: String(value) }
}

const rows = await run(
  "select id, organization_id, email, sources from candidate_profile"
)

let updated = 0
for (const row of rows) {
  const sources = JSON.parse(row.sources)
  const channels = Array.isArray(sources.channels) ? sources.channels : []
  if (channels.length > 0) {
    console.log(`kept ${row.email}: ${channels.length} channel(s)`)
    continue
  }
  await run(
    "update candidate_profile set sources = ?, updated_at = ? where id = ?",
    [
      JSON.stringify({ ...sources, channels: DEFAULT_CHANNELS }),
      Math.floor(Date.now() / 1000),
      row.id,
    ]
  )
  updated += 1
  console.log(`filled ${row.email}: ${DEFAULT_CHANNELS.length} channel(s)`)
}

console.log(`\n${updated} profile(s) got the starter channels.`)
