import type { IconName } from "@/features/meeting/ui/icons";
import type { LensKind } from "./types";

export const LENS_META: Record<LensKind, { label: string; icon: IconName }> = {
  action: { label: "할 일", icon: "listChecks" },
  decision: { label: "결정", icon: "scale" },
  promise: { label: "약속", icon: "handshake" },
};

export const LENS_KINDS = Object.keys(LENS_META) as LensKind[];
