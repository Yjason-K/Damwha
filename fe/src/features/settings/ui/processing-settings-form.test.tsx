import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";

import { apiClient } from "@/shared/api/client";
import type { Capabilities, ProcessingConfig } from "../api/types";
import { ProcessingSettingsForm } from "./processing-settings-form";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const CONFIG: ProcessingConfig = {
  preset: "standard",
  preset_revision: "2026-08-12.3",
  language: "ko",
  whisper_model: "large-v3-turbo",
  devices: { diarization: "gpu", stt: "gpu" },
  summary_model: "mlx-community/Qwen3.5-9B-8bit",
  summary_language: "transcript",
};

const PRESET_LIGHT_RESOLVED: ProcessingConfig = {
  preset: "light",
  preset_revision: "2026-08-12.3",
  language: "ko",
  whisper_model: "small",
  devices: { diarization: "gpu", stt: "cpu" },
  summary_model: "mlx-community/Qwen3.5-4B-8bit",
  summary_language: "transcript",
};

const CAPS: Capabilities = {
  platform: "darwin",
  arch: "arm64",
  chip: "Apple M2 Pro",
  memory_gb: 32,
  gpu_eligible: true,
  recommended_preset: "standard",
};

function mockApi(config = CONFIG, caps = CAPS) {
  vi.spyOn(apiClient, "get").mockImplementation(async (url) => {
    if (url === "/settings/processing") return { data: config } as never;
    if (url === "/system/capabilities") return { data: caps } as never;
    throw new Error(`unexpected GET ${url}`);
  });
}

function renderForm(
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return render(
    <QueryClientProvider client={qc}>
      <ProcessingSettingsForm />
    </QueryClientProvider>,
  );
}

test("현재 프리셋이 선택되고 추천 프리셋에 권장 배지가 붙는다", async () => {
  mockApi();
  renderForm();
  const standard = await screen.findByRole("radio", { name: /표준/ });
  expect(standard.getAttribute("aria-checked")).toBe("true");
  expect(screen.getByText("권장")).toBeTruthy();
});

test("고급에서 모델을 바꾸면 custom으로 전환되고 저장 시 전 필드를 보낸다", async () => {
  mockApi();
  const put = vi
    .spyOn(apiClient, "put")
    .mockResolvedValue({ data: { ...CONFIG, preset: "custom" } } as never);
  renderForm();
  await screen.findByRole("radio", { name: /표준/ });

  fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));
  // 전사(STT) GPU 스위치를 끈다 → custom 전환
  fireEvent.click(screen.getByRole("switch", { name: /전사.*GPU/ }));
  fireEvent.click(screen.getByRole("button", { name: "저장" }));

  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(put).toHaveBeenCalledWith("/settings/processing", {
    preset: "custom",
    language: "ko",
    whisper_model: "large-v3-turbo",
    devices: { diarization: "gpu", stt: "cpu" },
    summary_model: "mlx-community/Qwen3.5-9B-8bit",
    summary_language: "transcript",
  });
});

test("이름 프리셋 저장은 이름+언어+요약 언어만 보낸다", async () => {
  mockApi();
  const put = vi
    .spyOn(apiClient, "put")
    .mockResolvedValue({ data: CONFIG } as never);
  renderForm();
  fireEvent.click(await screen.findByRole("radio", { name: /가볍게/ }));
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith("/settings/processing", {
      preset: "light",
      language: "ko",
      summary_language: "transcript",
    }),
  );
});

test("worker 실측이 추정과 다르면 설정을 다시 열 때 폼이 따라간다", async () => {
  // API는 worker 보고 전에 추정값을 주고, 30초 캐시가 지나야 실측으로 넘어간다.
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockApi();
    const first = renderForm(qc);
    await waitFor(() =>
      expect(
        screen.getByRole("radio", { name: /표준/ }).hasAttribute("disabled"),
      ).toBe(false),
    );
    first.unmount();

    mockApi(CONFIG, { ...CAPS, gpu_eligible: false, recommended_preset: null });
    vi.setSystemTime(Date.now() + 31_000);
    renderForm(qc);

    await waitFor(() =>
      expect(
        screen.getByRole("radio", { name: /표준/ }).hasAttribute("disabled"),
      ).toBe(true),
    );
  } finally {
    vi.useRealTimers();
  }
});

