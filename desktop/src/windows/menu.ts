import { app, Menu } from "electron";
import type { UiLanguage } from "../i18n/locale";
import { buildMenuTemplate, type MenuHandlers } from "./menu-template";

export type { MenuHandlers };

export function installMenu(handlers: MenuHandlers, opts?: { restoreEnabled: boolean; language?: UiLanguage; meetingDetection?: boolean }): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildMenuTemplate(handlers, app.name, opts)));
}
