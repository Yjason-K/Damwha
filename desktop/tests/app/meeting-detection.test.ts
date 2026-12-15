import { describe, expect, it, vi } from "vitest";
import {
  createMeetingDetection,
  DETECTION_TARGETS,
  type CardView,
  type DetectionTarget,
  type RecordingSnapshot,
} from "../../src/app/meeting-detection";

const ZOOM = "us.zoom.xos";
const CHROME = "com.google.Chrome";

const idleSnap: RecordingSnapshot = {
  phase: "idle",
  meetingId: null,
  failed: false,
  systemAudioLost: false,
  systemAudioStalled: false,
  micSwitched: false,
  end: null,
};
const recSnap: RecordingSnapshot = { ...idleSnap, phase: "recording", meetingId: "m1" };
type Snap = RecordingSnapshot | "timeout" | "gone";
type StartResult = { started: boolean; meetingId?: string; reason?: string };

const flush = () => new Promise<void>((r) => setImmediate(r));

function setup(targets: DetectionTarget[] = DETECTION_TARGETS) {
  let now = 0;
  const timers: { at: number; ms: number; fn: () => void; live: boolean }[] = [];
  const h = {
    ready: true,
    snap: (async () => idleSnap) as () => Promise<Snap>,
    start: (async () => ({ started: true, meetingId: "m1" })) as () => Promise<StartResult>,
    snapshotCalls: 0,
  };
  const deps = {
    targets,
    setTimer: (fn: () => void, ms: number) => {
      const t = { at: now + ms, ms, fn, live: true };
      timers.push(t);
      return () => {
        t.live = false;
      };
    },
    ready: () => h.ready,
    show: vi.fn<(v: CardView) => void>(),
    hide: vi.fn(),
    start: vi.fn(() => h.start()),
    now: () => 1_000,
    cancelStart: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
    finish: vi.fn(async () => undefined),
    snapshot: vi.fn(() => {
      h.snapshotCalls++;
      return h.snap();
    }),
    open: vi.fn(),
    log: vi.fn(),
  };
  const md = createMeetingDetection(deps);
  async function advance(ms: number) {
    const end = now + ms;
    for (;;) {
      const next = timers.filter((t) => t.live && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      now = next.at;
      next.live = false;
      next.fn();
      await flush();
    }
    now = end;
    await flush();
  }
  const input = (...ids: string[]) => md.onWatch({ kind: "snapshot", input: ids });
  const last = () => deps.show.mock.calls.at(-1)?.[0];
  const prompt = async (...ids: string[]) => {
    input(...(ids.length ? ids : [ZOOM]));
    await advance(2000);
    const v = last();
    expect(v?.kind).toBe("prompt");
    return v!.token;
  };
  const record = async (...ids: string[]) => {
    const t = await prompt(...ids);
    h.snap = async () => recSnap;
    md.onCard(t, "start");
    await advance(0);
    const v = last();
    expect(v?.kind).toBe("pill");
    return v!.token;
  };
  return { md, deps, h, timers, advance, input, last, prompt, record };
}

describe("DETECTION_TARGETS", () => {
  it("Zoom이 Chrome보다 앞이다", () => {
    expect(DETECTION_TARGETS.map((t) => t.name)).toEqual(["Zoom", "Chrome"]);
  });
});

describe("카드 띄우기", () => {
  it("2초 지속 뒤에만 카드가 뜬다", async () => {
    const s = setup();
    s.input(ZOOM);
    await s.advance(1999);
    expect(s.deps.show).not.toHaveBeenCalled();
    await s.advance(1);
    expect(s.deps.show).toHaveBeenCalledWith({ kind: "prompt", token: expect.any(Number) });
  });

  // #189-9: 헬퍼는 바뀔 때만 쓰므로 스냅숏이 한 번 늦었다고 그냥 idle로 돌아가면 회의 내내 카드가 안 뜬다.
  it("카드 전 스냅숏이 한 번 늦어도 다음 2초 뒤 다시 물어 카드를 띄운다", async () => {
    const s = setup();
    s.h.snap = async () => "timeout";
    s.input(ZOOM);
    await s.advance(2000);
    expect(s.deps.show).not.toHaveBeenCalled();
    s.h.snap = async () => idleSnap;
    await s.advance(2000);
    expect(s.h.snapshotCalls).toBe(2);
    expect(s.deps.show).toHaveBeenCalledTimes(1);
    expect(s.last()?.kind).toBe("prompt");
  });

  // 멈춘 렌더러에는 늦은 호출마다 리스너가 120초 남는다(renderer-call) — 2초마다 다시 물으면 수십 개가 쌓인다.
  it("멈춘 렌더러에는 간격을 늘려 다시 묻고(최대 60초), 풀리면 카드를 띄운다", async () => {
    const s = setup();
    s.h.snap = async () => "timeout";
    s.input(ZOOM);
    await s.advance(10 * 60_000);
    expect(s.h.snapshotCalls).toBeLessThanOrEqual(16);
    const before = s.h.snapshotCalls;
    await s.advance(120_000);
    expect(s.h.snapshotCalls - before).toBeLessThanOrEqual(3);
    s.h.snap = async () => idleSnap;
    await s.advance(60_000);
    expect(s.last()?.kind).toBe("prompt");
  });

  // 늘어난 간격은 그 렌더러의 것이다 — 렌더러가 내려갔다 다시 붙으면 처음처럼 2초 뒤 묻는다.
  it("렌더러가 내려갔다 다시 붙으면 늘어난 간격을 물려받지 않는다", async () => {
    const s = setup();
    s.h.snap = async () => "timeout";
    s.input(ZOOM);
    await s.advance(5 * 60_000);
    s.h.ready = false;
    await s.advance(60_000);
    s.h.ready = true;
    s.h.snap = async () => idleSnap;
    s.md.reevaluate();
    await s.advance(2000);
    expect(s.last()?.kind).toBe("prompt");
  });

  it("늘어난 간격을 기다리는 중에 렌더러가 새로 붙으면 2초 뒤 다시 묻는다", async () => {
    const s = setup();
    s.h.snap = async () => "timeout";
    s.input(ZOOM);
    await s.advance(5 * 60_000);
    s.h.snap = async () => idleSnap;
    s.md.reevaluate();
    await s.advance(2000);
    expect(s.last()?.kind).toBe("prompt");
  });

  it("늦은 스냅숏 사이에 마이크가 내려가면 다시 묻지 않는다", async () => {
    const s = setup();
    s.h.snap = async () => "timeout";
    s.input(ZOOM);
    await s.advance(2000);
    s.input();
    s.h.snap = async () => idleSnap;
    await s.advance(10_000);
    expect(s.h.snapshotCalls).toBe(1);
    expect(s.deps.show).not.toHaveBeenCalled();
  });

  it("2초 전에 꺼지면 안 뜬다", async () => {
    const s = setup();
    s.input(ZOOM);
    await s.advance(1000);
    s.input();
    await s.advance(10_000);
    expect(s.deps.show).not.toHaveBeenCalled();
  });

  it("목록 밖 번들은 무시한다", async () => {
    const s = setup();
    s.input("com.apple.Siri");
    await s.advance(5000);
    expect(s.deps.show).not.toHaveBeenCalled();
  });

  it("helper 번들도 접두사로 잡는다", async () => {
    const s = setup();
    s.input("com.google.Chrome.helper.Renderer");
    await s.advance(2000);
    expect(s.last()?.kind).toBe("prompt");
  });

  it("첫 스냅숏 전(불명)에는 띄우지 않는다", async () => {
    const s = setup();
    s.md.onWatch({ kind: "exit" });
    s.md.reevaluate();
    await s.advance(5000);
    expect(s.deps.show).not.toHaveBeenCalled();
    s.input(ZOOM);
    await s.advance(2000);
    expect(s.last()?.kind).toBe("prompt");
  });

  it("snapshot이 recording이면 띄우지 않고 끝날 때 억제를 건다", async () => {
    const s = setup();
    s.h.snap = async () => recSnap;
    s.input(ZOOM);
    await s.advance(2000);
    expect(s.deps.show).not.toHaveBeenCalled();
    s.h.snap = async () => ({ ...idleSnap, phase: "ended", end: "acked", meetingId: "m1" });
    await s.advance(2000);
    await s.advance(20_000);
    expect(s.deps.show).not.toHaveBeenCalled(); // 입력이 이어져도 억제
    s.input();
    await s.advance(60_000);
    s.input(ZOOM);
    await s.advance(2000);
    expect(s.last()?.kind).toBe("prompt");
  });

  it("준비 안 된 동안 지난 2초는 카드를 띄우지 않고, reevaluate가 입력이 이어지면 다시 잰다", async () => {
    const s = setup();
    s.h.ready = false;
    s.input(ZOOM);
    await s.advance(5000);
    expect(s.deps.show).not.toHaveBeenCalled();
    s.h.ready = true;
    s.md.reevaluate();
    await s.advance(1999);
    expect(s.deps.show).not.toHaveBeenCalled();
    await s.advance(1);
    expect(s.last()?.kind).toBe("prompt");
  });

  it("카드 직전 snapshot 조회 중 입력이 꺼지면 띄우지 않는다", async () => {
    const s = setup();
    let resolve!: (v: Snap) => void;
    s.h.snap = () => new Promise<Snap>((r) => (resolve = r));
    s.input(ZOOM);
    await s.advance(2000);
    s.input();
    resolve(idleSnap);
    await s.advance(5000);
    expect(s.deps.show).not.toHaveBeenCalled();
  });
});

describe("닫기와 억제", () => {
  it("30초 무응답은 닫기와 같다", async () => {
    const s = setup();
    await s.prompt();
    await s.advance(29_999);
    expect(s.deps.hide).not.toHaveBeenCalled();
    await s.advance(1);
    expect(s.deps.hide).toHaveBeenCalledTimes(1);
    await s.advance(60_000);
    expect(s.deps.show).toHaveBeenCalledTimes(1); // 입력이 이어져도 다시 안 뜬다
  });

  it("닫기 뒤 입력이 60초 꺼지기 전에는 다시 안 뜬다", async () => {
    const s = setup();
    s.md.onCard(await s.prompt(), "dismiss");
    s.input();
    await s.advance(59_000);
    s.input(ZOOM);
    await s.advance(5000);
    expect(s.deps.show).toHaveBeenCalledTimes(1);
  });

  it("59초에 입력이 돌아오면 60초를 다시 잰다", async () => {
    const s = setup();
    s.md.onCard(await s.prompt(), "dismiss");
    s.input();
    await s.advance(59_000);
    s.input(ZOOM);
    await s.advance(100);
    s.input();
    await s.advance(59_000);
    s.input(ZOOM);
    await s.advance(5000);
    expect(s.deps.show).toHaveBeenCalledTimes(1);
    s.input();
    await s.advance(60_000);
    s.input(ZOOM);
    await s.advance(2000);
    expect(s.deps.show).toHaveBeenCalledTimes(2);
  });

  it("카드 표시 중 대상은 고정, 동시 입력은 목록 앞쪽이 대상이다", async () => {
    const s = setup();
    s.md.onCard(await s.prompt(CHROME, ZOOM), "dismiss"); // Zoom이 대상 → Zoom만 억제
    await s.advance(2000);
    expect(s.deps.show).toHaveBeenCalledTimes(2); // 남은 Chrome 차례
    s.md.onCard(s.last()!.token, "dismiss");
    await s.advance(10_000);
    expect(s.deps.show).toHaveBeenCalledTimes(2);

    const t = setup();
    const token = await t.prompt(CHROME);
    t.input(CHROME, ZOOM); // 카드 중 Zoom이 붙어도 대상은 Chrome
    await t.advance(5000);
    expect(t.deps.show).toHaveBeenCalledTimes(1);
    t.md.onCard(token, "dismiss"); // Chrome 억제, Zoom은 새 카드
    await t.advance(2000);
    expect(t.deps.show).toHaveBeenCalledTimes(2);
  });
});

describe("시작", () => {
  it("시작 실패면 finished(startFailed)를 보이고 억제한다", async () => {
    const s = setup();
    s.h.start = async () => ({ started: false, reason: "denied" });
    s.md.onCard(await s.prompt(), "start");
    await s.advance(0);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "startFailed", meetingId: null });
    await s.advance(10_000);
    expect(s.deps.hide).toHaveBeenCalled();
    await s.advance(20_000);
    expect(s.deps.show).toHaveBeenCalledTimes(2);
  });

  it("busy면 카드를 닫고 external로 간다", async () => {
    const s = setup();
    s.h.start = async () => ({ started: false, reason: "busy" });
    s.md.onCard(await s.prompt(), "start");
    await s.advance(0);
    expect(s.deps.hide).toHaveBeenCalled();
    expect(s.deps.show).toHaveBeenCalledTimes(1);
    const before = s.h.snapshotCalls;
    s.h.snap = async () => recSnap;
    await s.advance(2000);
    expect(s.h.snapshotCalls).toBeGreaterThan(before); // 2초마다 지켜본다
    s.h.snap = async () => ({ ...idleSnap, phase: "ended", end: "acked", meetingId: "m1" });
    await s.advance(2000);
    await s.advance(20_000);
    expect(s.deps.show).toHaveBeenCalledTimes(1);
  });

  it("시작 도중 렌더러가 죽어 거부되면 60초를 기다리지 않고 startFailed다 (이슈 107 DCS-7)", async () => {
    const s = setup();
    let die: (e: Error) => void = () => undefined;
    s.h.start = () => new Promise((_, reject) => (die = reject));
    s.md.onCard(await s.prompt(), "start");
    await s.advance(1_000);
    die(new Error("담화 화면의 렌더러가 죽었어요."));
    await s.advance(0);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "startFailed" });
    await s.advance(60_000);
    expect(s.deps.cancelStart).not.toHaveBeenCalled();
  });

  it("시작 60초 초과는 cancelStart를 부르고 startFailed다", async () => {
    const s = setup();
    s.h.start = () => new Promise(() => undefined);
    s.md.onCard(await s.prompt(), "start");
    await s.advance(59_999);
    expect(s.deps.cancelStart).not.toHaveBeenCalled();
    await s.advance(1);
    expect(s.deps.cancelStart).toHaveBeenCalledTimes(1);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "startFailed" });
  });

  it("초과 뒤 도착한 시작 응답은 상태를 바꾸지 않는다", async () => {
    const s = setup();
    let resolve!: (v: StartResult) => void;
    s.h.start = () => new Promise((r) => (resolve = r));
    s.md.onCard(await s.prompt(), "start");
    await s.advance(60_000);
    const shows = s.deps.show.mock.calls.length;
    resolve({ started: true, meetingId: "m1" });
    await s.advance(30_000);
    expect(s.deps.show).toHaveBeenCalledTimes(shows);
    expect(s.deps.stop).not.toHaveBeenCalled();
  });
});

