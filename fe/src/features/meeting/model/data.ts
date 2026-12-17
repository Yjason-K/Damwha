import { LENS_META } from "@/features/lens/model/meta";
import type { LensKind } from "./types";

/** 렌즈 라벨·아이콘은 `@/features/lens/model/meta`의 `LENS_META` 하나다. 여기 `LENS_KINDS`는 쓰는 곳이 없다(이슈 240). */

export const LENS_KINDS = Object.keys(LENS_META) as LensKind[];