test("gpu_eligible=false: 프리셋 카드 비활성 + 경고, gpu→cpu 끄기는 허용", async () => {
  // 현재 값이 gpu/gpu인 custom 설정 — 비지원 환경에서도 CPU로 끌 수 있어야 함
  mockApi(
    { ...CONFIG, preset: "custom", preset_revision: null },
    {
      ...CAPS,
      platform: "linux",
      arch: "x64",
      gpu_eligible: false,
      recommended_preset: null,
    },
  );
  renderForm();
  const standard = await screen.findByRole("radio", { name: /표준/ });
  // 모든 프리셋 카드 비활성 (전 프리셋이 diar gpu 포함 → 저장 시 400 예방)
  expect((standard as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/지원하지 않는 환경/)).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));
  for (const name of ["화자 분리 GPU 사용", "전사 GPU 사용"]) {
    const sw = () => screen.getByRole("switch", { name }) as HTMLInputElement;
    // 현재 gpu → 끄기 허용 (비대칭 규칙)
    expect(sw().disabled).toBe(false);
    fireEvent.click(sw());
    // cpu가 된 뒤에는 다시 켜기 차단
    expect(sw().checked).toBe(false);
    expect(sw().disabled).toBe(true);
  }
});

test("capabilities 로딩 전에는 프리셋 카드가 비활성이다 (보수적 기본값)", async () => {
  // capabilities만 pending으로 유지
  vi.spyOn(apiClient, "get").mockImplementation(async (url) => {
    if (url === "/settings/processing") return { data: CONFIG } as never;
    return new Promise(() => {}) as never; // capabilities 영구 pending
  });
  renderForm();
  const standard = await screen.findByRole("radio", { name: /표준/ });
  expect((standard as HTMLButtonElement).disabled).toBe(true);
});

test.each(["gpu", "cpu"] as const)(
  "capabilities 로딩 전에는 GPU 스위치도 잠긴다 — 현재 %s (켜기·끄기 둘 다)",
  async (device) => {
    vi.spyOn(apiClient, "get").mockImplementation(async (url) => {
      if (url === "/settings/processing")
        return { data: customConfig(device) } as never;
      return new Promise(() => {}) as never; // capabilities 영구 pending
    });
    renderForm();
    fireEvent.click(await screen.findByRole("button", { name: /고급 설정/ }));
    expectGpuSwitchesLocked(device);
  },
);

test.each(["gpu", "cpu"] as const)(
  "capabilities 조회가 실패해도 GPU 프리셋과 스위치는 잠긴 채다 — 현재 %s",
  async (device) => {
    vi.spyOn(apiClient, "get").mockImplementation(async (url) => {
      if (url === "/settings/processing")
        return { data: customConfig(device) } as never;
      throw new Error("capabilities down");
    });
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    renderForm(qc);
    const standard = await screen.findByRole("radio", { name: /표준/ });
    fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));
    await waitFor(() =>
      expect(qc.getQueryState(["capabilities"])?.status).toBe("error"),
    );
    expect((standard as HTMLButtonElement).disabled).toBe(true);
    expectGpuSwitchesLocked(device);
  },
);

function customConfig(device: "gpu" | "cpu"): ProcessingConfig {
  return {
    ...CONFIG,
    preset: "custom",
    preset_revision: null,
    devices: { diarization: device, stt: device },
  };
}

/** 두 GPU 스위치가 각자 같은 잠금 규칙을 쓰는지 — 켜기도, 이미 gpu인 값을 끄는 것도 막는다. */
function expectGpuSwitchesLocked(device: "gpu" | "cpu") {
  for (const name of ["화자 분리 GPU 사용", "전사 GPU 사용"]) {
    const sw = screen.getByRole("switch", { name }) as HTMLInputElement;
    expect(sw.checked).toBe(device === "gpu");
    expect(sw.disabled).toBe(true);
  }
}

test("고급에서 요약 모델을 바꾸면 custom으로 전환된다", async () => {
  mockApi();
  renderForm();
  await screen.findByRole("radio", { name: /표준/ });
  fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));
  // Radix Select는 jsdom에서 pointer 이벤트를 못 받아 mousedown으로 열리지
  // 않는다. 트리거에 포커스 후 ArrowDown(키보드)으로 열고 옵션을 클릭한다.
  const trigger = screen.getByLabelText("요약 모델");
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: /27B/ }));
  expect(
    screen
      .getByRole("radio", { name: /사용자 지정/ })
      .getAttribute("aria-checked"),
  ).toBe("true");
});

