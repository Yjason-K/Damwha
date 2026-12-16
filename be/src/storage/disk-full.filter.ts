import { ArgumentsHost, Catch, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { UPLOAD_TEMP_FILENAME_KEY } from './upload-options';

/**
 * 업로드 중 디스크가 찬 것(ENOSPC)을 507로 바꾼다 (Electron Phase 6a 스펙 §8.2).
 *
 * **왜 한 자리인가:** meetings.controller.ts와 speakers.controller.ts가 같은
 * uploadInterceptorOptions를 쓴다. multer는 컨트롤러 진입 **전에** os.tmpdir()에 쓰므로
 * 컨트롤러 안의 try/catch로는 잡히지 않고, 처리되지 않은 500(스택트레이스)이 나간다 —
 * Phase 5가 디스크가 실제로 찬 회차에서 그것을 관측했다.
 *
 * 이 시점에는 meeting·job 행이 아직 없다. 그래서 여기서 정리할 DB 상태도 없다 —
 * 지워야 할 것은 multer가 남긴 임시 파일뿐이다.
 *
 * **`BaseExceptionFilter`를 상속한다.** 이 앱에는 전역 예외 필터가 하나도 없어서(app.module.ts의
 * providers에 APP_FILTER가 없다) 이것이 유일한 필터가 된다. 필터 안에서 `throw`하면 Nest가
 * 그것을 **다시 처리하지 않는다** — ENOSPC가 아닌 모든 오류의 응답이 사라진다. 기본 동작은
 * `super.catch()`로 넘겨야 보존된다.
 *
 * **507을 숫자 리터럴로 쓴다.** 설치된 @nestjs/common(10.4.x)의 `HttpStatus` enum에
 * `INSUFFICIENT_STORAGE`가 없다 (enums/http-status.enum.d.ts 확인 — 505까지만 있다).
 *
 * **임시 파일 정리는 예외의 `.path`가 아니라 요청 스코프에 심어 둔 파일명을 쓴다.**
 * 2MB HFS+ 이미지로 실제 ENOSPC를 재현해 보면(디스크가 찬 채 `write()` 실패) 그 fs
 * 에러는 `{errno, code, syscall}`만 들고 있고 `.path`가 없다 — `.path`는 `open()`류
 * 에러에만 붙는다(Node 소스·실측 둘 다 확인). `upload-options.ts`의 `filename` 콜백이
 * (쓰기가 시작되기 **전**, 그래서 ENOSPC보다 항상 먼저) `req[UPLOAD_TEMP_FILENAME_KEY]`에
 * 그 요청의 임시 파일명을 심어 두고, 여기서 그걸 읽어 `os.tmpdir()`과 합쳐 경로를
 * 되살린다 — 이름이 `crypto.randomUUID()`로 유일해서 다른 요청의 파일을 지울 일이 없다.
 *
 * 리뷰 라운드 1(Important 1, Ruling R15): 처음엔 브리프의 `.path` 기반 코드를 그대로
 * 옮겼는데, 위 실측으로 그게 **이 필터가 존재하는 바로 그 시나리오에서 절대 안 도는
 * 죽은 코드**라는 게 드러났다 — 디스크가 찬 채 실패한 업로드마다 `dw-upload-*`가
 * `os.tmpdir()`에 쌓이는 채로 방치될 뻔했다. 요청 스코프 방식으로 바꾸고, 같은 2MB
 * 장치로 파일이 실제로 안 남는 것까지 재확인했다(task-8-report.md 참고).
 *
 * **`useClass`로 등록한다.** `BaseExceptionFilter`는 `httpAdapterHost`를 프로퍼티 주입으로 받고 `catch()`마다
 * `.httpAdapter`를 다시 읽는다. e2e의 `compile()`은 어댑터를 `createNestApplication()`에서야 채우므로, 생성 시점에
 * 어댑터 값을 꺼내 두면 비-ENOSPC 위임이 응답 없이 멈춘다 — 처음 구현이 `meetings.e2e-spec.ts`에서 그렇게 멈췄다.
 */
const INSUFFICIENT_STORAGE = 507;

@Catch()
export class DiskFullFilter extends BaseExceptionFilter {
  private readonly log = new Logger(DiskFullFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    if (!isNoSpace(exception)) {
      // 우리 것이 아니면 Nest 기본 처리로. 여기서 throw하면 응답이 아예 나가지 않는다.
      super.catch(exception, host);
      return;
    }

    // multer가 반쯤 쓴 임시 파일을 지운다. 디스크가 찬 판에 남겨 두면 다음 시도도 진다.
    const file = tempFileOf(host);
    if (file !== null) {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        this.log.warn('임시 파일을 지우지 못했다');
      }
    }

    const free = freeBytes(os.tmpdir());
    this.log.error(`업로드 중 디스크가 찼다 — 남은 용량 ${free} 바이트`);

    // 원본 메시지를 싣지 않는다 — 경로와 스택이 담긴다.
    host.switchToHttp().getResponse().status(INSUFFICIENT_STORAGE).json({
      code: 'DISK_FULL',
      free,
      // 업로드 시점에는 "필요한 용량"을 모른다. 화면은 free만 말한다.
      needed: null,
    });
  }
}

/** code가 예외 자신에도, cause에도 있을 수 있다 — multer는 감싸서 던진다. */
function isNoSpace(e: unknown): boolean {
  const code = (v: unknown): string | null =>
    v !== null && typeof v === 'object' && typeof (v as { code?: unknown }).code === 'string'
      ? ((v as { code: string }).code)
      : null;
  if (e === null || typeof e !== 'object') return false;
  return code(e) === 'ENOSPC' || code((e as { cause?: unknown }).cause) === 'ENOSPC';
}

/** 요청 스코프에 심어 둔 파일명으로 되살린다 — 예외의 `.path`는 실제 ENOSPC엔 없다(위 주석). */
function tempFileOf(host: ArgumentsHost): string | null {
  try {
    const req = host.switchToHttp().getRequest<Record<string, unknown>>();
    const name = req?.[UPLOAD_TEMP_FILENAME_KEY];
    return typeof name === 'string' ? path.join(os.tmpdir(), name) : null;
  } catch {
    return null;
  }
}

function freeBytes(dir: string): number {
  try {
    return Number(fs.statfsSync(dir).bavail) * Number(fs.statfsSync(dir).bsize);
  } catch {
    return -1;
  }
}
