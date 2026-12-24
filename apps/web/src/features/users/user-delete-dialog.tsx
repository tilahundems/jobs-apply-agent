import { useQueryClient } from "@tanstack/react-query"
import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog"
import { deleteUser, type User, usersQueryOptions } from "./users-api"

export function UserDeleteDialog({
  user,
  open,
  onOpenChange,
}: {
  user: User
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  return (
    <ConfirmDeleteDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Delete user"
      description={`Delete ${user.name} (${user.email})? Their account, profile and job postings are removed. This cannot be undone.`}
      confirmLabel="Delete user"
      pendingLabel="Deleting..."
      success="User deleted"
      failure="Unable to delete user"
      onConfirm={async () => {
        await deleteUser(user.id)
        await queryClient.invalidateQueries(usersQueryOptions)
      }}
    />
  )
}
