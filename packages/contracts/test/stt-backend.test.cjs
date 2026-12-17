"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");

const { sttBackendFor, DEVICES } = require("../dist/cjs/index.js");

test("전사 장치가 gpu면 mlx, cpu면 faster다 (worker models/registry.py와 같은 규칙)", () => {
  assert.deepEqual(
    DEVICES.map((d) => [d, sttBackendFor(d)]),
    [
      ["cpu", "faster"],
      ["gpu", "mlx"],
    ],
  );
});
