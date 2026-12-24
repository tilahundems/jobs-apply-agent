import { SendIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export const BRAND_NAME = "JobPilot"

export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "grid aspect-square shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground",
        className
      )}
    >
      <SendIcon className="size-[58%]" strokeWidth={2.25} aria-hidden />
    </span>
  )
}

export function BrandLogo({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <BrandMark className="size-8" />
      <span className="text-lg font-semibold tracking-tight">{BRAND_NAME}</span>
    </span>
  )
}
