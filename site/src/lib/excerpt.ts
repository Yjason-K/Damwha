/** 찾은 말 앞뒤로 나눈다. 찾은 말이 뒤쪽에 있으면 앞을 어절 단위로 줄여 결과 두 줄 안에 보이게 한다. */
export function excerpt(text: string, query: string): [string, string, string] {
  const i = query ? text.toLowerCase().indexOf(query) : -1;
  if (i < 0) return [text, "", ""];
  const cut = i > 34 ? text.indexOf(" ", i - 26) + 1 : 0;
  return [(cut ? "…" : "") + text.slice(cut, i), text.slice(i, i + query.length), text.slice(i + query.length)];
}