describe("자동 종료", () => {
  it("모든 대상 입력이 꺼지고 10초 뒤 stop을 부른다", async () => {
    const s = setup();
    await s.record();
    s.input();
    await s.advance(9999);
    expect(s.deps.stop).not.toHaveBeenCalled();
    await s.advance(1);
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
  });

  it("9초에 돌아오면 멈추지 않고, 다시 꺼지면 10초를 처음부터 잰다", async () => {
    const s = setup();
    await s.record();
    s.input();
    await s.advance(9000);
    s.input(ZOOM);
    await s.advance(20_000);
    expect(s.deps.stop).not.toHaveBeenCalled();
    s.input();
    await s.advance(9999);
    expect(s.deps.stop).not.toHaveBeenCalled();
    await s.advance(1);
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
  });

  it("다른 대상 입력이 남아 있으면 멈추지 않는다", async () => {
    const s = setup();
    await s.record(ZOOM, CHROME);
    s.input(CHROME);
    await s.advance(30_000);
    expect(s.deps.stop).not.toHaveBeenCalled();
  });

  it("autoStop false면 멈추지 않는다", async () => {
    const s = setup([{ name: "Zoom", bundlePrefix: ZOOM, autoStop: false }]);
    await s.record();
    s.input();
    await s.advance(30_000);
    expect(s.deps.stop).not.toHaveBeenCalled();
  });

  it("exit·error면 카운트다운을 취소하고 재기동 스냅숏 뒤 재개한다", async () => {
    const s = setup();
    await s.record();
    s.input();
    await s.advance(5000);
    s.md.onWatch({ kind: "exit" });
    await s.advance(20_000);
    expect(s.deps.stop).not.toHaveBeenCalled();
    s.input();
    await s.advance(9999);
    expect(s.deps.stop).not.toHaveBeenCalled();
    await s.advance(1);
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
  });

  it("불명 동안 stop을 부르지 않는다", async () => {
    const s = setup();
    await s.record();
    s.md.onWatch({ kind: "error", detail: "list -1" });
    await s.advance(60_000);
    expect(s.deps.stop).not.toHaveBeenCalled();
  });

  it("중지 버튼은 stop을 한 번 부른다", async () => {
    const s = setup();
    const t = await s.record();
    s.md.onCard(t, "stop");
    s.md.onCard(t, "stop");
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
  });
});

