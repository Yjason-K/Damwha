import type { MenuItemConstructorOptions } from "electron";
import type { UiLanguage } from "../i18n/locale";
import { t } from "../i18n/dictionary";

/**
 * 메뉴에 두는 이유: 렌더러에서 main을 부르는 경로는 읽기 전용 커스텀 스킴 둘뿐이다 (스펙 §6.5·§6.11, desktop/CLAUDE.md
 * "화면 origin"). 메뉴는 main 프로세스 소유라 IPC가 필요 없다. 담화 화면이 붙은 뒤에는 준비 화면이 더
 * 이상 그려지지 않으므로, 서비스 상태를 볼 채널도 여기뿐이다.
 *
 * 앱 메뉴를 `{ role: "appMenu" }` 대신 명시 템플릿으로 두는 것은 "업데이트 확인…"을 넣을 자리가 필요해서다
 * (Phase 6b-1 스펙 §4.4). 항목은 Electron 44.3.0의 appMenu가 내던 것(about·services·hide·hideOthers·unhide·quit과
 * 구분선)을 그대로 재현한다. `quit` role은 app.quit()을 거쳐 before-quit 흐름에 닿는다.
 *
 * role 항목(about·hide·quit·editMenu…)의 이름은 macOS가 시스템 언어로 붙인다 — 화면 언어를 따르지 않는다.
 */
export interface MenuHandlers {
  onRetry(): void;
  onShowStatus(): void;
  onOpenLogs(): void;
  onCheckForUpdates(): void;
  onRestore(): void;
  /** 회의 감지를 켜고 끈다 (app/detection-state.ts). `on`은 누른 뒤의 체크 상태다. */
  onToggleMeetingDetection(on: boolean): void;
}

export function buildMenuTemplate(
  handlers: MenuHandlers,
  appName: string,
  opts: { restoreEnabled: boolean; language?: UiLanguage; meetingDetection?: boolean } = { restoreEnabled: false },
): MenuItemConstructorOptions[] {
  const lang = opts.language ?? "ko";
  return [
    {
      label: appName,
      submenu: [
        { role: "about" },
        { label: t(lang, "menu.checkForUpdates"), click: () => handlers.onCheckForUpdates() },
        { label: t(lang, "menu.restore"), enabled: opts.restoreEnabled, click: () => handlers.onRestore() },
        {
          label: t(lang, "menu.meetingDetection"),
          type: "checkbox",
          checked: opts.meetingDetection ?? true,
          click: (item) => handlers.onToggleMeetingDetection(item.checked),
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    // ⌘W (이슈 148). macOS의 windowMenu role은 Close를 넣지 않아 ⌘W를 받을 항목이 없었다. fileMenu role은 macOS에서
    // Close Window(⌘W) 하나를 담고, 그것은 빨간 버튼과 같은 performClose라 창의 close 흐름(녹음 확인·핸드셰이크)을 탄다.
    { role: "fileMenu" },
    {
      label: t(lang, "menu.services"),
      submenu: [
        {
          label: t(lang, "menu.serviceStatus"),
          accelerator: "CmdOrCtrl+Alt+S",
          click: () => handlers.onShowStatus(),
        },
        {
          label: t(lang, "menu.retry"),
          accelerator: "CmdOrCtrl+Alt+R",
          click: () => handlers.onRetry(),
        },
        { type: "separator" },
        { label: t(lang, "menu.openLogs"), click: () => handlers.onOpenLogs() },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
}
