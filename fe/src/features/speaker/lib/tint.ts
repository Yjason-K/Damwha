const PALETTE_SIZE = 8;

const serialOf = (id: string) => Number(id.split("_")[1]);

/**
 * 화자 색 번호(1..8). 목록 순번이 아니라 id로 정한다 — 순번이면 화면마다 색이 다르고, 화자가
 * 늘 때마다 바뀌어 색을 보고 고른 사람이 엉뚱한 사람이 된다(이슈 291).
 */
export function speakerTint(id: string): number {
  return ((serialOf(id) - 1) % PALETTE_SIZE) + 1;
}

/**
 * 한 회의에 함께 나온 화자들의 색. 자기 색을 쓰되 겹치면 번호가 큰 화자가 빈 색으로 옮긴다.
 * 그 화자는 다른 화면과 색이 달라지지만, 한 회의 안에서 두 사람이 같은 색인 것보다 낫다.
 * 결과는 입력 순서와 무관하다 — 회의 카드와 회의 화면이 같은 색을 내야 한다.
 * `null`은 등록되지 않은 화자로, 남은 색을 받는다.
 */
export function assignTints(ids: readonly (string | null)[]): number[] {
  const tints = new Map<number, number>();
  const used = new Set<number>();
  const take = (index: number, tint: number) => {
    tints.set(index, tint);
    used.add(tint);
  };

  const known = ids
    .flatMap((id, index) => (id === null ? [] : [{ id, index }]))
    .sort((a, b) => serialOf(a.id) - serialOf(b.id));
  for (const { id, index } of known) {
    const own = speakerTint(id);
    if (!used.has(own)) take(index, own);
  }

  const free = () => {
    for (let t = 1; t <= PALETTE_SIZE; t++) if (!used.has(t)) return t;
    return null;
  };
  for (const { id, index } of known) {
    if (!tints.has(index)) take(index, free() ?? speakerTint(id));
  }
  return ids.map((_, index) => {
    if (!tints.has(index)) take(index, free() ?? (index % PALETTE_SIZE) + 1);
    return tints.get(index)!;
  });
}
