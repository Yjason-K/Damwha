import { LENS_META } from "@/features/lens/model/meta";
import type { LensKind } from "./types";

/**
 * 렌즈 라벨·아이콘은 `@/features/lens/model/meta`의 `LENS_META` 하나다. 여기 `LENS_KINDS`는
 * 쓰는 곳이 없다(이슈 240). 아직 이 모듈을 경유해 쓰는 `SpeakerLane`만 re-export로 남긴다.
 */

export type { SpeakerLane } from "./types";

export const LENS_KINDS = Object.keys(LENS_META) as LensKind[];
