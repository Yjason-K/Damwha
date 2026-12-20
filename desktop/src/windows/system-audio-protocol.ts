import type { SystemAudioSession } from "../process/system-audio";
import { isAllowedOrigin, originOf } from "./origin";

/**
 * 렌더러가 시스템 오디오를 받는 렌더러 → main 경로 (스펙 §6.11의 첫 예외, 2026-10-26). 둘째 예외는
 * app-protocol.ts의 `damwha://app/__api`다.
 *
 * preload·IPC를 두지 않고 커스텀 스킴 하나로 연다. 렌더러가 `fetch(damwha-audio://system/pcm)`하면 헬퍼가 뜨고
 * PCM이 응답 본문으로 흐른다. 녹음이 끝나면 렌더러가 본문을 cancel해 헬퍼를 끈다. 새로고침·창 파괴로 요청이
 * 끊길 때 Electron이 본문을 cancel한다는 보장은 없으므로, main이 그 사건을 직접 듣고 끈다(`stopOnRendererReset`).
 * 그것이 없으면 헬퍼가 남아 슬롯을 쥐고, 앱을 다시 켤 때까지 모든 녹음이 409를 받는다.
 *
 * vitest가 부를 수 있게 판단을 여기 두고, main.ts는 스킴 등록과 `protocol.handle`만 배선한다.
 */

export const SYSTEM_AUDIO_SCHEME = "damwha-audio";

/**
 * `protocol.registerSchemesAsPrivileged`에 그대로 넘긴다. corsEnabled가 없으면 http origin의 fetch가 막히고,
 * stream이 없으면 본문이 끝까지 버퍼링돼 녹음 내내 아무것도 오지 않는다.
 */
export const SYSTEM_AUDIO_PRIVILEGES = {
  standard: true,
  secure: true,
  supportFetchAPI: true,
  corsEnabled: true,
  stream: true,
} as const;

/**
 * 응답 본문에 쌓아 둘 PCM의 상한 — 16 kHz·mono·int16이면 약 32초 (#85). 헬퍼 stdout을 멈춰(backpressure) 맞추지
 * 않는다 — 헬퍼가 쓰기에서 막히면 stop() 뒤에도 끝나지 못하고, 실시간 소리는 멈춰 둔다고 나중에 쓸 수 있는 것도
 * 아니다. 렌더러가 이만큼 못 읽었으면 본문을 실패로 끝내고 헬퍼를 끈다. fe는 그것을 시스템 오디오 끊김(`lost`)으로
 * 받고 마이크 녹음은 이어 간다.
 */
export const SYSTEM_AUDIO_MAX_QUEUED_BYTES = 1024 * 1024;

export interface SystemAudioProtocolDeps {
  allowedOrigins: () => string[];
  /**
   * Origin도 referrer도 없는 요청의 origin (이슈 122). packaged 화면 `damwha://app`의 fetch는 둘 다 싣지 않는다(실측,
   * Electron 44.3). main의 webRequest 관문(`maySystemAudioCaller`)이 호출 프레임을 먼저 보므로 그 뒤에만 쓸 수 있다.
   */
  headerlessOrigin?: () => string | null;
  start: () => Promise<SystemAudioSession>;
  log: (line: string) => void;
}

export interface SystemAudioProtocol {
  handle(request: Request): Promise<Response>;
  /** 앱 종료(beginQuit)와 렌더러 리셋(`stopOnRendererReset`)에서 부른다. 시작 중인 헬퍼도 끈다. */
  stopAll(): void;
}

function json(status: number, body: unknown, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...(origin === null ? {} : { "Access-Control-Allow-Origin": origin }),
    },
  });
}

/**
 * webRequest `onBeforeRequest` 관문의 판단 (이슈 122). 요청을 낸 프레임의 URL이 허용 origin일 때만 통과 —
 * 프레임이 없으면(서비스 워커 등) 거부한다. 처리기의 `headerlessOrigin`은 이 관문 덕에 성립한다.
 */
export function maySystemAudioCaller(frameUrl: string | undefined, allowed: readonly string[]): boolean {
  return frameUrl !== undefined && isAllowedOrigin(frameUrl, allowed);
}