describe("suspend·resume", () => {
  it("suspend는 카운트다운을 취소하고, recording이면 녹음 표시를 유지한다", async () => {
    const s = setup();
    await s.record();
    s.input();
    await s.advance(5000);
    const hides = s.deps.hide.mock.calls.length;
    const polls = s.h.snapshotCalls;
    s.md.suspend("sleep");
    await s.advance(30_000);
    expect(s.deps.stop).not.toHaveBeenCalled();
    expect(s.deps.hide).toHaveBeenCalledTimes(hides);
    expect(s.h.snapshotCalls).toBe(polls);
  });

  it("suspend는 prompting이면 카드를 닫고 start 동작을 받지 않는다", async () => {
    const s = setup();
    const t = await s.prompt();
    s.md.suspend("close");
    expect(s.deps.hide).toHaveBeenCalledTimes(1);
    s.md.onCard(t, "start");
    expect(s.deps.start).not.toHaveBeenCalled();
  });

  it("suspend는 starting이면 cancelStart를 부른다", async () => {
    const s = setup();
    let resolve!: (v: StartResult) => void;
    s.h.start = () => new Promise((r) => (resolve = r));
    s.md.onCard(await s.prompt(), "start");
    s.md.suspend("quit");
    expect(s.deps.cancelStart).toHaveBeenCalledTimes(1);
    const shows = s.deps.show.mock.calls.length;
    resolve({ started: true, meetingId: "m1" });
    await s.advance(5000);
    expect(s.deps.show).toHaveBeenCalledTimes(shows);
  });

  it("이유가 둘이면 둘 다 resume돼야 재개한다", async () => {
    const s = setup();
    s.md.suspend("quit");
    s.md.suspend("sleep");
    s.md.resume("sleep");
    s.input(ZOOM);
    await s.advance(5000);
    expect(s.deps.show).not.toHaveBeenCalled();
    s.md.resume("quit");
    s.input(ZOOM);
    await s.advance(2000);
    expect(s.last()?.kind).toBe("prompt");
  });

  it("resume 뒤 첫 스냅숏 전에는 판단하지 않는다", async () => {
    const s = setup();
    s.input(ZOOM);
    await s.advance(1000);
    s.md.suspend("sleep");
    s.md.resume("sleep");
    await s.advance(10_000);
    expect(s.deps.show).not.toHaveBeenCalled();
    s.input(ZOOM);
    await s.advance(2000);
    expect(s.last()?.kind).toBe("prompt");
  });
});

