import "reflect-metadata"

import { NestFactory } from "@nestjs/core"
import type { NestExpressApplication } from "@nestjs/platform-express"
import { Logger } from "nestjs-pino"
import { AppModule } from "./app.module.js"
import { env } from "./env.js"
import { configureApp } from "./http/configure-app.js"
import { serveWebApp } from "./http/serve-web.js"

const app = await NestFactory.create<NestExpressApplication>(AppModule, {
  bodyParser: false,
  bufferLogs: true,
})
app.useLogger(app.get(Logger))
configureApp(app)
// One process serves the API and the built web app (a container deployment);
// without a build this is a no-op and only the API runs.
const servingWeb = serveWebApp(app)
app.enableShutdownHooks()

await app.listen(env.PORT)
app
  .get(Logger)
  .log(
    `API listening on http://localhost:${env.PORT}${servingWeb ? " (also serving the web app)" : ""}`
  )