export function createSystemAudioProtocol(deps: SystemAudioProtocolDeps): SystemAudioProtocol {
  let active: SystemAudioSession | null = null;
  let starting = false;
  /** stopAll이 올릴 때마다 바뀐다. 시작 중에 바뀌었으면 도착한 헬퍼는 주인이 없다. */
  let generation = 0;

  async function openPcm(origin: string): Promise<Response> {
    if (active !== null || starting) return json(409, { code: "busy" }, origin);
    starting = true;
    const gen = generation;
    let session: SystemAudioSession;
    try {
      session = await deps.start();
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      deps.log(`시스템 오디오를 시작하지 못했어요 — ${detail}`);
      return json(503, { code: "start_failed", detail }, origin);
    } finally {
      starting = false;
    }
    if (gen !== generation) {
      session.stop();
      return json(503, { code: "stopped" }, origin);
    }
    active = session;
    void session.exited.then(({ code, signal }) => {
      if (active === session) active = null;
      deps.log(`시스템 오디오 헬퍼 종료 — code=${code} signal=${signal}`);
    });
    // cancel·end 뒤에는 컨트롤러를 건드리면 던진다. 헬퍼는 stop() 뒤에도 종료할 때까지 쓰므로 그 데이터가 늦게 온다.
    let closed = false;
    /** 더 받지 않는다. 듣는 이가 없어도 흘려 버린다 — 파이프가 차면 헬퍼가 쓰기에서 막혀 stop() 뒤에도 끝나지 못한다. */
    const release = () => {
      closed = true;
      session.pcm.removeAllListeners("data");
      session.pcm.resume();
      session.stop();
    };
    const body = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          const onData = (b: Buffer) => {
            if (closed) return;
            // desiredSize = 상한 - 큐에 쌓인 바이트. 이 조각이 상한을 넘기면 쌓지 않고 끝낸다.
            if ((controller.desiredSize ?? 0) < b.length) {
              release();
              deps.log(`시스템 오디오를 읽지 않아 큐가 상한(${SYSTEM_AUDIO_MAX_QUEUED_BYTES}바이트)에 닿았어요 — 헬퍼를 끕니다`);
              controller.error(new Error("system audio queue overflow"));
              return;
            }
            controller.enqueue(new Uint8Array(b));
          };
          session.pcm.on("data", onData);
          session.pcm.once("end", () => {
            if (closed) return;
            closed = true;
            session.pcm.off("data", onData);
            controller.close();
          });
        },
        cancel() {
          release();
        },
      },
      { highWaterMark: SYSTEM_AUDIO_MAX_QUEUED_BYTES, size: (chunk) => chunk.byteLength },
    );
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": origin,
      },
    });
  }

  return {
    async handle(request) {
      // 이 스킴은 이 맥의 소리를 통째로 내주므로, 탐색 경계를 뚫고 들어온
      // 낯선 페이지가 fetch 한 줄로 녹음을 시작하면 안 된다.
      // 실측(2026-10-26, Electron 44.3): 렌더러의 fetch는 이 스킴에 Origin 헤더를 싣지 않고 referrer만 준다
      // (`http://localhost:5173/`). 페이지는 fetch의 referrer를 자기 origin 밖으로 바꿀 수 없으므로 그 origin을 쓴다.
      // 그래서 dev(http 화면)에서 fe가 `referrerPolicy: "no-referrer"`로 부르면 여기서 403이 난다. packaged 화면
      // `damwha://app`은 Origin도 referrer도 싣지 않아 관문 뒤의 `headerlessOrigin`으로 받는다(main.ts가 packaged에서만 준다).
      const origin = request.headers.get("origin") ?? originOf(request.referrer) ?? deps.headerlessOrigin?.() ?? null;
      if (origin === null || !deps.allowedOrigins().includes(origin)) return json(403, { code: "forbidden" }, null);
      const url = new URL(request.url);
      if (request.method !== "GET" || url.host !== "system") return json(404, { code: "not_found" }, origin);
      if (url.pathname === "/status") return json(200, { available: true, busy: active !== null || starting }, origin);
      if (url.pathname === "/pcm") return openPcm(origin);
      return json(404, { code: "not_found" }, origin);
    },
    stopAll() {
      generation += 1;
      active?.stop();
    },
  };
}

/** `WebContents`에서 쓰는 부분만. 테스트가 EventEmitter로 대신한다. */
export interface RendererEvents {
  on(event: string, listener: (...args: any[]) => void): unknown;
}

/**
 * 렌더러 문서가 바뀌거나 죽으면 시스템 오디오를 끈다 — 그 문서의 녹음기는 이제 없다. 창이 하나라 "모두 끄기"로
 * 충분하다.
 */
export function stopOnRendererReset(contents: RendererEvents, stop: () => void): void {
  contents.on("did-start-navigation", (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
    if (details.isMainFrame && !details.isSameDocument) stop();
  });
  contents.on("render-process-gone", () => stop());
  contents.on("destroyed", () => stop());
}
