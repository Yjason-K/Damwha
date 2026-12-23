import * as React from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";

import { useProcessingSettings } from "../api/settings";
import type { SttLanguage } from "../api/types";
import {
  isSttLanguage,
  STT_LANGUAGE_OPTIONS,
  sttLanguageOptions,
} from "../lib/presets";

/**
 * 이 회의에만 적용할 전사 언어. 업로드·녹음·재처리 dialog 공용. value가 undefined면 전역 설정을
 * 따르고, 전역과 같은 언어를 고르면 undefined로 되돌린다 — 언어만 보내도 서버가 preset을
 * custom으로 기록한다(be `resolve-processing.ts`).
 */

type SttLanguageFieldProps = {
  value: SttLanguage | undefined;
  onChange: (value: SttLanguage | undefined) => void;
};

export function SttLanguageField({ value, onChange }: SttLanguageFieldProps) {
  const labelId = React.useId();
  const hintId = React.useId();
  const { data: settings } = useProcessingSettings();
  const saved = settings?.language;
  const options = saved ? sttLanguageOptions(saved) : STT_LANGUAGE_OPTIONS;

  return (
    <div className="flex flex-col gap-1.5">
      <span
        id={labelId}
        className="text-sm font-medium text-[color:var(--text-secondary)]"
      >
        전사 언어
      </span>
      <Select
        value={value ?? saved ?? ""}
        onValueChange={(v) =>
          onChange(v !== saved && isSttLanguage(v) ? v : undefined)
        }
      >
        <SelectTrigger aria-labelledby={labelId} aria-describedby={hintId}>
          <SelectValue placeholder="설정값 사용" />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p id={hintId} className="text-sm text-[color:var(--text-muted)]">
        실제 언어와 다르면 느려지거나 틀릴 수 있어요. 이 회의에만 적용돼요.
      </p>
    </div>
  );
}
