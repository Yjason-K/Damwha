import { describe, expect, it } from "vitest";
import { CAUSES } from "../../src/diagnostics/causes";
import { pgBinaries, pgLayout } from "../../src/services/postgres/layout";
import { runMigrationGate } from "../../src/services/postgres/migration-gate";
import { HINTS } from "../../src/windows/shell-hints";

describe("diskFull", () => {
  it("남은 용량과 필요한 용량을 둘 다 말한다", () => {
    expect(CAUSES.diskFull.text("1.2 GB", "12.3 GB"))
      .toBe("디스크 공간이 부족해요 — 남은 용량 1.2 GB, 필요한 용량 12.3 GB.");
  });

  it("worker가 낸 사유 문자열을 자기 것으로 알아본다", () => {
    // worker의 disk.py가 만드는 문구와 이 match가 어긋나면 화면에 사유가 안 뜬다
    const fromWorker = "디스크 공간이 부족해요 — 남은 용량 1.2 GB, 필요한 용량 12.3 GB.";
    expect(CAUSES.diskFull.match.test(fromWorker)).toBe(true);
  });
});

describe("migrationStatusFailed", () => {
  // 출력 없는 exit 0을 성공으로 읽으면 미적용 마이그레이션 위에서 API가 뜬다 — 상태 창·실패 화면의 안내도 이 원인을 따른다.
  it("is the cause when the runner exits 0 without printing anything", async () => {
    const e = await runMigrationGate(
      {
        runner: {
          status: async () => ({ code: 0, stdout: "", stderr: "", timedOut: false, aborted: false }),
          run: async () => {
            throw new Error("상태를 모르면 적용하지 않는다");
          },
        },
        runTool: async () => {
          throw new Error("상태를 모르면 백업하지 않는다");
        },
        binaries: pgBinaries("/B/postgres"),
        layout: pgLayout("/nonexistent"),
        log: () => undefined,
      },
      new AbortController().signal,
    ).then(
      () => null,
      (err: unknown) => err,
    );
    expect(e).toBeInstanceOf(Error);
    expect(CAUSES.migrationStatusFailed.match.test((e as Error).message)).toBe(true);
  });
});

describe("restartStopFailed", () => {
  // 그 서비스에는 이미 종료 신호가 갔고, 두 번째 신호는 worker에게 강제 종료다(처리 중인 job이 requeue 없이 버려진다, P2-C5).
  // 원인 문구도 서비스별 안내도 다시 누르라고 권하지 않는다.
  it("neither the cause nor any per-service hint invites another try", () => {
    const hints = HINTS.restartStopFailed;
    if (hints === null || typeof hints === "string") throw new Error("restartStopFailed는 서비스별 안내여야 한다");
    const texts = [
      ...(["worker", "embed"] as const).map((id) => CAUSES.restartStopFailed.text(id)),
      ...Object.values(hints),
    ];
    expect(texts.length).toBeGreaterThanOrEqual(4);
    for (const t of texts) expect(t).not.toMatch(/다시 ?(시도|시작|눌러)|재시도|재시작/);
  });
});

