import * as fs from "fs";
import * as path from "path";

/**
 * Finder로 띄운 앱의 PATH는 /usr/bin:/bin:/usr/sbin:/sbin뿐이다(2026-09-12 실측). 이 목록은 그 밖의 도구 자리다.
 * 앱은 uv를 부르지 않고, 번들 Python 자식의 PATH는 python-launcher.ts가 `<python>/bin:<ffmpeg>/bin`으로 따로
 * 만든다. 지금 부르는 것은 main.ts의 `searchDirs` 하나이고 그 값은 `ctx.searchDirs`에 실리지만 읽는 코드가 없다.
 * `findExecutable`·`buildChildPath`는 테스트 말고 부르는 곳이 없다.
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

function defaultIsExecutable(p: string): boolean {
  try {
    fs.accessSync(p, fs.constants.X_OK);
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

export function findExecutable(
  name: string,
  dirs: readonly string[],
  isExecutable: (p: string) => boolean = defaultIsExecutable,
): string | null {
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      if (isExecutable(candidate)) return candidate;
    } catch {
      // 이 디렉터리는 못 본 것으로 하고 다음으로 넘어간다.
    }
  }
  return null;
}

export function buildChildPath(dirs: readonly string[], inherited: string | undefined): string {
  const tail = (inherited ?? "").split(":").filter((d) => d.length > 0);
  const have = new Set(tail);
  return [...dirs.filter((d) => !have.has(d)), ...tail].join(":");
}
