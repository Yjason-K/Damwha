import { describe, expect, it, vi } from "vitest";
import type { MenuHandlers } from "../../src/windows/menu-template";
import { createMenuWiring, type MenuState } from "../../src/windows/menu-wiring";

const handlers = {} as MenuHandlers;

function setup() {
  let state: MenuState = { restoreEnabled: false, meetingDetection: true };
  const deps = {
    install: vi.fn<(h: MenuHandlers, s: MenuState) => void>(),
    state: vi.fn(() => state),
  };
  const menu = createMenuWiring(deps);
  return { menu, deps, setState: (s: MenuState) => void (state = s) };
}

describe("createMenuWiring", () => {
  it("refresh before handlers is a no-op", () => {
    const { menu, deps } = setup();
    menu.refresh();
    expect(deps.install).not.toHaveBeenCalled();
    expect(deps.state).not.toHaveBeenCalled();
  });

  it("setHandlers does not draw by itself", () => {
    const { menu, deps } = setup();
    menu.setHandlers(handlers);
    expect(deps.install).not.toHaveBeenCalled();
  });

  it("refresh installs with the handlers", () => {
    const { menu, deps } = setup();
    menu.setHandlers(handlers);
    menu.refresh();
    expect(deps.install).toHaveBeenCalledWith(handlers, { restoreEnabled: false, meetingDetection: true });
  });

  it("refresh reads state live", () => {
    const { menu, deps, setState } = setup();
    menu.setHandlers(handlers);
    menu.refresh();
    setState({ restoreEnabled: true, language: "en", meetingDetection: false });
    menu.refresh();
    expect(deps.install).toHaveBeenLastCalledWith(handlers, { restoreEnabled: true, language: "en", meetingDetection: false });
    expect(deps.state).toHaveBeenCalledTimes(2);
  });
});
