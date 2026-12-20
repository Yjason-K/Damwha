/** 화자 레인 격자의 열 — 이름 · 레인 · (길이). 레인과 그 위 오버레이가 같은 열을 써야 맞는다. */
export function speakerGridCols(
  labelWidth: number,
  hasDuration: boolean,
): string {
  return hasDuration ? `${labelWidth}px 1fr 44px` : `${labelWidth}px 1fr`;
}

/** 레인과 오버레이 격자의 열 간격. */
export const SPEAKER_GRID_GAP = "gap-3";
