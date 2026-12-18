import * as React from "react";

import { cn } from "@/shared/lib/utils";

export function CenterState({
  busy,
  className,
  children,
}: {
  busy?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role={busy ? "status" : undefined}
      aria-busy={busy || undefined}
      className={cn(
        "flex min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-[var(--surface-card)] px-8 text-center",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="size-6 shrink-0 animate-spin rounded-full border-2 border-[color:var(--accent-solid)] border-r-transparent"
    />
  );
}
