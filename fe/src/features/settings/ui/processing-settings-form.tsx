import * as React from "react";
import { useTranslation } from "react-i18next";
import {
  isSummaryLanguage,
  sttModelSupportsDevice,
  SUMMARY_LANGUAGES,
} from "@damwha/contracts";

import { isDemoBlocked } from "@/shared/api/demo-read-only";
import { isApiError } from "@/shared/api/client";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { Switch } from "@/shared/ui/switch";
import { toast } from "@/shared/ui/use-toast";
import { cn } from "@/shared/lib/utils";
import { useModels } from "@/features/models/api/models";
import { formatBytes } from "@/shared/lib/format-bytes";
import { presetDownloadNeed } from "@/features/models/lib/preset-need";
import { ModelsInUse } from "@/features/models/ui/models-in-use";

import {
  useCapabilities,
  useProcessingSettings,
  useUpdateProcessingSettings,
} from "../api/settings";
import type {
  Device,
  PresetName,
  ProcessingConfig,
  SummaryLanguage,
  SummaryModel,
  WhisperModel,
} from "../api/types";
import {
  cpuStagesNote,
  isSttLanguage,
  modelShortLabel,
  PRESET_META,
  PRESET_META_REVISION,
  PRESET_ORDER,
  sttLanguageOptions,
  SUMMARY_MODEL_OPTIONS,
  WHISPER_MODEL_OPTIONS,
} from "../lib/presets";

type FormState = {
  preset: PresetName | "custom";
  language: string;
  whisper_model: WhisperModel;
  devices: { diarization: Device; stt: Device };
  summary_model: SummaryModel;
  summary_language: SummaryLanguage;
};

function fromConfig(c: ProcessingConfig): FormState {
  return {
    preset: c.preset,
    language: c.language,
    whisper_model: c.whisper_model,
    devices: { ...c.devices },
    summary_model: c.summary_model,
    summary_language: c.summary_language,
  };
}

function sameForm(a: FormState, b: FormState): boolean {
  return (
    a.preset === b.preset &&
    a.language === b.language &&
    a.whisper_model === b.whisper_model &&
    a.devices.diarization === b.devices.diarization &&
    a.devices.stt === b.devices.stt &&
    a.summary_model === b.summary_model &&
    a.summary_language === b.summary_language
  );
}

function choiceCardClass(checked: boolean, disabled: boolean): string {
  return cn(
    "flex flex-col gap-1 rounded-md border p-3 text-left outline-none transition-colors duration-[80ms] focus-visible:[box-shadow:var(--focus-ring)]",
    disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
    checked
      ? "border-[color:var(--accent-6)] bg-[var(--accent-1)]"
      : "border-border hover:bg-[var(--surface-hover)]",
  );
}

/**
 * "사용자 지정" 카드 — 프리셋과 나란히 두어 지금 무엇을 쓰는지가 늘 카드 하나로 보이게 한다. 카드에는 지금
 * 폼의 값을 적고, 누르면 그 값 그대로 사용자 지정이 되며 고급 설정이 펼쳐진다.
 */
function CustomRadio({
  checked,
  form,
  onSelect,
}: {
  checked: boolean;
  form: FormState;
  onSelect: () => void;
}) {
  const cpuNote = cpuStagesNote(form.devices);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      className={choiceCardClass(checked, false)}
    >
      <span className="text-sm font-semibold text-foreground">사용자 지정</span>
      <span className="text-xs text-[color:var(--text-muted)]">
        {checked ? "고급 설정에서 고른 값이에요" : "모델과 GPU를 직접 골라요"}
      </span>
      {checked && (
        <>
          <span className="flex flex-col text-xs text-[color:var(--text-secondary)]">
            <span>전사 {form.whisper_model}</span>
            <span>요약 {modelShortLabel("summary", form.summary_model)}</span>
          </span>
          {cpuNote !== null && (
            <span className="text-xs text-[color:var(--text-muted)]">
              {cpuNote}
            </span>
          )}
        </>
      )}
    </button>
  );
}