describe("setEnabled", () => {
  it("false는 prompting을 닫고 새 카드를 막는다", async () => {
    const s = setup();
    await s.prompt();
    s.md.setEnabled(false);
    expect(s.deps.hide).toHaveBeenCalledTimes(1);
    s.input(CHROME);
    await s.advance(5000);
    expect(s.deps.show).toHaveBeenCalledTimes(1);
  });

  it("recording은 유지하고 불명으로 가며, 다시 켜면 첫 스냅숏 뒤 자동 종료가 재개된다", async () => {
    const s = setup();
    await s.record();
    s.md.setEnabled(false);
    s.input();
    await s.advance(30_000);
    expect(s.deps.stop).not.toHaveBeenCalled();
    s.md.setEnabled(true);
    await s.advance(30_000);
    expect(s.deps.stop).not.toHaveBeenCalled();
    s.input();
    await s.advance(10_000);
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
  });
});

describe("끝 카드", () => {
  const rec = async (snap: Snap) => {
    const s = setup();
    await s.record();
    s.h.snap = async () => snap;
    await s.advance(2000);
    return s;
  };
  const ended = (end: RecordingSnapshot["end"], extra: Partial<RecordingSnapshot> = {}): RecordingSnapshot => ({
    ...recSnap,
    phase: "ended",
    end,
    ...extra,
  });

  it.each([
    ["discarded→empty", ended("discarded"), "empty", null],
    ["failed 플래그는 ACK여도 interrupted", ended("acked", { failed: true }), "interrupted", "m1"],
    ["end failed→interrupted", ended("failed"), "interrupted", "m1"],
    ["acked→done", ended("acked"), "done", "m1"],
    ["sealed→done", ended("sealed"), "done", "m1"],
    ["meetingId null→lost", { ...recSnap, meetingId: null }, "lost", null],
    ["gone→lost", "gone" as const, "lost", null],
  ] as const)("%s", async (_n, snap, variant, id) => {
    const s = await rec(snap as Snap);
    expect(s.last()).toMatchObject({ kind: "finished", variant, meetingId: id });
  });

  it("timeout 3회 연속→lost", async () => {
    const s = await rec("timeout");
    expect(s.last()?.kind).toBe("pill");
    await s.advance(2000);
    expect(s.last()?.kind).toBe("pill");
    await s.advance(2000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "lost" });
  });

  it("failed && end null이면 finish()를 한 번 부르고 end가 나올 때까지 finished로 가지 않는다", async () => {
    const s = await rec({ ...recSnap, failed: true });
    await s.advance(4000); // finish가 끝난 뒤 poll 둘 — 아직 한도 전
    expect(s.deps.finish).toHaveBeenCalledTimes(1);
    expect(s.last()?.kind).toBe("pill");
  });

  it.each([
    ["ACK", ended("acked", { failed: true }), "interrupted"],
    ["폐기", ended("discarded", { failed: true }), "empty"],
    ["거절", ended("failed", { failed: true }), "interrupted"],
  ] as const)("finish 뒤 %s", async (_n, snap, variant) => {
    const s = await rec({ ...recSnap, failed: true });
    s.h.snap = async () => snap;
    await s.advance(2000);
    expect(s.last()).toMatchObject({ kind: "finished", variant });
  });

  it("systemAudioLost면 micOnly true로 다시 그린다", async () => {
    const s = setup();
    const t = await s.record();
    s.h.snap = async () => ({ ...recSnap, systemAudioLost: true });
    await s.advance(2000);
    expect(s.last()).toEqual({ kind: "recording", token: t, micOnly: true, micSwitched: false, stalled: false });
  });

  it("micSwitched면 마이크가 바뀐 카드로 다시 그린다", async () => {
    const s = setup();
    const t = await s.record();
    s.h.snap = async () => ({ ...recSnap, micSwitched: true });
    await s.advance(2000);
    expect(s.last()).toEqual({ kind: "recording", token: t, micOnly: false, micSwitched: true, stalled: false });
  });

  it("낡은 token의 onCard는 무시한다", async () => {
    const s = setup();
    const t = await s.prompt();
    s.md.onCard(t + 1, "start");
    s.md.onCard(t - 1, "dismiss");
    expect(s.deps.start).not.toHaveBeenCalled();
    expect(s.deps.hide).not.toHaveBeenCalled();
    s.md.onCard(t, "start");
    await s.advance(0);
    s.md.onCard(t, "stop"); // 프롬프트 token은 녹음 표시에서 낡았다
    expect(s.deps.stop).not.toHaveBeenCalled();
  });

  it("open은 finished의 meetingId로 부른다", async () => {
    const s = await rec(ended("acked"));
    s.md.onCard(s.last()!.token, "open");
    expect(s.deps.open).toHaveBeenCalledWith("m1");
    expect(s.deps.hide).toHaveBeenCalled();
  });
});