test("전사 언어를 바꾸면 custom으로 전환되고 저장 시 그 언어를 보낸다", async () => {
  mockApi();
  const put = vi
    .spyOn(apiClient, "put")
    .mockResolvedValue({ data: { ...CONFIG, preset: "custom" } } as never);
  renderForm();
  await screen.findByRole("radio", { name: /표준/ });

  fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));
  const trigger = screen.getByLabelText("전사 언어");
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: /영어/ }));

  expect(
    screen
      .getByRole("radio", { name: /사용자 지정/ })
      .getAttribute("aria-checked"),
  ).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith("/settings/processing", {
      preset: "custom",
      language: "en",
      whisper_model: "large-v3-turbo",
      devices: { diarization: "gpu", stt: "gpu" },
      summary_model: "mlx-community/Qwen3.5-9B-8bit",
      summary_language: "transcript",
    }),
  );
});

test("카탈로그 밖 언어가 저장돼 있으면 그 값을 목록에 얹어 보여준다", async () => {
  // 읽기는 관대하다 — 카탈로그 도입 전 저장된 행(자유값)이
  // 셀렉트에서 빈칸으로 보이면 저장 한 번에 조용히 다른 언어로 바뀐다.
  mockApi({
    ...CONFIG,
    preset: "custom",
    preset_revision: null,
    language: "fr",
  });
  renderForm();
  await screen.findByRole("radio", { name: /표준/ });
  fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));
  expect(screen.getByLabelText("전사 언어").textContent).toContain("fr");
});