function PresetRadio({
  name,
  checked,
  recommended,
  disabled,
  need,
  freeBytes,
  onSelect,
}: {
  name: PresetName;
  checked: boolean;
  recommended: boolean;
  disabled: boolean;
  /** 이 프리셋을 고르면 새로 받아야 할 대략 용량. 모르면 null(줄을 그리지 않는다). */
  need: { bytes: number; exceedsFree: boolean } | null;
  freeBytes: number | null;
  onSelect: () => void;
}) {
  const meta = PRESET_META[name];
  const cpuNote = cpuStagesNote(meta.devices);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={disabled}
      title={
        disabled
          ? "모든 프리셋은 GPU를 사용해요 — 이 머신에서는 선택할 수 없어요"
          : undefined
      }
      onClick={onSelect}
      className={choiceCardClass(checked, disabled)}
    >
      <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        {meta.label}
        {recommended && <Badge variant="accent">권장</Badge>}
      </span>
      <span className="text-xs text-[color:var(--text-muted)]">
        {meta.desc}
      </span>
      <span className="flex flex-col text-xs text-[color:var(--text-secondary)]">
        <span>전사 {meta.whisper_model}</span>
        <span>요약 {modelShortLabel("summary", meta.summary_model)}</span>
      </span>
      {cpuNote !== null && (
        <span className="text-xs text-[color:var(--text-muted)]">
          {cpuNote}
        </span>
      )}
      {need !== null && (
        <span
          className={cn(
            "text-xs",
            need.exceedsFree
              ? "text-[color:var(--red-text)]"
              : "text-[color:var(--text-muted)]",
          )}
        >
          {need.bytes === 0
            ? "받을 모델 없음"
            : `받을 모델 약 ${formatBytes(need.bytes)}`}
          {need.exceedsFree &&
            freeBytes !== null &&
            ` · 남은 용량(${formatBytes(freeBytes)})보다 커요`}
        </span>
      )}
    </button>
  );
}

