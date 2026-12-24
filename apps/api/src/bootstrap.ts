import { closeDb, db, user } from "@et/db"

import {
  grantFirstUserAdmin,
  seedRolesAndPermissions,
} from "./authz/permissions.js"
import { ensurePersonalWorkspaces } from "./tenancy/personal-workspace.js"

/**
 * A migrated database has no role definitions, and roles can only be handed out
 * by an administrator. Every start recreates the definitions, and an install
 * whose accounts were created before the signup hook existed gets its oldest
 * account promoted, so nobody is left on "Access pending". Once anyone holds a
 * role this changes nothing.
 */
try {
  await seedRolesAndPermissions()

  const [first] = await db
    .select({ id: user.id, email: user.email })
    .from(user)
    .orderBy(user.createdAt)
    .limit(1)

  if (first) {
    await grantFirstUserAdmin(first.id)
  }

  // Accounts created before per-account workspaces existed still resolve to
  // the install's shared workspace, where they would share one profile.
  await ensurePersonalWorkspaces()
} finally {
  await closeDb()
}