describe("리뷰 1차 수정", () => {
  it("효과 없이 끝난 stop 뒤에도 중지 버튼이 다시 stop을 부른다", async () => {
    const s = setup();
    const t = await s.record();
    s.md.onCard(t, "stop");
    await s.advance(0); // stop이 효과 없이 끝났다
    s.md.onCard(t, "stop");
    expect(s.deps.stop).toHaveBeenCalledTimes(2);
  });

  it("stop이 진행 중이면 중지 버튼이 겹쳐 부르지 않는다", async () => {
    const s = setup();
    s.deps.stop.mockImplementationOnce(() => new Promise(() => undefined));
    const t = await s.record();
    s.md.onCard(t, "stop");
    s.md.onCard(t, "stop");
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
  });

  it("효과 없이 끝난 자동 종료는 입력이 여전히 꺼져 있으면 10초를 다시 잰다", async () => {
    const s = setup();
    await s.record();
    s.input();
    await s.advance(10_000);
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
    await s.advance(9999);
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
    await s.advance(1);
    expect(s.deps.stop).toHaveBeenCalledTimes(2);
  });

  it("finish가 reject하면 interrupted로 간다", async () => {
    const s = setup();
    s.deps.finish.mockRejectedValueOnce(new Error("x"));
    await s.record();
    s.h.snap = async () => ({ ...recSnap, failed: true });
    await s.advance(2000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "interrupted", meetingId: "m1" });
  });

  it("finish가 끝난 뒤 3번째 poll에도 end가 null이면 interrupted로 간다", async () => {
    const s = setup();
    await s.record();
    s.h.snap = async () => ({ ...recSnap, failed: true });
    await s.advance(2000); // finish 호출, 아직 settle 전 poll
    await s.advance(4000);
    expect(s.last()?.kind).toBe("pill");
    await s.advance(2000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "interrupted", meetingId: "m1" });
  });

  it("suspend 동안의 스냅숏은 resume 뒤 첫 스냅숏으로 치지 않는다", async () => {
    const s = setup();
    s.md.suspend("sleep");
    s.input(ZOOM);
    s.md.resume("sleep");
    s.md.reevaluate();
    await s.advance(10_000);
    expect(s.deps.show).not.toHaveBeenCalled();
    s.input(ZOOM);
    await s.advance(2000);
    expect(s.last()?.kind).toBe("prompt");
  });

  it("suspend 동안 회의가 끝나도, 새 스냅숏이 와야 카운트다운이 선다", async () => {
    const s = setup();
    await s.record();
    s.md.suspend("sleep");
    s.input();
    s.md.resume("sleep");
    await s.advance(30_000);
    expect(s.deps.stop).not.toHaveBeenCalled();
    s.input();
    await s.advance(10_000);
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
  });

  it("suspend 동안 억제가 만료돼도 카드가 뜨지 않는다", async () => {
    const s = setup();
    s.md.onCard(await s.prompt(), "dismiss");
    s.input();
    await s.advance(30_000);
    s.md.suspend("sleep");
    s.input(ZOOM);
    await s.advance(60_000);
    s.md.resume("sleep");
    await s.advance(10_000);
    expect(s.deps.show).toHaveBeenCalledTimes(1);
  });

  it("timeout 사이에 정상 응답이 오면 연속 횟수를 다시 센다", async () => {
    const s = setup();
    await s.record();
    s.h.snap = async () => "timeout";
    await s.advance(4000);
    s.h.snap = async () => recSnap;
    await s.advance(2000);
    s.h.snap = async () => "timeout";
    await s.advance(4000);
    expect(s.last()?.kind).toBe("pill");
    await s.advance(2000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "lost" });
  });
});

describe("최종 리뷰 수정", () => {
  const timedOut = async () => {
    const s = setup();
    await s.record();
    s.h.snap = async () => "timeout";
    return s;
  };

  it("timeout 3회면 stop을 한 번 부르고, 끝난 뒤에 lost를 보인다", async () => {
    const s = await timedOut();
    let settle!: () => void;
    s.deps.stop.mockImplementationOnce(() => new Promise<undefined>((r) => (settle = () => r(undefined))));
    await s.advance(4000);
    expect(s.deps.stop).not.toHaveBeenCalled();
    await s.advance(2000);
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
    expect(s.last()?.kind).toBe("pill");
    await s.advance(60_000); // 기다리는 동안 다시 묻지도, 다시 멈추지도 않는다
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
    settle();
    await s.advance(0);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "lost", meetingId: null });
  });

  // #189-13: 멈추지 못했는데 "끊겼어요"라고 하면 아직 마이크를 쥐고 있을 수 있는 녹음을 끝났다고 말하는 셈이다.
  it("timeout 뒤 stop이 실패하면 끊겼다고 하지 않고 멈췄는지 모른다고 닫는다", async () => {
    const s = await timedOut();
    s.deps.stop.mockRejectedValueOnce(new Error("x"));
    await s.advance(6000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "stopUnconfirmed", meetingId: null });
  });

  it("중지 버튼의 stop이 진행 중이면 timeout이 겹쳐 부르지 않고 그 끝을 기다린다", async () => {
    const s = setup();
    const t = await s.record();
    let settle!: () => void;
    s.deps.stop.mockImplementationOnce(() => new Promise<undefined>((r) => (settle = () => r(undefined))));
    s.md.onCard(t, "stop");
    s.h.snap = async () => "timeout";
    await s.advance(6000);
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
    expect(s.last()?.kind).toBe("pill");
    settle();
    await s.advance(0);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "lost" });
  });

  it("gone은 stop을 부르지 않는다", async () => {
    const s = setup();
    await s.record();
    s.h.snap = async () => "gone";
    await s.advance(2000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "lost" });
    expect(s.deps.stop).not.toHaveBeenCalled();
  });

  it("system_audio 시작 실패는 억제하지 않아, 끝 카드가 닫힌 뒤 입력이 이어지면 카드가 돌아온다", async () => {
    const s = setup();
    s.h.start = async () => ({ started: false, reason: "system_audio" });
    s.md.onCard(await s.prompt(), "start");
    await s.advance(0);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "startFailed" });
    await s.advance(10_000);
    expect(s.deps.hide).toHaveBeenCalled();
    await s.advance(1999);
    expect(s.deps.show).toHaveBeenCalledTimes(2);
    await s.advance(1);
    expect(s.deps.show).toHaveBeenCalledTimes(3);
    expect(s.last()?.kind).toBe("prompt");
  });

  it.each(["permission", "create_failed", "cancelled"])("%s 시작 실패는 억제한다", async (reason) => {
    const s = setup();
    s.h.start = async () => ({ started: false, reason });
    s.md.onCard(await s.prompt(), "start");
    await s.advance(30_000);
    expect(s.deps.show).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["녹음 중", { ...recSnap, meetingId: "m2" }],
    ["끝남", { ...recSnap, phase: "ended", end: "acked", meetingId: "m2" }],
  ] as const)("다른 회의 id(%s)는 카드 세션의 끝이고 그 세션을 멈추지 않는다", async (_n, snap) => {
    const s = setup();
    await s.record();
    s.input();
    s.h.snap = async () => snap;
    await s.advance(2000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "lost", meetingId: null });
    await s.advance(30_000);
    expect(s.deps.stop).not.toHaveBeenCalled();
  });
});

