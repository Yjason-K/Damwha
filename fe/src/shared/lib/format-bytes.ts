const UNITS = ["KB", "MB", "GB", "TB"];

/**
 * 사람이 읽는 크기. **1000 기준**이다 — Finder가 그렇게 보이고, worker `models/disk.py`의
 * `format_bytes`와 같아야 같은 디스크가 데스크톱 상태 창과 화면(모델 카드, 업로드 507 오류)에서
 * 같은 숫자로 보인다. 고른 파일 크기를 보이는 `new-meeting-dialog.tsx`의 `formatBytes`는 1024
 * 기준이라 이것과 다르다.
 */
export function formatBytes(n: number): string {
  if (n < 1000) return `${n} B`;
  let size = n;
  for (const unit of UNITS) {
    size /= 1000;
    if (size < 1000) return `${size.toFixed(1)} ${unit}`;
  }
  return `${size.toFixed(1)} TB`;
}
