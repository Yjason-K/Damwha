import { BrowserWindow } from "electron";
import { promises as fsp } from "fs";
import * as path from "path";
import { APP_ORIGIN } from "./origin";
import { MIGRATED_KEYS, OLD_ORIGIN, type MigratedValues, type OldRead, type UiOriginMigrationDeps } from "../app/ui-origin-migration";

/**
 * 화면 설정 이전(이슈 122, 스펙 2026-11-30 §7)의 잎 — 숨은 창과 표시 파일. 판단은 `app/ui-origin-migration.ts`.
 * 창은 defaultSession(화면과 같은 저장소), 노드 없음, 이동·새 창 거부. abort되면 그 자리에서 파괴한다.
 */
const MARKER = "ui-origin-migration.json";

async function inHiddenWindow<T>(url: string, signal: AbortSignal, script: string): Promise<T> {
  const w = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const destroy = () => {
    if (!w.isDestroyed()) w.destroy();
  };
  let onAbort = destroy;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      destroy();
      reject(new Error("숨은 창 작업이 중단됐어요"));
    };
  });
  signal.addEventListener("abort", onAbort, { once: true });
  const run = async (): Promise<T> => {
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
    w.webContents.on("will-redirect", (e) => e.preventDefault());
    await w.loadURL(url);
    if (w.webContents.getURL() !== url) throw new Error(`최종 URL이 다름: ${w.webContents.getURL()}`);
    return (await w.webContents.executeJavaScript(script, false)) as T;
  };
  try {
    // 파괴된 창의 loadURL·executeJavaScript는 끝나지 않을 수 있다 — abort와 경주해 언제나 끝난다.
    return await Promise.race([run(), aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
    destroy();
  }
}

const KEYS = JSON.stringify(MIGRATED_KEYS);

const READ_OLD = `(async () => {
  const health = async () => {
    try {
      const r = await fetch("/api/health", { cache: "no-store" });
      if (!r.ok) return null;
      const b = await r.json();
      return typeof b.instance === "string" ? b.instance : null;
    } catch { return null; }
  };
  const before = await health();
  const values = {};
  for (const k of ${KEYS}) values[k] = localStorage.getItem(k);
  const after = await health();
  return { before, values, after };
})()`;

const writeNewScript = (values: MigratedValues) => `(() => {
  const values = ${JSON.stringify(values)};
  for (const k of ${KEYS}) if (values[k] !== null && localStorage.getItem(k) === null) localStorage.setItem(k, values[k]);
  const back = {};
  for (const k of ${KEYS}) back[k] = localStorage.getItem(k);
  return back;
})()`;

export function migrationWindowDeps(opts: {
  userData: string;
  setMigrating(on: boolean): void;
}): Pick<UiOriginMigrationDeps, "readMarker" | "writeMarker" | "readOld" | "writeNew"> {
  const marker = path.join(opts.userData, MARKER);
  return {
    readMarker: async () => {
      try {
        return (JSON.parse(await fsp.readFile(marker, "utf8")) as { done?: unknown }).done === true;
      } catch {
        return false;
      }
    },
    writeMarker: async () => {
      const tmp = `${marker}.tmp`;
      await fsp.writeFile(tmp, `${JSON.stringify({ done: true, at: new Date().toISOString() })}\n`);
      await fsp.rename(tmp, marker);
    },
    readOld: (signal) => inHiddenWindow<OldRead>(`${OLD_ORIGIN}/api/health`, signal, READ_OLD),
    writeNew: async (values, signal) => {
      opts.setMigrating(true);
      try {
        return await inHiddenWindow<MigratedValues>(`${APP_ORIGIN}/__migrate`, signal, writeNewScript(values));
      } finally {
        opts.setMigrating(false);
      }
    },
  };
}
