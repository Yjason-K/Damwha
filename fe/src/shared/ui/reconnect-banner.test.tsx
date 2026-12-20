import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  on: false,
  listeners: new Set<() => void>(),
}));
vi.mock("@/shared/api/api-base", () => ({
  apiBase: {
    reconnecting: () => state.on,
    subscribe: (l: () => void) => {
      state.listeners.add(l);
      return () => state.listeners.delete(l);
    },
  },
}));

import { ReconnectBanner } from "@/shared/ui/reconnect-banner";

it("재연결 중에만 안내를 띄운다", () => {
  render(<ReconnectBanner />);
  expect(screen.queryByRole("status")).toBeNull();
  act(() => {
    state.on = true;
    for (const l of state.listeners) l();
  });
  expect(screen.getByRole("status").textContent).toBe(
    "서버에 다시 연결하는 중…",
  );
  act(() => {
    state.on = false;
    for (const l of state.listeners) l();
  });
  expect(screen.queryByRole("status")).toBeNull();
});