export function ProcessingSettingsForm() {
  const { t } = useTranslation("settings");
  const settings = useProcessingSettings();
  const capabilities = useCapabilities();
  const update = useUpdateProcessingSettings();
  const models = useModels();

  const [form, setForm] = React.useState<FormState | null>(null);
  const [saved, setSaved] = React.useState<FormState | null>(null);
  const [advancedOpen, setAdvancedOpen] = React.useState(false);

  // 서버 값이 처음 도착하면 폼을 초기화 (렌더 중 조정 패턴 — effect 불필요).
  // 이후 로컬 편집을 보존하고, 저장 성공 시 mutation 응답으로 재동기화한다.
  if (form === null && settings.data) {
    setForm(fromConfig(settings.data));
    setSaved(fromConfig(settings.data));
  }

  if (form === null) {
    if (settings.isError) {
      return (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-sm text-[color:var(--red-text)]">
            설정을 불러오지 못했어요.
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void settings.refetch()}
          >
            다시 시도
          </Button>
        </div>
      );
    }
    return (
      <p role="status" className="text-sm text-[color:var(--text-muted)]">
        설정을 불러오는 중…
      </p>
    );
  }

  const dirty = saved === null || !sameForm(form, saved);
  const caps = capabilities.data;
  const capsReady = capabilities.isSuccess;
  const gpuEligible = caps?.gpu_eligible === true;
  const presetsDisabled = !capsReady || !gpuEligible;
  // 이미 gpu인 값을 cpu로 끄는 길은 비적격이어도 열어 둔다 — 옮겨온 DB 등 복구 경로.
  const gpuSwitchDisabled = (current: Device) =>
    !capsReady || (!gpuEligible && current === "cpu");
  // Cohere처럼 GPU에서만 도는 모델이면 전사 GPU 스위치를 켠 채 잠근다. 꺼진 값(옮겨 온 DB의
  // Cohere + cpu)은 잠그지 않는다 — 켜서 고칠 길을 남긴다.
  const sttGpuOnly =
    form.devices.stt === "gpu" &&
    !sttModelSupportsDevice(form.whisper_model, "cpu");

  const selectPreset = (name: PresetName) => {
    // 현재 서버 preset과 같은 카드를 고르면 서버 resolved 값을 시작값으로
    // 사용(진실원 우선), 다른 카드는 FE 표시 상수 사용 (드리프트 최소 대응).
    const server = settings.data;
    const source =
      server && server.preset === name
        ? {
            whisper_model: server.whisper_model,
            devices: server.devices,
            summary_model: server.summary_model,
          }
        : PRESET_META[name];
    setForm({
      preset: name,
      language: form.language,
      whisper_model: source.whisper_model,
      devices: { ...source.devices },
      summary_model: source.summary_model,
      summary_language: form.summary_language,
    });
  };

  const setKnob = (patch: Partial<Omit<FormState, "preset">>) => {
    setForm({ ...form, ...patch, preset: "custom" });
  };

  const handleSave = () => {
    // 버튼이 이미 막혀 있다 — 타입을 좁히기 위한 방어.
    if (!isSttLanguage(form.language)) return;
    const body =
      form.preset === "custom"
        ? {
            preset: "custom" as const,
            language: form.language,
            whisper_model: form.whisper_model,
            devices: form.devices,
            summary_model: form.summary_model,
            summary_language: form.summary_language,
          }
        : {
            preset: form.preset,
            language: form.language,
            summary_language: form.summary_language,
          };
    update.mutate(body, {
      onSuccess: (resolved) => {
        setForm(fromConfig(resolved));
        setSaved(fromConfig(resolved));
        toast({ variant: "success", title: "처리 설정을 저장했어요." });
      },
      onError: (error) => {
        if (isDemoBlocked(error)) return;
        toast({
          variant: "error",
          title: "저장에 실패했어요.",
          description: isApiError(error) ? error.message : undefined,
        });
      },
    });
  };

  return (
    <div className="flex flex-col gap-5">
      {capsReady && !gpuEligible && (
        <p className="rounded-md border border-[color:var(--border-subtle)] bg-[var(--surface-hover)] px-3 py-2 text-sm text-[color:var(--text-secondary)]">
          Damwha가 지원하지 않는 환경이에요 (Apple Silicon Mac 전용). 모든
          프리셋은 GPU를 사용하므로 선택할 수 없고, custom CPU 설정만 편집할 수
          있어요.
        </p>
      )}
      {settings.data &&
        settings.data.preset !== "custom" &&
        settings.data.preset_revision !== null &&
        settings.data.preset_revision !== PRESET_META_REVISION && (
          <p className="text-xs text-[color:var(--text-muted)]">
            서버 프리셋 정의가 업데이트됐어요 — 카드 요약이 실제 값과 다를 수
            있어요. 저장은 항상 서버 기준으로 적용돼요.
          </p>
        )}

      <div
        role="radiogroup"
        aria-label="처리 프리셋"
        className="grid grid-cols-2 gap-2.5"
      >
        {PRESET_ORDER.map((name) => (
          <PresetRadio
            key={name}
            name={name}
            checked={form.preset === name}
            recommended={caps?.recommended_preset === name}
            disabled={presetsDisabled}
            need={
              models.data
                ? presetDownloadNeed(models.data, PRESET_META[name])
                : null
            }
            freeBytes={models.data?.freeBytes ?? null}
            onSelect={() => selectPreset(name)}
          />
        ))}
        <CustomRadio
          checked={form.preset === "custom"}
          form={form}
          onSelect={() => {
            setForm({ ...form, preset: "custom" });
            setAdvancedOpen(true);
          }}
        />
      </div>
      <ModelsInUse pick={form} />

      <div className="flex flex-col gap-3">
        <button
          type="button"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((v) => !v)}
          className="self-start text-sm font-medium text-[color:var(--accent-text)] outline-none focus-visible:[box-shadow:var(--focus-ring)]"
        >
          고급 설정 {advancedOpen ? "접기" : "펼치기"}
        </button>

        {advancedOpen && (
          <div className="flex flex-col gap-4 rounded-md border border-[color:var(--border-subtle)] p-4">
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-[color:var(--text-secondary)]">
                전사 모델
              </span>
              <Select
                value={form.whisper_model}
                onValueChange={(v) => {
                  const model = v as WhisperModel;
                  // 모델이 지금 전사 장치에서 못 돌면(Cohere는 GPU뿐) 장치를 함께 맞춘다 —
                  // 그대로 저장하면 서버가 400으로 거절한다.
                  setKnob(
                    sttModelSupportsDevice(model, form.devices.stt)
                      ? { whisper_model: model }
                      : {
                          whisper_model: model,
                          devices: { ...form.devices, stt: "gpu" },
                        },
                  );
                }}
              >
                <SelectTrigger aria-label="전사 모델">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WHISPER_MODEL_OPTIONS.map((o) => (
                    <SelectItem
                      key={o.value}
                      value={o.value}
                      disabled={
                        !gpuEligible && !sttModelSupportsDevice(o.value, "cpu")
                      }
                    >
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-[color:var(--text-secondary)]">
                요약 모델
              </span>
              <Select
                value={form.summary_model}
                onValueChange={(v) =>
                  setKnob({ summary_model: v as SummaryModel })
                }
              >
                <SelectTrigger aria-label="요약 모델">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUMMARY_MODEL_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Switch
              label="화자 분리 GPU 사용"
              checked={form.devices.diarization === "gpu"}
              disabled={gpuSwitchDisabled(form.devices.diarization)}
              title={
                gpuEligible ? undefined : "이 머신에서는 GPU를 켤 수 없어요"
              }
              onChange={(e) =>
                setKnob({
                  devices: {
                    ...form.devices,
                    diarization: e.target.checked ? "gpu" : "cpu",
                  },
                })
              }
            />
            <Switch
              label="전사 GPU 사용"
              checked={form.devices.stt === "gpu"}
              disabled={gpuSwitchDisabled(form.devices.stt) || sttGpuOnly}
              title={
                sttGpuOnly
                  ? "이 모델은 GPU에서만 돌아요"
                  : gpuEligible
                    ? undefined
                    : "이 머신에서는 GPU를 켤 수 없어요"
              }
              onChange={(e) =>
                setKnob({
                  devices: {
                    ...form.devices,
                    stt: e.target.checked ? "gpu" : "cpu",
                  },
                })
              }
            />

            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-[color:var(--text-secondary)]">
                전사 언어
              </span>
              <Select
                value={form.language}
                onValueChange={(v) => setKnob({ language: v })}
              >
                <SelectTrigger aria-label="전사 언어">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sttLanguageOptions(form.language).map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-[color:var(--text-muted)]">
                한 녹음에 적용되는 언어는 하나예요. 한국어 문장에 섞인 영어
                단어는 “한국어”로도 그대로 전사돼요.
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-[color:var(--text-secondary)]">
          {t("processing.summaryLanguage.label")}
        </span>
        <Select
          value={form.summary_language}
          // 프리셋과 무관한 값 — setKnob(custom 전환)을 쓰지 않는다 (다국어 스펙 §5.1).
          onValueChange={(v) => {
            if (isSummaryLanguage(v)) setForm({ ...form, summary_language: v });
          }}
        >
          <SelectTrigger aria-label={t("processing.summaryLanguage.label")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SUMMARY_LANGUAGES.map((lang) => (
              <SelectItem key={lang} value={lang}>
                {t(`processing.summaryLanguage.options.${lang}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-[color:var(--text-muted)]">
          {t("processing.summaryLanguage.hint")}
        </p>
      </div>

      <p className="text-xs text-[color:var(--text-faint)]">
        모델은 처음 쓸 때 받아요. 아래 ‘모델’에서 미리 받아 둘 수 있어요.
      </p>

      {!isSttLanguage(form.language) && (
        <p className="text-xs text-[color:var(--red-text)]">
          저장된 전사 언어({form.language})가 목록에 없는 값이에요. 고급 설정을
          열어 목록에서 언어를 골라주세요.
        </p>
      )}

      <div className="flex items-center gap-3">
        <Button
          onClick={handleSave}
          loading={update.isPending}
          disabled={update.isPending || !dirty || !isSttLanguage(form.language)}
        >
          저장
        </Button>
        {dirty && !update.isPending && (
          <span className="text-sm text-[color:var(--text-muted)]">
            저장하지 않은 변경이 있어요
          </span>
        )}
      </div>
    </div>
  );
}