describe("알약과 경고 카드", () => {
  const warn = { ...recSnap, micSwitched: true };

  it("녹음이 시작되면 알약을 보인다", async () => {
    const s = setup();
    const t = await s.record();
    expect(s.last()).toEqual({ kind: "pill", token: t, startedAt: 1_000, stopRetry: 0 });
  });

  it("경고가 생기면 카드로 펼치고 10초 뒤 알약으로 돌아온다", async () => {
    const s = setup();
    const t = await s.record();
    s.h.snap = async () => warn;
    await s.advance(2000);
    expect(s.last()).toEqual({ kind: "recording", token: t, micOnly: false, micSwitched: true, stalled: false });
    await s.advance(10_000);
    expect(s.last()).toEqual({ kind: "pill", token: t, startedAt: 1_000, stopRetry: 0 });
  });

  it("같은 경고는 다시 펼치지 않는다", async () => {
    const s = setup();
    await s.record();
    s.h.snap = async () => warn;
    await s.advance(2000);
    await s.advance(10_000);
    const calls = s.deps.show.mock.calls.length;
    expect(s.last()?.kind).toBe("pill");
    await s.advance(6000);
    expect(s.deps.show.mock.calls.length).toBe(calls);
  });

  describe("시스템 오디오 정체 (이슈 107 DCS-6)", () => {
    const stalled = { ...recSnap, systemAudioStalled: true };

    it("정체가 시작되면 카드를 펼치고 10초 뒤 알약으로 돌아온다", async () => {
      const s = setup();
      const t = await s.record();
      s.h.snap = async () => stalled;
      await s.advance(2000);
      expect(s.last()).toEqual({ kind: "recording", token: t, micOnly: false, micSwitched: false, stalled: true });
      await s.advance(10_000);
      expect(s.last()).toEqual({ kind: "pill", token: t, startedAt: 1_000, stopRetry: 0 });
    });

    it("펼친 동안 회복하면 정체 표시를 지운다", async () => {
      const s = setup();
      const t = await s.record();
      s.h.snap = async () => stalled;
      await s.advance(2000);
      s.h.snap = async () => recSnap;
      await s.advance(2000);
      expect(s.last()).toEqual({ kind: "recording", token: t, micOnly: false, micSwitched: false, stalled: false });
    });

    it("접힌 뒤 회복하면 아무것도 다시 그리지 않고, 다음 정체는 다시 펼친다", async () => {
      const s = setup();
      const t = await s.record();
      s.h.snap = async () => stalled;
      await s.advance(2000);
      await s.advance(10_000);
      const calls = s.deps.show.mock.calls.length;
      s.h.snap = async () => recSnap;
      await s.advance(2000);
      expect(s.deps.show.mock.calls.length).toBe(calls);
      s.h.snap = async () => stalled;
      await s.advance(2000);
      expect(s.last()).toEqual({ kind: "recording", token: t, micOnly: false, micSwitched: false, stalled: true });
    });

    it("끊김(lost)이 정체보다 앞선다", async () => {
      const s = setup();
      const t = await s.record();
      s.h.snap = async () => stalled;
      await s.advance(2000);
      s.h.snap = async () => ({ ...stalled, systemAudioLost: true });
      await s.advance(2000);
      expect(s.last()).toEqual({ kind: "recording", token: t, micOnly: true, micSwitched: false, stalled: false });
    });

    it("필드가 없는 스냅숏(옛 화면)은 정체가 아니다", async () => {
      const s = setup();
      const t = await s.record();
      const { systemAudioStalled: _, ...old } = recSnap;
      s.h.snap = async () => old as RecordingSnapshot;
      await s.advance(2000);
      expect(s.last()).toEqual({ kind: "pill", token: t, startedAt: 1_000, stopRetry: 0 });
    });
  });

  it("펼친 동안 두 번째 경고가 오면 카드를 바꾸고 10초를 다시 잰다", async () => {
    const s = setup();
    const t = await s.record();
    s.h.snap = async () => warn;
    await s.advance(2000);
    await s.advance(6000); // 경고 후 6초
    s.h.snap = async () => ({ ...warn, systemAudioLost: true });
    await s.advance(2000); // 두 번째 경고, 타이머 재시작
    expect(s.last()).toEqual({ kind: "recording", token: t, micOnly: true, micSwitched: true, stalled: false });
    await s.advance(6000);
    expect(s.last()?.kind).toBe("recording");
    await s.advance(4000);
    expect(s.last()?.kind).toBe("pill");
  });

  it("경고 카드 중 녹음이 끝나면 복귀 타이머가 끝 카드를 덮지 않는다", async () => {
    const s = setup();
    await s.record();
    s.h.snap = async () => warn;
    await s.advance(2000);
    s.h.snap = async () => ({ ...warn, phase: "ended", end: "acked" });
    await s.advance(2000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "done" });
    await s.advance(9_000);
    expect(s.last()?.kind).not.toBe("pill");
  });

  describe("중지 실패", () => {
    it("알약을 다시 보내 잠긴 중지를 푼다", async () => {
      const s = setup();
      const t = await s.record();
      s.deps.stop.mockRejectedValueOnce(new Error("x"));
      s.md.onCard(t, "stop");
      await s.advance(0);
      expect(s.last()).toEqual({ kind: "pill", token: t, startedAt: 1_000, stopRetry: 1 });
      s.md.onCard(t, "stop");
      expect(s.deps.stop).toHaveBeenCalledTimes(2);
      expect(s.deps.log).toHaveBeenCalledTimes(1);
    });

    it("경고 카드가 떠 있으면 그 카드를 다시 보내고 복귀 시각은 그대로다", async () => {
      const s = setup();
      const t = await s.record();
      s.h.snap = async () => warn;
      await s.advance(2000);
      const card = s.last();
      expect(card?.kind).toBe("recording");
      const shown = s.deps.show.mock.calls.length;
      s.deps.stop.mockRejectedValueOnce(new Error("x"));
      s.md.onCard(t, "stop");
      await s.advance(0);
      expect(s.deps.show.mock.calls.length).toBe(shown + 1);
      expect(s.last()).toEqual(card);
      await s.advance(10_000);
      expect(s.last()).toEqual({ kind: "pill", token: t, startedAt: 1_000, stopRetry: 1 });
    });

    it("자동 종료의 실패도 푼다 — 사람이 누른 중지가 그 실패를 기다리고 있을 수 있다", async () => {
      const s = setup();
      const t = await s.record();
      let fail!: (e: Error) => void;
      s.deps.stop.mockImplementationOnce(() => new Promise<undefined>((_, reject) => (fail = reject)));
      s.input();
      await s.advance(10_000);
      s.md.onCard(t, "stop"); // 진행 중인 stop에 얹힌다
      expect(s.deps.stop).toHaveBeenCalledTimes(1);
      fail(new Error("x"));
      await s.advance(0);
      expect(s.last()).toEqual({ kind: "pill", token: t, startedAt: 1_000, stopRetry: 1 });
      // 입력이 꺼져 있으면 카운트다운은 전처럼 다시 선다.
      await s.advance(10_000);
      expect(s.deps.stop).toHaveBeenCalledTimes(2);
    });

    it("끝 카드로 넘어간 뒤의 실패는 아무것도 다시 보내지 않는다", async () => {
      const s = setup();
      const t = await s.record();
      let fail!: (e: Error) => void;
      s.deps.stop.mockImplementationOnce(() => new Promise<undefined>((_, reject) => (fail = reject)));
      s.md.onCard(t, "stop");
      s.h.snap = async () => ({ ...recSnap, phase: "ended", end: "acked" });
      await s.advance(2000);
      const shown = s.deps.show.mock.calls.length;
      fail(new Error("x"));
      await s.advance(0);
      expect(s.deps.show.mock.calls.length).toBe(shown);
    });

    it("abandon의 stop이 실패해도 알약을 다시 보내지 않고 stopUnconfirmed로 닫는다", async () => {
      const s = setup();
      await s.record();
      s.h.snap = async () => "timeout";
      let fail!: (e: Error) => void;
      s.deps.stop.mockImplementationOnce(() => new Promise<undefined>((_, reject) => (fail = reject)));
      await s.advance(6000);
      const shown = s.deps.show.mock.calls.length;
      fail(new Error("x"));
      await s.advance(0);
      expect(s.deps.show.mock.calls.length).toBe(shown + 1);
      expect(s.last()).toMatchObject({ kind: "finished", variant: "stopUnconfirmed" });
    });
  });

  it("abandon은 경고 카드의 복귀 타이머를 걷는다", async () => {
    const s = setup();
    await s.record();
    s.h.snap = async () => warn;
    await s.advance(2000);
    s.h.snap = async () => "timeout";
    s.deps.stop.mockImplementationOnce(() => new Promise(() => undefined));
    await s.advance(6000);
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
    expect(s.timers.filter((t) => t.live && t.ms === 10_000)).toEqual([]);
  });

  it("dispose는 경고 카드의 복귀 타이머를 걷는다", async () => {
    const s = setup();
    await s.record();
    s.h.snap = async () => warn;
    await s.advance(2000);
    expect(s.timers.filter((t) => t.live && t.ms === 10_000)).toHaveLength(1);
    s.md.dispose();
    expect(s.timers.filter((t) => t.live && t.ms === 10_000)).toEqual([]);
  });

  it("recording의 open은 회의를 열고 알약을 유지한다", async () => {
    const s = setup();
    const t = await s.record();
    s.md.onCard(t, "open");
    expect(s.deps.open).toHaveBeenCalledWith("m1");
    expect(s.last()?.kind).toBe("pill");
    expect(s.deps.hide).not.toHaveBeenCalled();
  });

  it("meetingId가 없으면 open은 로그만 남긴다", async () => {
    const s = setup();
    s.h.start = async () => ({ started: true });
    const t = await s.prompt();
    s.md.onCard(t, "start");
    await s.advance(0);
    s.md.onCard(s.last()!.token, "open");
    expect(s.deps.open).not.toHaveBeenCalled();
    expect(s.deps.log).toHaveBeenCalled();
  });
});

