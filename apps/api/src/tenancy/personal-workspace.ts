import {
  candidateProfile,
  db,
  member,
  organization,
  SINGLE_TENANT_ID,
} from "@et/db"

type Account = { id: string; name: string; email: string }

/** Unique and readable: the email handle, plus an id fragment to disambiguate. */
function workspaceSlug(account: Account) {
  const handle = (account.email.split("@")[0] ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  const suffix = account.id
    .replace(/[^a-z0-9]/gi, "")
    .slice(0, 8)
    .toLowerCase()
  return `${handle || "account"}-${suffix}`
}

/**
 * Single-tenant SQLite builds have no organization plugin, so every account
 * would resolve to the install's one workspace — and therefore to one shared
 * candidate profile. A workspace per account separates the data: the profile,
 * postings, reminders and notifications all carry organization_id.
 */
export async function createPersonalWorkspace(account: Account) {
  const existing = await db.query.member.findFirst({
    columns: { organizationId: true },
    where: (table, { eq }) => eq(table.userId, account.id),
  })
  if (existing) return existing.organizationId

  const organizationId = crypto.randomUUID()
  await db.transaction(async (tx) => {
    await tx.insert(organization).values({
      id: organizationId,
      name: account.name.trim() || account.email,
      slug: workspaceSlug(account),
    })
    await tx.insert(member).values({
      id: crypto.randomUUID(),
      organizationId,
      userId: account.id,
      role: "owner",
    })
    // A starter profile opens the scan with the default channels already in
    // place, so the app is usable before anyone fills the form. Its empty
    // lists keep the defaults the schema gives them; a user can remove a
    // channel and it stays removed.
    await tx.insert(candidateProfile).values({
      id: crypto.randomUUID(),
      organizationId,
      name: account.name.trim() || account.email,
      email: account.email,
    })
  })

  return organizationId
}

/**
 * Backfills workspaces for accounts created before this existed. The oldest
 * account keeps the install's single workspace, which holds the data created
 * on it so far. A role is deliberately not granted here: an account created
 * without one is waiting for an admin's approval, and a restart must not
 * approve it on the admin's behalf.
 */
export async function ensurePersonalWorkspaces() {
  const accounts = await db.query.user.findMany({
    columns: { id: true, name: true, email: true },
    orderBy: (table, { asc }) => [asc(table.createdAt), asc(table.id)],
  })

  for (const account of accounts.slice(1)) {
    await createPersonalWorkspace(account)
  }
}

/** The workspace an account works in; the oldest account keeps the original. */
export async function workspaceForUser(userId: string) {
  const membership = await db.query.member.findFirst({
    columns: { organizationId: true },
    where: (table, { eq }) => eq(table.userId, userId),
  })
  return membership?.organizationId ?? SINGLE_TENANT_ID
}
