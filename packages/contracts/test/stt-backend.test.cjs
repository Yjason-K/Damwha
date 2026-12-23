"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");

const { sttBackendFor, DEVICES } = require("../dist/cjs/index.js");

test("전사 장치가 gpu면 mlx, cpu면 faster다", () => {
  assert.deepEqual(
    DEVICES.map((d) => [d, sttBackendFor(d)]),
    [
      ["cpu", "faster"],
      ["gpu", "mlx"],
    ],
  );
});

const {
  WHISPER_MODELS,
  STT_BACKENDS,
  STT_MODEL_BACKENDS,
  sttModelSupportsDevice,
} = require("../dist/cjs/index.js");

test("전사 모델 목록에 cohere-transcribe-2가 있다", () => {
  assert.ok(WHISPER_MODELS.includes("cohere-transcribe-2"));
});

test("지원 백엔드 표는 모든 전사 모델을 다루고 아는 백엔드만 적는다", () => {
  assert.deepEqual(Object.keys(STT_MODEL_BACKENDS).sort(), [...WHISPER_MODELS].sort());
  for (const backends of Object.values(STT_MODEL_BACKENDS)) {
    assert.ok(backends.length > 0);
    for (const b of backends) assert.ok(STT_BACKENDS.includes(b));
  }
});

test("cohere-transcribe-2는 gpu(mlx)에서만 돌고 Whisper는 두 장치 모두에서 돈다", () => {
  assert.equal(sttModelSupportsDevice("cohere-transcribe-2", "gpu"), true);
  assert.equal(sttModelSupportsDevice("cohere-transcribe-2", "cpu"), false);
  for (const m of WHISPER_MODELS.filter((m) => m !== "cohere-transcribe-2")) {
    for (const d of DEVICES) assert.equal(sttModelSupportsDevice(m, d), true, `${m} ${d}`);
  }
});
