import { describe, expect, it } from "vitest";
import { CAUSES } from "../../src/diagnostics/causes";
import { EMBED_WRITER, MODEL_READINESS_KEY, STALL_MS } from "../../src/services/model-readiness";
import { READY, RECONNECT_FAILED } from "../../src/services/worker";
import { RUN_ID_FLAG } from "../../src/process/orphans";
import { extractOne, readPeer } from "./peer";

const W = "be/worker/damwha_worker";

/** 모듈 최상위 Python 상수 `NAME[: type] = "값"`(따옴표 종류·줄 끝 주석 무관)의 문자열 값. */
const pyConst = (text: string, name: string) =>
  extractOne(text, new RegExp(`^${name}(?:\\s*:\\s*\\w+)?\\s*=\\s*["']([^"']+)["']\\s*(?:#.*)?$`, "m"), name);
/** 모듈 최상위 Python 숫자 상수(밑줄 구분자 허용). */
const pyNumber = (text: string, name: string) =>
  Number(extractOne(text, new RegExp(`^${name}(?:\\s*:\\s*\\w+)?\\s*=\\s*([\\d_.]+)\\s*(?:#.*)?$`, "m"), name).replace(/_/g, ""));

describe("worker(Python)와 맞춰야 하는 리터럴", () => {
  it("embed의 model_readiness writer 이름", () => {
    expect(EMBED_WRITER).toBe(pyConst(readPeer(`${W}/embed_service.py`), "EMBED_WRITER"));
  });

  it("model_readiness 행의 app_setting key", () => {
    expect(MODEL_READINESS_KEY).toBe(pyConst(readPeer(`${W}/db/core.py`), "MODEL_READINESS_KEY"));
  });

  it("run-id 인자 접두", () => {
    expect(RUN_ID_FLAG).toBe(pyConst(readPeer(`${W}/runtime_report.py`), "RUN_ID_PREFIX"));
  });

  // 데스크톱은 worker stderr의 이 두 줄로 ready·degraded를 가른다 — 문구가 어긋나면 건강한 worker를 영영 준비 안 됨으로 본다.
  it("supervisor의 ready·재접속 실패 로그 줄", () => {
    const main = readPeer(`${W}/__main__.py`);
    // 첫 접속과 재접속 두 자리가 같은 줄을 찍는다 — 넓게 뽑아 둘 다 맞는지 본다(하나만 바뀌어도 잡힌다).
    const ready = [...main.matchAll(/log\.info\(\s*["'](supervisor %s ready[^"']*)["']/g)].map((m) => m[1]);
    expect(ready).toHaveLength(2);
    for (const fmt of ready) expect(new RegExp(READY.source).test(fmt.replace("%s", "desktop-x"))).toBe(true);
    const failed = extractOne(main, /log\.warning\(\s*["'](reconnect failed[^"']*)["']/, "reconnect failed 로그");
    expect(new RegExp(RECONNECT_FAILED.source).test(failed.replace("%.0f", "3"))).toBe(true);
  });

  // worker의 무진행 감시가 먼저 끝나야 둘이 같은 다운로드를 두 번 죽이지 않는다(기본값 기준).
  it("앱의 무진행 판정은 worker 다운로드 무진행 감시 기본값보다 길다", () => {
    const config = readPeer(`${W}/config.py`);
    expect(STALL_MS).toBeGreaterThan(pyNumber(config, "HF_STALL_SECONDS") * 1000);
    // 상수가 실제 설정 기본값이어야 위 비교가 뜻을 갖는다.
    expect(config).toMatch(/^\s+hf_stall_seconds\s*:\s*float\s*=\s*HF_STALL_SECONDS\s*$/m);
  });

  // 스펙 §6.9의 "무진행 120초"를 worker(LLM 준비 대기)와 앱이 같은 값으로 쓴다.
  it("앱의 무진행 판정은 worker의 readiness 무진행 판정과 같다", () => {
    expect(STALL_MS).toBe(pyNumber(readPeer(`${W}/config.py`), "READINESS_STALL_SECONDS") * 1000);
  });

  it("worker의 디스크 부족 문구를 앱의 diskFull 원인이 알아보고, 템플릿이 같다", () => {
    const disk = readPeer(`${W}/models/disk.py`);
    const head = extractOne(disk, /f"(디스크 공간이 부족해요 — 남은 용량 \{format_bytes\(free\)\}, )"/, "disk.py 앞 조각");
    const tail = extractOne(disk, /f"(필요한 용량 \{format_bytes\(needed\)\}\.)"/, "disk.py 뒤 조각");
    const worker = (head + tail).replace("{format_bytes(free)}", "<F>").replace("{format_bytes(needed)}", "<N>");
    expect(worker).toBe(CAUSES.diskFull.text("<F>", "<N>"));
    const midDownload = extractOne(readPeer(`${W}/pipeline/model_jobs.py`), /"(디스크 공간이 부족해요[^"]*)"/, "model_jobs.py 문구");
    expect(CAUSES.diskFull.match.test(midDownload)).toBe(true);
  });
});
