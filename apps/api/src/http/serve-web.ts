import { existsSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { NestExpressApplication } from "@nestjs/platform-express"
import type {
  Request as ExpressRequest,
  Response as ExpressResponse,
  NextFunction,
} from "express"

/** `apps/web/dist`, resolved the same way from `src` and from the built `dist`. */
const webDist = fileURLToPath(
  new URL("../../../../apps/web/dist/", import.meta.url)
)

/** Paths that belong to the API, so the single-page fallback must not answer them. */
const RESERVED = new Set(["api", "health", "metrics"])

/**
 * Serves the built web app from the API process, so one container, port and
 * origin run the whole product. CORS, the session cookie and the Telegram mini
 * app all assume a single origin, so this is also the simplest way to deploy.
 *
 * Does nothing when there is no build (`apps/web/dist` missing), which keeps
 * API-only development and the API test suite unchanged.
 */
export function serveWebApp(app: NestExpressApplication) {
  const indexFile = join(webDist, "index.html")
  if (!existsSync(indexFile)) return false

  // Vite fingerprints everything under assets/, so those can be cached for
  // good. index.html is the deploy pointer and must never be.
  app.useStaticAssets(webDist, {
    index: false,
    maxAge: "1y",
    immutable: true,
    setHeaders: (response, path) => {
      if (path.endsWith(".html")) {
        response.setHeader("Cache-Control", "no-cache")
      }
    },
  })

  // Client-side routes (/jobs, /profile, ...) are not files. Anything that is
  // not an API path or a real file gets the app shell and the router takes over.
  app.use(
    (
      request: ExpressRequest,
      response: ExpressResponse,
      next: NextFunction
    ) => {
      if (request.method !== "GET" && request.method !== "HEAD") return next()

      const path = request.path
      const segment = path.split("/")[1] ?? ""
      if (RESERVED.has(segment)) return next()
      if (/\.[a-z0-9]+$/i.test(path)) return next()

      response.setHeader("Cache-Control", "no-cache")
      response.sendFile(indexFile)
    }
  )

  return true
}
