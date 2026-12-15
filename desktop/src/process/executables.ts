/**
 * Finder로 띄운 앱의 PATH는 /usr/bin:/bin:/usr/sbin:/sbin뿐이다(2026-09-12 실측). 이 목록은 그 밖의 도구 자리다.
 * 앱은 uv를 부르지 않고, 번들 Python 자식의 PATH는 python-launcher.ts가 `<python>/bin:<ffmpeg>/bin`으로 따로
 * 만든다. 지금 부르는 것은 main.ts의 `searchDirs` 하나이고 그 값은 `ctx.searchDirs`에 실리지만 읽는 코드가 없다.
 */
const BASE_DIRS = [
  "/opt/homebrew/bin",
  "/opt/homebrew/sbin",
  "/usr/local/bin",
  "/usr/local/sbin",
  "{HOME}/.local/bin",
  "{HOME}/.cargo/bin",
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
] as const;

export function searchDirs(home: string, extra: readonly string[] = []): string[] {
  const all = [...extra, ...BASE_DIRS.map((d) => d.replace("{HOME}", home))];
  const seen = new Set<string>();
  return all.filter((d) => (seen.has(d) ? false : (seen.add(d), true)));
}