test("카탈로그 밖 언어인 채로는 저장을 막고 이유를 알려준다", async () => {
  // 서버 PUT은 카탈로그로 조여 있다 — 그대로 보내면 필드도 허용값도 안 알려주는
  // zod union 400만 돌아온다. 버튼에서 미리 막는다.
  mockApi({
    ...CONFIG,
    preset: "custom",
    preset_revision: null,
    language: "fr",
  });
  renderForm();
  await screen.findByRole("radio", { name: /표준/ });
  expect(
    (screen.getByRole("button", { name: "저장" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(screen.getByText(/목록에서 언어를 골라/)).toBeTruthy();
});

function mockApiWithModels(models: unknown[], freeBytes: number | null) {
  vi.spyOn(apiClient, "get").mockImplementation(async (url) => {
    if (url === "/settings/processing") return { data: CONFIG } as never;
    if (url === "/system/capabilities") return { data: CAPS } as never;
    if (url === "/models")
      return {
        data: {
          scannedAt: "t",
          totalBytes: 1,
          pending: false,
          models,
          freeBytes,
        },
      } as never;
    throw new Error(`unexpected GET ${url}`);
  });
}

const M = (over: Record<string, unknown>) => ({
  role: "stt",
  name: "large-v3-turbo",
  backend: "mlx",
  repoId: "r",
  inUseFor: [],
  installed: "yes",
  sizeBytes: 1,
  approxBytes: null,
  downloading: null,
  deletable: false,
  job: null,
  ...over,
});

test("프리셋 카드는 요약 모델을 짧은 이름으로 보인다 (저장소 이름을 드러내지 않는다)", async () => {
  mockApi();
  renderForm();
  const standard = await screen.findByRole("radio", { name: /표준/ });
  expect(standard.textContent).toContain("요약 qwen3.5 9B");
  expect(standard.textContent).not.toContain("mlx-community");
});

test("프리셋 카드는 받아야 할 용량과, 남은 용량보다 크면 그 사실을 보인다", async () => {
  mockApiWithModels(
    [
      M({}),
      M({
        role: "summary",
        name: "mlx-community/Qwen3.5-9B-8bit",
        backend: null,
      }),
      M({
        name: "large-v3",
        installed: "no",
        sizeBytes: null,
        approxBytes: 3_083_522_487,
      }),
      M({
        role: "summary",
        name: "mlx-community/Qwen3.5-27B-8bit",
        backend: null,
        installed: "no",
        sizeBytes: null,
        approxBytes: 29_528_168_817,
      }),
    ],
    15_000_000_000,
  );
  renderForm();
  const quality = await screen.findByRole("radio", { name: /고품질/ });
  await waitFor(() =>
    expect(quality.textContent).toContain("받을 모델 약 32.6 GB"),
  );
  expect(quality.textContent).toContain("남은 용량(15.0 GB)보다 커요");
  const standard = screen.getByRole("radio", { name: /표준/ });
  expect(standard.textContent).toContain("받을 모델 없음");
});

test("다운로드 안내는 아래 모델 섹션에서 미리 받을 수 있다고 말한다", async () => {
  mockApi();
  renderForm();
  await screen.findByRole("radio", { name: /표준/ });
  expect(
    screen.getByText(/아래 ‘모델’에서 미리 받아 둘 수 있어요/),
  ).toBeTruthy();
});

test("프리셋 카드는 전사·요약 모델을 보이고, 장치는 GPU가 아닌 것만 적는다", async () => {
  mockApi();
  renderForm();
  const standard = await screen.findByRole("radio", { name: /표준/ });
  expect(standard.textContent).toContain("전사 large-v3-turbo");
  expect(standard.textContent).toContain("요약 qwen3.5 9B");
  expect(standard.textContent).not.toContain("GPU");
  const light = screen.getByRole("radio", { name: /가볍게/ });
  expect(light.textContent).toContain("전사는 CPU로 처리해요");
});

test("바뀐 것이 없으면 저장이 꺼져 있고, 바꾸면 켜지며 저장하지 않은 변경을 알린다", async () => {
  mockApi();
  const put = vi
    .spyOn(apiClient, "put")
    .mockResolvedValue({ data: PRESET_LIGHT_RESOLVED } as never);
  renderForm();
  const save = () =>
    screen.getByRole("button", { name: "저장" }) as HTMLButtonElement;
  await screen.findByRole("radio", { name: /표준/ });
  expect(save().disabled).toBe(true);
  expect(screen.queryByText("저장하지 않은 변경이 있어요")).toBeNull();

  fireEvent.click(screen.getByRole("radio", { name: /가볍게/ }));
  expect(save().disabled).toBe(false);
  expect(screen.getByText("저장하지 않은 변경이 있어요")).toBeTruthy();

  // 원래 프리셋으로 되돌리면 다시 변경 없음
  fireEvent.click(screen.getByRole("radio", { name: /표준/ }));
  expect(save().disabled).toBe(true);

  fireEvent.click(screen.getByRole("radio", { name: /가볍게/ }));
  fireEvent.click(save());
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(save().disabled).toBe(true));
  expect(screen.queryByText("저장하지 않은 변경이 있어요")).toBeNull();
});

test("고급 설정의 모델 라벨은 화면 용어만 쓴다", async () => {
  mockApi();
  renderForm();
  await screen.findByRole("radio", { name: /표준/ });
  fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));
  expect(screen.getByText("전사 모델")).toBeTruthy();
  expect(screen.getByText("요약 모델")).toBeTruthy();
  expect(screen.queryByText(/Whisper|LLM/)).toBeNull();
});

test("사용자 지정도 카드로 선택된 채 보이고, 지금 값(모델·CPU 단계)을 적는다", async () => {
  mockApi({
    ...CONFIG,
    preset: "custom",
    preset_revision: null,
    whisper_model: "large-v3-turbo",
    devices: { diarization: "gpu", stt: "cpu" },
    summary_model: "mlx-community/Qwen3.5-4B-8bit",
  });
  renderForm();
  const custom = await screen.findByRole("radio", { name: /사용자 지정/ });
  expect(custom.getAttribute("aria-checked")).toBe("true");
  expect(custom.textContent).toContain("전사 large-v3-turbo");
  expect(custom.textContent).toContain("요약 qwen3.5 4B");
  expect(custom.textContent).toContain("전사는 CPU로 처리해요");
  for (const name of [/가볍게/, /표준/, /고품질/]) {
    expect(
      screen.getByRole("radio", { name }).getAttribute("aria-checked"),
    ).toBe("false");
  }
});

test("사용자 지정 카드를 누르면 지금 값 그대로 사용자 지정이 되고 고급 설정이 펼쳐진다", async () => {
  mockApi();
  renderForm();
  fireEvent.click(await screen.findByRole("radio", { name: /사용자 지정/ }));
  expect(
    screen
      .getByRole("radio", { name: /사용자 지정/ })
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(screen.getByLabelText("전사 모델")).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "저장" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
});

test("이 설정으로 쓰는 모델은 저장 전에도 고른 프리셋을 따라간다", async () => {
  mockApiWithModels(
    [
      M({ inUseFor: ["stt"] }),
      M({
        role: "summary",
        name: "mlx-community/Qwen3.5-9B-8bit",
        backend: null,
        inUseFor: ["summary"],
      }),
      M({
        name: "large-v3",
        installed: "no",
        sizeBytes: null,
        approxBytes: 3_083_522_487,
      }),
      M({
        role: "summary",
        name: "mlx-community/Qwen3.5-27B-8bit",
        backend: null,
        installed: "no",
        sizeBytes: null,
        approxBytes: 29_528_168_817,
      }),
    ],
    null,
  );
  renderForm();
  const box = await screen.findByRole("region", {
    name: "이 설정으로 쓰는 모델",
  });
  expect(box.textContent).toContain("qwen3.5 9B");
  fireEvent.click(screen.getByRole("radio", { name: /고품질/ }));
  const after = screen.getByRole("region", { name: "이 설정으로 쓰는 모델" });
  expect(after.textContent).toContain("large-v3 · GPU");
  expect(after.textContent).toContain("qwen3.5 27B");
  expect(after.textContent).not.toContain("qwen3.5 9B");
});

test("요약 언어는 프리셋과 무관하다 — 바꿔도 프리셋이 유지되고, 저장하면 함께 보낸다", async () => {
  mockApi();
  const put = vi.spyOn(apiClient, "put").mockResolvedValue({
    data: { ...CONFIG, summary_language: "en" },
  } as never);
  renderForm();
  await screen.findByRole("radio", { name: /표준/ });

  const trigger = screen.getByLabelText("요약 언어");
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "영어" }));

  expect(
    screen.getByRole("radio", { name: /표준/ }).getAttribute("aria-checked"),
  ).toBe("true");
  expect(screen.getByText("저장하지 않은 변경이 있어요")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith("/settings/processing", {
      preset: "standard",
      language: "ko",
      summary_language: "en",
    }),
  );
});

