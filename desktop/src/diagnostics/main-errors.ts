/**
 * main 프로세스의 오류를 supervisor.log 한 줄로 (이슈 107 DCS-7). electron을 import하지 않는다 — 배선은 main.ts다.
 *
 * 이 파일의 함수는 던지지 않는다. 오류 처리기가 던지면 그것이 새 uncaught exception이 된다.
 */

const MAX_CHARS = 4_000;

function cap(text: string): string {
  return text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}…` : text;
}

/** 아무 값이나 사람이 읽을 한 덩어리로. Error는 스택(없으면 이름: 메시지), 나머지는 JSON 또는 문자열. */
export function describeError(value: unknown): string {
  try {
    if (value instanceof Error) return cap(value.stack ?? `${value.name}: ${value.message}`);
    if (typeof value === "object" && value !== null) {
      try {
        return cap(JSON.stringify(value) ?? String(value));
      } catch {
        return cap(String(value));
      }
    }
    return cap(String(value));
  } catch {
    return "(설명할 수 없는 값)";
  }
}

interface ProcessEvents {
  on(event: "uncaughtExceptionMonitor", listener: (err: unknown, origin: string) => void): unknown;
  on(event: "unhandledRejection", listener: (reason: unknown) => void): unknown;
}

/**
 * 예외는 `uncaughtExceptionMonitor`로 본다 — `uncaughtException` 리스너를 달면 Electron의 기본 처리(오류 대화상자)가
 * 사라진다. 거부에는 모니터가 없다. Electron 44(Node 24) main의 기본은 warn 모드라 처리 안 된 거부가 경고만 찍고
 * 프로세스를 죽이지 않는다(실측) — 리스너를 달아도 잃는 것은 stderr 경고뿐이고, 그 내용은 이 로그가 대신한다.
 */
export function installMainErrorLogging(proc: ProcessEvents, log: (line: string) => void): void {
  const safe = (line: () => string) => {
    try {
      log(line());
    } catch {
      // 로그를 못 쓰는 것은 앱이 죽을 이유가 아니다.
    }
  };
  proc.on("uncaughtExceptionMonitor", (err, origin) =>
    safe(() => `main 프로세스 예외 (${origin}) — ${describeError(err)}`),
  );
  proc.on("unhandledRejection", (reason) => safe(() => `main 프로세스의 처리 안 된 거부 — ${describeError(reason)}`));
}

/** `app`의 `child-process-gone`. 정상 종료는 null — 아무것도 죽지 않았다. */
export function describeChildGone(details: {
  type: string;
  reason: string;
  exitCode: number;
  serviceName?: string;
  name?: string;
}): string | null {
  if (details.reason === "clean-exit") return null;
  const who = [details.type, details.serviceName ?? details.name].filter(Boolean).join(" ");
  return `자식 프로세스가 종료됐어요 — ${who} (${details.reason}, exitCode ${details.exitCode})`;
}

/** 로그에 쿼리·조각을 남기지 않는다 — 화면 URL에 무엇이 실릴지 이 파일은 모른다. */
function withoutQuery(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin === "null" ? `${u.protocol}//${u.host}` : u.origin}${u.pathname}`;
  } catch {
    return url.split(/[?#]/)[0];
  }
}

/**
 * `webContents`의 `did-fail-load`. ERR_ABORTED(-3)는 새로고침·리다이렉트가 앞 로드를 끊은 것이라 실패가 아니고,
 * 하위 프레임은 화면이 아니다 — 둘 다 null.
 */
export function describeFailLoad(e: {
  errorCode: number;
  errorDescription: string;
  validatedURL: string;
  isMainFrame: boolean;
}): string | null {
  if (e.errorCode === -3 || !e.isMainFrame) return null;
  return `화면을 불러오지 못했어요 — ${e.errorDescription} (${e.errorCode}) ${withoutQuery(e.validatedURL)}`;
}
