import { useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { apiBase } from "@/shared/api/api-base";

/** 데스크톱 앱에서 API가 응답하지 않는 동안 상단에 뜨는 작은 안내(이슈 122). 200을 받으면 내린다. */
export function ReconnectBanner() {
  const { t } = useTranslation("common");
  const on = useSyncExternalStore(apiBase.subscribe, apiBase.reconnecting);
  if (!on) return null;
  return (
    <div
      role="status"
      className="fixed top-2 left-1/2 z-50 -translate-x-1/2 rounded-md border border-[color:var(--amber-9)] bg-[var(--amber-bg)] px-3 py-1.5 text-xs text-[color:var(--amber-text)]"
    >
      {t("apiConnection.reconnecting")}
    </div>
  );
}
