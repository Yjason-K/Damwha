// 노선도 기하: 꺾은선을 옆으로 평행 이동하고(두 화자의 노선이 나란히 달리게) 모서리를 둥글게 한다.
export type Pt = readonly [number, number];

const unit = ([ax, ay]: Pt, [bx, by]: Pt): Pt => {
  const l = Math.hypot(bx - ax, by - ay);
  return [(bx - ax) / l, (by - ay) / l];
};

/** 진행 방향의 오른쪽(화면 좌표에서 아래)으로 d만큼 평행 이동한다. */
export function offset(points: Pt[], d: number): Pt[] {
  return points.map((p, i) => {
    const a = i > 0 ? unit(points[i - 1], p) : unit(p, points[i + 1]);
    const b = i < points.length - 1 ? unit(p, points[i + 1]) : a;
    const na: Pt = [-a[1], a[0]];
    const nb: Pt = [-b[1], b[0]];
    const k = d / (1 + na[0] * nb[0] + na[1] * nb[1]);
    return [p[0] + (na[0] + nb[0]) * k, p[1] + (na[1] + nb[1]) * k];
  });
}

/** 모서리 반지름 r의 SVG 경로. 구간이 짧으면 반지름을 줄인다. */
export function route(points: Pt[], r: number): string {
  const f = (n: number) => +n.toFixed(2);
  let d = `M${f(points[0][0])} ${f(points[0][1])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [p, q, s] = [points[i - 1], points[i], points[i + 1]];
    const cut = Math.min(r, Math.hypot(q[0] - p[0], q[1] - p[1]) / 2, Math.hypot(s[0] - q[0], s[1] - q[1]) / 2);
    const a = unit(q, p);
    const b = unit(q, s);
    d += `L${f(q[0] + a[0] * cut)} ${f(q[1] + a[1] * cut)}Q${f(q[0])} ${f(q[1])} ${f(q[0] + b[0] * cut)} ${f(q[1] + b[1] * cut)}`;
  }
  const last = points[points.length - 1];
  return `${d}L${f(last[0])} ${f(last[1])}`;
}
