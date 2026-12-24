import { drizzleAdapter } from "@better-auth/drizzle-adapter"
import {
  account,
  db,
  invitation,
  member,
  organization,
  session,
  user,
  verification,
} from "@et/db"
import { APIError, betterAuth } from "better-auth"
import { bearer, organization as organizationPlugin } from "better-auth/plugins"

import { grantFirstUserAdmin } from "./authz/permissions.js"
import { env } from "./env.js"
import { createPersonalWorkspace } from "./tenancy/personal-workspace.js"

export const auth = betterAuth({
  secret: env.BETTER_AUTH_SECRET,
  baseURL: env.BETTER_AUTH_URL,
  basePath: "/api/v1/auth",
  // The mini app loads the same web build from another origin.
  trustedOrigins: [env.WEB_ORIGIN, env.TELEGRAM_WEBAPP_URL].filter(
    (origin) => origin.length > 0
  ),
  rateLimit: { enabled: true },
  database: drizzleAdapter(db, {
    provider: "sqlite",
    schema: {
      user,
      session,
      account,
      verification,
      organization,
      member,
      invitation,
    },
  }),
  emailAndPassword: {
    enabled: true,
  },
  databaseHooks: {
    user: {
      create: {
        after: async (created) => {
          // The first account owns the install; see grantFirstUserAdmin. Every
          // later account gets its own workspace, so two signups never share
          // one candidate profile.
          const [owner] = await db
            .select({ id: user.id })
            .from(user)
            .orderBy(user.createdAt, user.id)
            .limit(1)

          if (owner?.id === created.id) {
            await grantFirstUserAdmin(created.id)
            return
          }

          // The workspace is created here, the role is not: a new account
          // waits on "Access pending" until an admin approves it from
          // Settings → Users. Roles are otherwise granted only from there.
          await createPersonalWorkspace(created)
        },
      },
    },
  },
  plugins: [
    bearer(),
    ...(env.MULTI_TENANCY
      ? [
          organizationPlugin({
            disableOrganizationDeletion: true,
            organizationHooks: {
              beforeUpdateMemberRole: async () => {
                throw new APIError("FORBIDDEN", {
                  message:
                    "Change member roles through the workspace Users page.",
                })
              },
            },
          }),
        ]
      : []),
  ],
})