describe("dispose", () => {
  it("이후 입력과 타이머는 아무것도 하지 않는다", async () => {
    const s = setup();
    s.input(ZOOM);
    s.md.dispose();
    await s.advance(10_000);
    expect(s.deps.show).not.toHaveBeenCalled();
  });
});

// #189-22: abandon의 stop이 실패하면 렌더러는 아직 녹음 중일 수 있다. 경고만 남기고 감시를 놓으면 알약도 자동 정지도
// 없는 녹음이 남는다 — 간격을 늘려 가며 계속 묻고(stop은 다시 보내지 않는다), 같은 회의가 아직 녹음 중이면 되살린다.
describe("stop을 확인하지 못한 뒤 (#189-22)", () => {
  const unconfirmed = async () => {
    const s = setup();
    await s.record();
    s.h.snap = async () => "timeout";
    s.deps.stop.mockRejectedValueOnce(new Error("x"));
    await s.advance(6000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "stopUnconfirmed" });
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
    return s;
  };

  it("같은 회의가 아직 녹음 중이면 알약과 자동 정지를 되살린다", async () => {
    const s = await unconfirmed();
    s.h.snap = async () => recSnap;
    await s.advance(60_000);
    expect(s.last()?.kind).toBe("pill");
    s.input(); // 회의 앱이 마이크를 놓았다
    await s.advance(10_000);
    expect(s.deps.stop).toHaveBeenCalledTimes(2);
  });

  it("되살린 알약의 중지 버튼이 stop을 다시 건다 — 낡은 진행 중 표시가 남지 않는다", async () => {
    const s = await unconfirmed();
    s.h.snap = async () => recSnap;
    await s.advance(60_000);
    const pill = s.last();
    expect(pill?.kind).toBe("pill");
    s.md.onCard(pill!.token, "stop");
    await s.advance(0);
    expect(s.deps.stop).toHaveBeenCalledTimes(2);
  });

  it("답이 없는 동안 stop을 다시 보내지 않고, 묻는 간격을 늘린다(최대 60초)", async () => {
    const s = await unconfirmed();
    const before = s.h.snapshotCalls;
    await s.advance(10 * 60_000);
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
    expect(s.h.snapshotCalls - before).toBeGreaterThan(0);
    expect(s.h.snapshotCalls - before).toBeLessThanOrEqual(16);
    // 상한에 닿은 뒤에도 60초마다 묻는다 — 녹음이 이어지는데 감시가 점점 멀어지면 안 된다.
    const capped = s.h.snapshotCalls;
    await s.advance(120_000);
    expect(s.h.snapshotCalls - capped).toBeGreaterThanOrEqual(2);
  });

  it("끝 카드가 닫힌 뒤에도 계속 지켜본다", async () => {
    const s = await unconfirmed();
    await s.advance(10_000);
    expect(s.deps.hide).toHaveBeenCalled();
    s.h.snap = async () => recSnap;
    await s.advance(60_000);
    expect(s.last()?.kind).toBe("pill");
  });

  // codex 리뷰: 멈추는 중인 녹음을 되살리면 자동 정지가 이미 멈추는 세션에 stop을 다시 건다.
  it("같은 회의가 멈추는 중이면 되살리지 않고 끝을 기다린다", async () => {
    const s = await unconfirmed();
    s.input(); // 마이크를 놓았다 — 되살렸다면 자동 정지가 섰을 것이다
    s.h.snap = async () => ({ ...recSnap, phase: "stopping" });
    await s.advance(60_000);
    expect(s.last()?.kind).not.toBe("pill");
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
    s.h.snap = async () => ({ ...recSnap, phase: "ended", end: "acked" });
    await s.advance(60_000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "done", meetingId: "m1" });
    expect(s.deps.stop).toHaveBeenCalledTimes(1);
  });

  it("녹음이 끝나 있으면 평소처럼 끝 카드로 간다", async () => {
    const s = await unconfirmed();
    s.h.snap = async () => ({ ...recSnap, phase: "ended", end: "acked" });
    await s.advance(60_000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "done", meetingId: "m1" });
  });

  it("렌더러가 사라졌거나 다른 회의면 끊겼다고 닫는다", async () => {
    const gone = await unconfirmed();
    gone.h.snap = async () => "gone";
    await gone.advance(60_000);
    expect(gone.last()).toMatchObject({ kind: "finished", variant: "lost" });

    const other = await unconfirmed();
    other.h.snap = async () => ({ ...recSnap, meetingId: "m2" });
    await other.advance(60_000);
    expect(other.last()).toMatchObject({ kind: "finished", variant: "lost" });
  });

  it("잠든 동안은 묻지 않고, 깨어나면 다시 묻는다", async () => {
    const s = await unconfirmed();
    s.md.suspend("sleep");
    const before = s.h.snapshotCalls;
    await s.advance(10 * 60_000);
    expect(s.h.snapshotCalls).toBe(before);
    s.md.resume("sleep");
    s.h.snap = async () => recSnap;
    await s.advance(60_000);
    expect(s.last()?.kind).toBe("pill");
  });

  // codex 리뷰: abandon이 세대를 올려 진행 중이던 finish의 결과가 버려지면, 되살린 뒤 failed·end 없음 스냅숏이 마감도
  // 끝 카드도 못 가 알약이 영영 남는다.
  it("abandon 전에 걸린 finish의 결과를 되살린 뒤에도 쓴다", async () => {
    const s = setup();
    await s.record();
    const failedSnap: RecordingSnapshot = { ...recSnap, failed: true };
    let settle!: () => void;
    s.deps.finish.mockImplementationOnce(() => new Promise<undefined>((r) => (settle = () => r(undefined))));
    s.h.snap = async () => failedSnap;
    await s.advance(2000);
    expect(s.deps.finish).toHaveBeenCalledTimes(1);
    s.h.snap = async () => "timeout";
    s.deps.stop.mockRejectedValueOnce(new Error("x"));
    await s.advance(6000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "stopUnconfirmed" });
    settle();
    s.h.snap = async () => failedSnap;
    await s.advance(5 * 60_000);
    expect(s.last()).toMatchObject({ kind: "finished", variant: "interrupted", meetingId: "m1" });
  });

  it("dispose 뒤에는 묻지 않는다", async () => {
    const s = await unconfirmed();
    s.md.dispose();
    const before = s.h.snapshotCalls;
    await s.advance(10 * 60_000);
    expect(s.h.snapshotCalls).toBe(before);
  });
});
