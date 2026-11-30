/**
 * One command for the Telegram mini app: build the web app, serve it, open a
 * tunnel, then start the API with the address the tunnel got.
 *
 * The API is last because it reads TELEGRAM_WEBAPP_URL once at boot, for the
 * origins it trusts and for the menu button it publishes itself; started
 * earlier it keeps the previous address and sign-in inside Telegram fails.
 *
 * Usage: pnpm mini        (Ctrl-C stops the preview, the tunnel and the API)
 */
import { spawn, spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { connect } from "node:net"
import { resolve } from "node:path"

const root = resolve(import.meta.dirname, "..")
const envPath = resolve(root, ".env")
const webPort = "3001"

process.loadEnvFile(envPath)
const apiPort = process.env.PORT ?? "4000"
const windows = process.platform === "win32"

// pnpm's JS entry, so no shell is involved and paths with spaces survive. The
// shim may point at pnpm.exe instead, which node cannot load, so only a script
// is used; otherwise the .cmd shim runs and needs a shell.
const pnpmEntry =
  process.env.npm_execpath && /\.[cm]?js$/.test(process.env.npm_execpath)
    ? [process.execPath, process.env.npm_execpath]
    : null
const pnpm = pnpmEntry ?? ["pnpm"]
const pnpmShell = !pnpmEntry && windows

const children = []
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/** A server may bind one address family only, so both are tried. */
const connectOnce = (port, host) =>
  new Promise((done) => {
    const socket = connect({ port: Number(port), host })
    socket.once("connect", () => {
      socket.destroy()
      done(true)
    })
    socket.once("error", () => {
      socket.destroy()
      done(false)
    })
  })

const isUp = async (port) =>
  (await connectOnce(port, "127.0.0.1")) || (await connectOnce(port, "::1"))

const urlInEnv = () => {
  const match = readFileSync(envPath, "utf8").match(
    /^TELEGRAM_WEBAPP_URL=(.*)$/m
  )
  return match?.[1]?.trim() || null
}

const answers = async (url) => {
  const response = await fetch(url).catch(() => null)
  const type = response?.headers.get("content-type") ?? ""
  return Boolean(response?.ok) && type.includes("text/html")
}

const start = (command, args, useShell = false) => {
  const child = spawn(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: useShell,
  })
  children.push(child)
  return child
}

const pnpmRun = (args) => start(pnpm[0], [...pnpm.slice(1), ...args], pnpmShell)

const stop = (child) => {
  if (!child.pid || child.exitCode !== null) return
  if (windows)
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    })
  else child.kill("SIGTERM")
}

let stopping = false
const shutdown = (code = 0) => {
  if (stopping) return
  stopping = true
  for (const child of children) stop(child)
  process.exit(code)
}
process.on("SIGINT", () => shutdown(0))
process.on("SIGTERM", () => shutdown(0))

/**
 * A leftover API would answer every call with the previous address, so it is
 * stopped before anything starts. A watcher restarts the process it lost, so
 * the port is only trusted once it stays closed.
 */
const listenerPid = () => {
  if (!windows) return undefined
  const netstat = spawnSync("netstat", ["-ano"], { encoding: "utf8" })
  const line = netstat.stdout
    ?.split(/\r?\n/)
    .find((row) => row.includes(`:${apiPort} `) && row.includes("LISTENING"))
  return line?.trim().split(/\s+/).at(-1)
}

const freeApiPort = async () => {
  // A watcher restarts the child it lost, so a process that reappears on the
  // port is stopped again before the port is trusted.
  for (let round = 0; round < 4; round++) {
    const pid = listenerPid()
    if (!pid) {
      await sleep(800)
      if (!(await isUp(apiPort))) return true
      continue
    }
    console.log(
      `Stopping the process on ${apiPort}: an API started earlier would keep the old address.`
    )
    if (windows) spawnSync("taskkill", ["/PID", pid, "/F"], { stdio: "ignore" })
    await sleep(1_000)
  }
  return !(await isUp(apiPort))
}

if (!(await freeApiPort())) {
  console.error(
    `Something keeps listening on ${apiPort}. Stop the terminal running pnpm dev:api, then run pnpm mini again.`
  )
  process.exit(1)
}

console.log("Building the web app…")
const build = spawnSync(
  pnpm[0],
  [...pnpm.slice(1), "--filter", "@et/web", "build"],
  { cwd: root, stdio: "inherit", shell: pnpmShell }
)
if (build.status !== 0) {
  console.error("The web build failed, so nothing was started.")
  process.exit(1)
}

if (await isUp(webPort)) {
  console.log(`Reusing the preview already serving on ${webPort}.`)
} else {
  console.log(`\nServing the built app on ${webPort}…`)
  const preview = pnpmRun([
    "--filter",
    "@et/web",
    "preview",
    "--port",
    webPort,
    "--strictPort",
  ])
  preview.on("exit", (code) => {
    console.error(`\nThe preview stopped (${code}).`)
    shutdown(code ?? 1)
  })
  for (let attempt = 0; attempt < 40; attempt++) {
    if (await answers(`http://localhost:${webPort}`)) break
    await sleep(500)
  }
  if (!(await answers(`http://localhost:${webPort}`))) {
    console.error(`The preview never answered on ${webPort}.`)
    shutdown(1)
  }
}

const previous = urlInEnv()
let url = null
let tunnel = null

/**
 * Quick tunnels sometimes refuse to start — Cloudflare rate-limits them per
 * address, and a leftover cloudflared holds the metrics port — so a dead
 * attempt is retried instead of ending the whole run.
 */
for (let attempt = 1; attempt <= 3 && !url; attempt++) {
  if (attempt > 1) {
    console.log(`\nThe tunnel did not stay up; trying again (${attempt} of 3)…`)
    await sleep(3_000)
  } else {
    console.log("\nOpening the tunnel…")
  }
  if (windows)
    spawnSync("taskkill", ["/IM", "cloudflared.exe", "/F"], { stdio: "ignore" })
  const child = start(process.execPath, ["scripts/mini-app.mjs", webPort])
  tunnel = child
  for (let tick = 0; tick < 90 && !url; tick++) {
    const current = urlInEnv()
    if (current && current !== previous && (await answers(current))) {
      url = current
      break
    }
    if (child.exitCode !== null) break
    await sleep(1_000)
  }
  if (!url) stop(child)
}

if (!url) {
  console.error(
    "The tunnel never published a working address. Check the internet connection, then run pnpm mini again."
  )
  shutdown(1)
}

tunnel.on("exit", (code) => {
  console.error(
    `\nThe tunnel stopped (${code}); that address is no longer live.`
  )
  shutdown(code ?? 1)
})

console.log(
  `\nReady: ${url}\nStarting the API, which now trusts that address…\n`
)
const api = pnpmRun(["dev:api"])
api.on("exit", (code) => {
  console.error(`\nThe API stopped (${code}).`)
  shutdown(code ?? 1)
})
