import "@/index.css";
import "@damwha/share-view/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppProviders } from "@/app/providers";
import { apiBase, startApiWatch } from "@/shared/api/api-base";
import { env } from "@/shared/config/env";
import { installDesktopBridge } from "@/features/meeting/lib/desktop-bridge";
import { i18n, languageStore } from "@/shared/i18n";
import { themeStore } from "@/shared/lib/theme";

// 데스크톱 앱의 종료 handshake용 훅. 웹에서는 아무도 부르지 않는다.
installDesktopBridge();

// 인라인 스크립트가 붙인 테마를 이어받고, 시스템·다른 탭 변경을 따르기 시작한다.
// React 밖에서 한 번 — StrictMode의 이중 마운트가 리스너를 두 번 걸지 않게.
themeStore.start();

// <html lang>을 첫 언어로. 사전은 import 시점에 이미 그 언어로 초기화됐다.
languageStore.start();

const root = createRoot(document.getElementById("root")!);

// 데스크톱 앱(이슈 122): 첫 요청 전에 API base를 받는다. 30초 안에 못 받으면 문구만 띄운다.
void (async () => {
  if (env.desktopApi) {
    // 30초 안에 못 받으면 문구를 띄우고 계속 기다린다 — API가 늦게 준비돼도 다시 불러오지 않고 이어진다.
    while (!(await apiBase.boot())) {
      root.render(
        <p
          role="alert"
          className="p-8 text-sm text-[color:var(--text-secondary)]"
        >
          {i18n.t("common:apiConnection.unreachable")}
        </p>,
      );
    }
    startApiWatch();
  }
  root.render(
    <StrictMode>
      <AppProviders />
    </StrictMode>,
  );
})();