test("요약 언어 아래에 이미 만든 요약은 바뀌지 않는다고 알린다", async () => {
  mockApi();
  renderForm();
  expect(
    await screen.findByText(/이미 만든 요약은 바뀌지 않아요/),
  ).toBeTruthy();
});

test("프리셋을 바꿔도 고른 요약 언어는 남는다", async () => {
  mockApi({ ...CONFIG, summary_language: "ko" });
  const put = vi
    .spyOn(apiClient, "put")
    .mockResolvedValue({ data: CONFIG } as never);
  renderForm();
  fireEvent.click(await screen.findByRole("radio", { name: /가볍게/ }));
  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith("/settings/processing", {
      preset: "light",
      language: "ko",
      summary_language: "ko",
    }),
  );
});

function mockSettingsGet(shouldFail: () => boolean) {
  vi.spyOn(apiClient, "get").mockImplementation(async (url) => {
    if (url === "/settings/processing") {
      if (shouldFail()) throw new Error("network down");
      return { data: CONFIG } as never;
    }
    if (url === "/system/capabilities") return { data: CAPS } as never;
    throw new Error(`unexpected GET ${url}`);
  });
}

test("최초 조회가 실패하면 로딩이 아니라 오류를 보이고, 다시 시도에 성공하면 폼을 보인다", async () => {
  let fail = true;
  mockSettingsGet(() => fail);
  renderForm();

  expect(await screen.findByText("설정을 불러오지 못했어요.")).toBeTruthy();
  expect(screen.queryByText("설정을 불러오는 중…")).toBeNull();

  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
  expect(await screen.findByRole("radio", { name: /표준/ })).toBeTruthy();
  expect(screen.queryByText("설정을 불러오지 못했어요.")).toBeNull();
});

test("편집 중인 폼은 배경 재조회가 실패해도 그대로 남는다", async () => {
  let fail = false;
  mockSettingsGet(() => fail);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ProcessingSettingsForm />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("radio", { name: /가볍게/ }));
  expect(screen.getByText("저장하지 않은 변경이 있어요")).toBeTruthy();

  fail = true;
  await qc.refetchQueries({ queryKey: ["processing-settings"] });
  await waitFor(() =>
    expect(qc.getQueryState(["processing-settings"])?.status).toBe("error"),
  );

  expect(
    screen.getByRole("radio", { name: /가볍게/ }).getAttribute("aria-checked"),
  ).toBe("true");
  expect(screen.getByText("저장하지 않은 변경이 있어요")).toBeTruthy();
});

// ── Cohere Transcribe 2는 GPU에서만 돈다 (#186) ───────────────────────

async function pickSttModel(name: RegExp) {
  // Radix Select는 jsdom에서 mousedown으로 열리지 않는다 — 포커스 후 ArrowDown.
  const trigger = screen.getByLabelText("전사 모델");
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name }));
}

test("전사 GPU가 꺼진 채 Cohere를 고르면 스위치가 켜진 채 잠기고 gpu로 저장한다", async () => {
  mockApi(customConfig("cpu"));
  const put = vi
    .spyOn(apiClient, "put")
    .mockResolvedValue({ data: customConfig("gpu") } as never);
  renderForm();
  await screen.findByRole("radio", { name: /사용자 지정/ });
  fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));

  await pickSttModel(/Cohere Transcribe 2/);

  const stt = screen.getByRole("switch", { name: "전사 GPU 사용" }) as HTMLInputElement;
  expect(stt.checked).toBe(true);
  expect(stt.disabled).toBe(true);
  expect(stt.title).toBe("이 모델은 GPU에서만 돌아요");

  fireEvent.click(screen.getByRole("button", { name: "저장" }));
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
  expect(put.mock.calls[0][1]).toMatchObject({
    preset: "custom",
    whisper_model: "cohere-transcribe-2",
    devices: { diarization: "cpu", stt: "gpu" },
  });
});

test("Cohere에서 다른 모델로 바꾸면 전사 GPU 스위치가 풀리고 값은 gpu 그대로다", async () => {
  mockApi({ ...customConfig("gpu"), whisper_model: "cohere-transcribe-2" });
  renderForm();
  await screen.findByRole("radio", { name: /사용자 지정/ });
  fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));
  const stt = () => screen.getByRole("switch", { name: "전사 GPU 사용" }) as HTMLInputElement;
  expect(stt().disabled).toBe(true);

  await pickSttModel(/large-v3-turbo/);

  expect(stt().disabled).toBe(false);
  expect(stt().checked).toBe(true);
});

test("GPU를 쓸 수 없는 기기에서는 Cohere 항목을 고를 수 없다", async () => {
  mockApi(customConfig("cpu"), { ...CAPS, gpu_eligible: false, recommended_preset: null });
  renderForm();
  await screen.findByRole("radio", { name: /사용자 지정/ });
  fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));
  const trigger = screen.getByLabelText("전사 모델");
  trigger.focus();
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  const option = await screen.findByRole("option", { name: /Cohere Transcribe 2/ });
  expect(option.getAttribute("aria-disabled")).toBe("true");
  const whisper = screen.getByRole("option", { name: /large-v3-turbo/ });
  expect(whisper.getAttribute("aria-disabled")).not.toBe("true");
});

test("저장된 값이 Cohere + 전사 cpu여도 스위치를 직접 켜서 고칠 수 있다", async () => {
  // 화면으로는 만들 수 없는 조합이지만 옮겨 온 DB에서는 올 수 있다. 꺼진 채 잠기면 빠져나갈 길이 없다.
  mockApi({ ...customConfig("cpu"), whisper_model: "cohere-transcribe-2" });
  renderForm();
  await screen.findByRole("radio", { name: /사용자 지정/ });
  fireEvent.click(screen.getByRole("button", { name: /고급 설정/ }));
  const stt = () => screen.getByRole("switch", { name: "전사 GPU 사용" }) as HTMLInputElement;
  expect(stt().checked).toBe(false);
  expect(stt().disabled).toBe(false);

  fireEvent.click(stt());

  expect(stt().checked).toBe(true);
  expect(stt().disabled).toBe(true);
});
