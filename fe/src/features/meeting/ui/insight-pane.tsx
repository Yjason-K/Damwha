import * as React from "react";

import { Avatar } from "@/shared/ui/avatar";
import { Checkbox } from "@/shared/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { IconButton } from "@/shared/ui/icon-button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { cn } from "@/shared/lib/utils";

import type { LensExtractionStatus } from "../api/lenses";
import type { JsonError } from "../api/types";
import type { SummaryModel } from "@/features/settings/api/types";
import { SUMMARY_MODEL_OPTIONS } from "@/features/settings/lib/presets";
import type {
  LensEntry,
  LensKind,
  Meeting,
  SummarySegmentView,
} from "../model/types";
import { LENS_META } from "@/features/lens/model/meta";
import { Icon } from "./icons";
import { NotePane } from "./note-pane";

/**
 * 단락별 요약을 맨 위에 둔다(UX 리뷰 2026-10-15) — 패널을 열면 먼저 "무슨 이야기였나"를
 * 읽게 하려는 것이다. 참석자는 전사 헤더 메타(참석자 N명)와 발화 필에도 있어 아래로 내렸다.
 *
 * 요약 모델 선택은 가끔 쓰는 설정이라 맨 아래에 둔다(맨 위를 차지하던 것을
 * UX 리뷰 2026-09-28에서 내렸다). 파일 탭은 원본 파일명 하나만 담을 수 있어
 * 녹음 회의에서는 늘 비었고 "공유된 파일"을 암시했다 — 전사 헤더 더보기 메뉴의
 * "원본 파일"로 옮겼다.
 */

function CheckCircle() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="7" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M5 8l2 2 4-4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SecHead({
  title,
  count,
  onMore,
}: {
  title: string;
  count?: number;
  onMore?: () => void;
}) {
  return (
    <div className="mb-[11px] flex items-center gap-[7px]">
      <span className="text-base font-semibold tracking-[-0.01em] text-foreground">
        {title}
      </span>
      {count != null && (
        <span className="font-mono text-xs text-[color:var(--text-faint)]">
          {count}
        </span>
      )}
      <div className="flex-1" />
      {onMore && (
        <button
          type="button"
          onClick={onMore}
          className="cursor-pointer rounded-xs text-xs font-medium text-[color:var(--text-link)] outline-none hover:underline focus-visible:[box-shadow:var(--focus-ring)]"
        >
          모두 보기
        </button>
      )}
    </div>
  );
}

function Section({
  children,
  last,
}: {
  children: React.ReactNode;
  last?: boolean;
}) {
  return (
    <div
      className={cn(
        "px-4 py-4",
        !last && "border-b border-[color:var(--border-subtle)]",
      )}
    >
      {children}
    </div>
  );
}

function Attendees({
  meeting,
  onRename,
  onReassign,
}: {
  meeting: Meeting;
  onRename: (speakerId: string) => void;
  onReassign: (speakerId: string) => void;
}) {
  return (
    <Section last>
      <SecHead title="참석자" count={meeting.attendees.length} />
      <div className="grid grid-cols-2 gap-x-2 gap-y-[9px]">
        {meeting.attendees.map((a) => {
          const s = meeting.speakers[a];
          const { id } = s;
          const person = (
            <>
              <Avatar
                name={s.name}
                speaker={s.tint}
                size="sm"
                unconfirmed={(meeting.unverified ?? []).includes(a)}
              />
              <span className="text-xs font-semibold whitespace-nowrap text-foreground">
                {s.name}
              </span>
              <span className="truncate text-2xs text-[color:var(--text-faint)]">
                {s.role}
              </span>
            </>
          );
          if (id === null) {
            return (
              <div key={a} className="flex min-w-0 items-center gap-[7px]">
                {person}
              </div>
            );
          }
          return (
            <DropdownMenu key={a}>
              <DropdownMenuTrigger
                aria-label={`${s.name} 화자 고치기`}
                className="-mx-1 flex min-w-0 cursor-pointer items-center gap-[7px] rounded-sm px-1 py-0.5 text-left outline-none hover:bg-[var(--surface-hover)] focus-visible:[box-shadow:var(--focus-ring)] data-[state=open]:bg-[var(--surface-hover)]"
              >
                {person}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => onRename(id)}>
                  이름 바꾸기
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onReassign(id)}>
                  다른 화자로 바꾸기
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          );
        })}
      </div>
    </Section>
  );
}

function EntryText({
  entry,
  onJump,
  className,
}: {
  entry: LensEntry;
  onJump: (utteranceId: string) => void;
  className?: string;
}) {
  const base = cn("min-w-0 flex-1 text-sm leading-snug text-pretty", className);
  if (!entry.ev) return <span className={base}>{entry.text}</span>;
  return (
    <button
      type="button"
      title="근거 발언으로 이동"
      onClick={() => onJump(entry.ev)}
      className={cn(
        base,
        "cursor-pointer rounded-xs text-left outline-none hover:bg-[var(--surface-hover)] active:translate-y-[0.5px] focus-visible:[box-shadow:var(--focus-ring)]",
      )}
    >
      {entry.text}
    </button>
  );
}

const CONFIDENCE_LABEL = {
  high: "확신 높음",
  medium: "확신 보통",
  low: "확신 낮음",
} as const;

const DISMISS_LABEL: Record<LensKind, string> = {
  action: "할 일 아님",
  decision: "결정 아님",
  promise: "약속 아님",
};

/**
 * 항목 아래 한 줄: 근거 발화를 누가 했는지와 추출 모델의 확신도. 토크쇼의 "결정"처럼
 * 의견이 결정으로 뽑힌 건 말한 사람과 확신도를 보면 바로 가려진다. 힌트일 뿐 막지 않는다.
 */
function EntryMeta({ entry, meeting }: { entry: LensEntry; meeting: Meeting }) {
  const sayer = entry.speaker != null ? meeting.speakers[entry.speaker] : null;
  const confidence = entry.confidence
    ? CONFIDENCE_LABEL[entry.confidence]
    : null;
  if (!sayer && !confidence) return null;
  return (
    <span className="mt-0.5 flex items-center gap-1.5 text-2xs text-[color:var(--text-faint)]">
      {sayer && <span>{sayer.name}의 발언</span>}
      {sayer && confidence && <span aria-hidden="true">·</span>}
      {confidence && (
        <span
          className={cn(
            entry.confidence === "medium" && "text-[color:var(--amber-text)]",
          )}
        >
          {confidence}
        </span>
      )}
    </span>
  );
}

// "결정 아님"으로 치운 항목은 worker가 같은 (종류, 근거 발화)로 재추출해도 되살리지 않는다
// (be/worker/damwha_worker/db/lenses.py).
function DismissButton({
  kind,
  entry,
  onDismiss,
}: {
  kind: LensKind;
  entry: LensEntry;
  onDismiss: (id: string) => void;
}) {
  return (
    <IconButton
      label={`${DISMISS_LABEL[kind]}: ${entry.text}`}
      title={DISMISS_LABEL[kind]}
      size="sm"
      className="-mt-0.5 shrink-0 opacity-0 transition-opacity group-hover/entry:opacity-100 focus-visible:opacity-100"
      onClick={() => onDismiss(entry.id)}
    >
      <Icon name="x" size={14} />
    </IconButton>
  );
}

function LensSection({
  kind,
  items,
  marker,
  meeting,
  onMore,
  onJump,
  onDismiss,
}: {
  kind: LensKind;
  items: LensEntry[];
  marker: React.ReactNode;
  meeting: Meeting;
  onMore?: () => void;
  onJump: (utteranceId: string) => void;
  onDismiss: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <Section>
      <SecHead
        title={LENS_META[kind].label}
        count={items.length}
        onMore={onMore}
      />
      <div className="flex flex-col gap-[9px]">
        {items.map((it) => (
          <div key={it.id} className="group/entry flex items-start gap-[9px]">
            <span className="mt-px shrink-0 text-[color:var(--accent-solid)]">
              {marker}
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <EntryText
                entry={it}
                onJump={onJump}
                className="text-foreground"
              />
              <EntryMeta entry={it} meeting={meeting} />
            </span>
            <DismissButton kind={kind} entry={it} onDismiss={onDismiss} />
          </div>
        ))}
      </div>
    </Section>
  );
}

function Todos({
  lenses,
  meeting,
  onToggle,
  onMore,
  onJump,
  onDismiss,
}: {
  lenses: Partial<Record<LensKind, LensEntry[]>>;
  meeting: Meeting;
  onToggle: (id: string, done: boolean) => void;
  onMore?: () => void;
  onJump: (utteranceId: string) => void;
  onDismiss: (id: string) => void;
}) {
  const items = lenses.action ?? [];
  if (items.length === 0) return null;
  return (
    <Section>
      <SecHead
        title={LENS_META.action.label}
        count={items.length}
        onMore={onMore}
      />
      <div className="flex flex-col gap-[11px]">
        {items.map((it) => {
          const w = it.who ? meeting.speakers[it.who] : null;
          return (
            <div key={it.id} className="group/entry flex items-start gap-[9px]">
              <span className="mt-px">
                <Checkbox
                  aria-label={`완료: ${it.text}`}
                  checked={it.done}
                  onChange={() => onToggle(it.id, !it.done)}
                />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <EntryText
                  entry={it}
                  onJump={onJump}
                  className={
                    it.done
                      ? "text-[color:var(--text-muted)] line-through"
                      : "text-foreground"
                  }
                />
                <EntryMeta entry={it} meeting={meeting} />
              </span>
              {w && (
                <span className="inline-flex shrink-0 items-center gap-[5px]">
                  <span
                    className="inline-flex items-center gap-1 rounded-full py-0.5 pr-[7px] pl-0.5 text-2xs font-semibold"
                    style={{
                      color: `var(--spk-${w.tint}-text)`,
                      background: `var(--spk-${w.tint}-bg)`,
                    }}
                  >
                    <span
                      className="inline-flex size-3.5 items-center justify-center rounded-full text-[8px] font-semibold text-white"
                      style={{ background: `var(--spk-${w.tint}-solid)` }}
                    >
                      {w.name.slice(-2, -1)}
                    </span>
                    {w.name}
                  </span>
                  {it.due && (
                    <span className="font-mono text-2xs text-[color:var(--text-faint)]">
                      {it.due}
                    </span>
                  )}
                </span>
              )}
              <DismissButton kind="action" entry={it} onDismiss={onDismiss} />
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function TopicList({ topics }: { topics: string[] }) {
  return (
    <Section>
      <SecHead title="주요 주제" count={topics.length} />
      {topics.length === 0 ? (
        <p className="text-sm text-[color:var(--text-faint)]">
          추출된 주제가 없어요.
        </p>
      ) : (
        <ul className="flex flex-col gap-[9px]">
          {topics.map((t, i) => (
            <li
              key={i}
              className="flex gap-[9px] text-sm leading-normal text-[color:var(--text-secondary)]"
            >
              <span
                aria-hidden="true"
                className="mt-[7px] size-1 shrink-0 rounded-full bg-[var(--accent-solid)]"
              />
              <span className="text-pretty">{t}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function SummarySegments({
  segments,
  onJump,
}: {
  segments: SummarySegmentView[];
  onJump: (utteranceId: string) => void;
}) {
  const [open, setOpen] = React.useState<Record<string, boolean>>({});
  if (segments.length === 0) return null;
  return (
    <Section>
      <SecHead title="단락별 요약" count={segments.length} />
      <ul className="flex flex-col">
        {segments.map((s) => {
          const expanded = !!open[s.id];
          return (
            <li key={s.id} className="flex flex-col">
              {/* 시각(11px mono)과 제목(13px)은 크기도 세로 패딩도 달라
                  items-start로는 글자가 어긋난다 — 베이스라인으로 맞춘다. */}
              <div className="flex items-baseline gap-[7px]">
                <button
                  type="button"
                  aria-label={`${s.t}로 이동`}
                  onClick={() => onJump(s.startUtteranceId)}
                  className="shrink-0 cursor-pointer rounded-xs py-1 font-mono text-2xs text-[color:var(--text-link)] outline-none hover:underline active:translate-y-[0.5px] focus-visible:[box-shadow:var(--focus-ring)]"
                >
                  {s.t}
                </button>
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setOpen((o) => ({ ...o, [s.id]: !o[s.id] }))}
                  className="min-w-0 flex-1 cursor-pointer rounded-xs py-1 text-left text-sm leading-snug text-pretty text-foreground outline-none hover:bg-[var(--surface-hover)] active:translate-y-[0.5px] focus-visible:[box-shadow:var(--focus-ring)]"
                >
                  {s.title}
                </button>
              </div>
              {expanded && (
                <ul className="mt-[5px] mb-[9px] ml-[46px] flex flex-col gap-[7px]">
                  {s.bullets.map((b, i) => (
                    <li
                      key={i}
                      className="flex gap-[9px] text-sm leading-normal text-[color:var(--text-secondary)]"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-[7px] size-1 shrink-0 rounded-full bg-[var(--text-faint)]"
                      />
                      <span className="text-pretty">{b}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

const LENS_OUT_OF_MEMORY =
  "메모리가 부족했을 수 있어요. 다른 앱을 닫고 다시 찾아 주세요.";
const LENS_INTERRUPTED = "찾는 도중 작업이 중단됐어요. 다시 찾아 주세요.";

/**
 * 추출 실패 코드(worker `errors.py`, be `jobs.repository.ts`) → 이유와 할 일. 없는 코드는
 * 실패했다고만 말한다 — 서버의 message는 녹취나 내부 오류를 담을 수 있어 보이지 않는다.
 */
const LENS_FAILURE_HINT: Partial<Record<string, string>> = {
  llm_context_exceeded:
    "끊기지 않고 이어진 말이 너무 길어 AI 모델이 한 번에 읽지 못했어요. 녹음을 나눠 새로 올려 주세요.",
  llm_invalid_response:
    "AI 모델이 답을 끝까지 만들지 못했어요. 다시 찾으면 될 수도 있어요.",
  llm_request_failed:
    "AI 모델이 제대로 응답하지 않았어요. 잠시 뒤 다시 찾아 주세요.",
  llm_server_start_failed:
    "AI 모델을 시작하지 못했어요. 잠시 뒤 다시 찾아 주세요.",
  model_download_failed:
    "AI 모델을 받지 못했어요. 인터넷 연결을 확인하고 다시 찾아 주세요.",
  DISK_FULL:
    "디스크 공간이 부족해요. 다른 파일을 정리해 공간을 만든 뒤 다시 찾아 주세요.",
  oom: LENS_OUT_OF_MEMORY,
  worker_crashed: LENS_OUT_OF_MEMORY,
  app_restarted: LENS_INTERRUPTED,
  stale_worker: LENS_INTERRUPTED,
};

/**
 * 렌즈 섹션이 비어 있는 이유를 설명하고 실행 길을 준다. `extractionStatus`가
 * null이면 이 처리 버전에서 추출을 돌린 적이 없다는 뜻 — 업로드에서 미뤘거나
 * 워커에 렌즈 모델이 없다. 'done'이면 돌렸는데 뽑을 게 없었던 것이라 아무것도
 * 그리지 않는다(0건이면 섹션이 스스로 사라진다는 제품 원칙 유지).
 */
function LensState({
  meetingStatus,
  status,
  error,
  onExtract,
  extracting,
  onCancel,
}: {
  meetingStatus: Meeting["status"];
  status: LensExtractionStatus | null;
  error: JsonError | null;
  onExtract: () => void;
  extracting: boolean;
  onCancel: () => void;
}) {
  if (status === "done") return null;
  if (status === "queued" || status === "running" || extracting) {
    return (
      <Section>
        <div
          role="status"
          aria-busy="true"
          className="flex items-baseline gap-3"
        >
          <p className="text-sm text-[color:var(--text-muted)]">
            할 일과 결정을 찾고 있어요
          </p>
          {(status === "queued" || status === "running") && (
            <button
              type="button"
              onClick={onCancel}
              className="cursor-pointer rounded-xs text-xs font-medium text-[color:var(--text-link)] outline-none hover:underline active:translate-y-[0.5px] focus-visible:[box-shadow:var(--focus-ring)]"
            >
              취소
            </button>
          )}
        </div>
      </Section>
    );
  }
  // 처리 전 409 안내는 요약 블록이 이미 한다.
  if (meetingStatus !== "done") return null;
  const failed = status === "failed";
  const hint = failed ? LENS_FAILURE_HINT[error?.code ?? ""] : undefined;
  // 같은 녹음이면 다시 찾아도 같은 자리에서 진다.
  const retryable = !failed || error?.code !== "llm_context_exceeded";
  return (
    <Section>
      <div
        className="flex flex-col items-start gap-2"
        {...(failed ? { role: "alert" } : {})}
      >
        <p
          className={cn(
            "text-sm",
            failed
              ? "text-[color:var(--text-secondary)]"
              : "text-[color:var(--text-faint)]",
          )}
        >
          {!failed
            ? "아직 할 일과 결정을 찾지 않았어요."
            : error?.code === "cancelled"
              ? "할 일과 결정 찾기를 취소했어요."
              : "할 일과 결정을 찾지 못했어요."}
        </p>
        {hint && (
          <p className="text-xs text-[color:var(--text-secondary)]">{hint}</p>
        )}
        {retryable && (
          <button
            type="button"
            onClick={onExtract}
            className="cursor-pointer rounded-xs text-xs font-medium text-[color:var(--text-link)] outline-none hover:underline active:translate-y-[0.5px] focus-visible:[box-shadow:var(--focus-ring)]"
          >
            {failed ? "다시 찾기" : "지금 찾기"}
          </button>
        )}
      </div>
    </Section>
  );
}

function SummaryState({
  meetingStatus,
  status,
  error,
  onRegenerate,
  regenerating,
  onCancel,
}: {
  meetingStatus: Meeting["status"];
  status: Meeting["summaryStatus"];
  error: Meeting["summaryError"];
  onRegenerate: () => void;
  regenerating: boolean;
  onCancel: () => void;
}) {
  if (status === "queued" || status === "running" || regenerating) {
    return (
      <Section>
        <div
          role="status"
          aria-busy="true"
          className="flex items-baseline gap-3"
        >
          <p className="text-sm text-[color:var(--text-muted)]">
            요약을 만들고 있어요
          </p>
          {/* regenerating만 true면(응답 전) 아직 잡이 없어 취소가 409다 — 서버 상태에서만 */}
          {(status === "queued" || status === "running") && (
            <button
              type="button"
              onClick={onCancel}
              className="cursor-pointer rounded-xs text-xs font-medium text-[color:var(--text-link)] outline-none hover:underline active:translate-y-[0.5px] focus-visible:[box-shadow:var(--focus-ring)]"
            >
              취소
            </button>
          )}
        </div>
      </Section>
    );
  }
  // 처리 전 요약 요청은 서버가 늘 409로 거부한다.
  if (meetingStatus !== "done") {
    return (
      <Section>
        <p className="text-sm text-[color:var(--text-faint)]">
          대화 처리가 끝나야 요약을 만들 수 있어요.
        </p>
      </Section>
    );
  }
  if (status === "failed") {
    return (
      <Section>
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-sm text-[color:var(--text-muted)]">
            {error?.code === "cancelled"
              ? "요약을 취소했어요."
              : "요약을 만들지 못했어요."}
          </p>
          {/* 사유가 없으면 아무것도 그리지 않는다 — 예전 상태 엔드포인트는
              flat string이라 "실패"만 알고 이유를 실을 자리가 없었다. */}
          {(error?.message || error?.code) && (
            <p className="text-xs text-[color:var(--text-faint)]">
              {error.message ?? error.code}
            </p>
          )}
          <button
            type="button"
            onClick={onRegenerate}
            className="cursor-pointer rounded-xs text-xs font-medium text-[color:var(--text-link)] outline-none hover:underline active:translate-y-[0.5px] focus-visible:[box-shadow:var(--focus-ring)]"
          >
            요약 다시 만들기
          </button>
        </div>
      </Section>
    );
  }
  // status === null — 현재 처리 버전의 요약이 없는 회의(업로드·녹음에서 "나중에
  // 실행"을 골랐거나, 이 회의가 그 전에 처리됨).
  // 빈 화면 대신 만들 길을 준다.
  return (
    <Section>
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-[color:var(--text-faint)]">
          아직 요약이 없어요.
        </p>
        <button
          type="button"
          onClick={onRegenerate}
          className="cursor-pointer rounded-xs text-xs font-medium text-[color:var(--text-link)] outline-none hover:underline active:translate-y-[0.5px] focus-visible:[box-shadow:var(--focus-ring)]"
        >
          요약 만들기
        </button>
      </div>
    </Section>
  );
}

type InsightPaneProps = {
  meeting: Meeting;
  lenses: Partial<Record<LensKind, LensEntry[]>>;
  tab: string;
  onTab: (tab: string) => void;
  onToggle: (id: string, done: boolean) => void;
  onDismiss: (id: string) => void;
  onOpenLens: (lens: LensKind) => void;
  onJumpSegment: (utteranceId: string) => void;
  onRegenerateSummary: () => void;
  summaryModel: SummaryModel | undefined;
  onSummaryModelChange: (model: SummaryModel) => void;
  regenerating: boolean;
  /** 현재 처리 버전의 렌즈 추출 상태. null = 이 버전에서 돌린 적 없음. */
  lensExtractionStatus: LensExtractionStatus | null;
  /** 마지막 추출이 실패·취소된 이유. 상태 응답이 아직 없거나 실패가 아니면 null. */
  lensExtractionError: JsonError | null;
  onExtractLenses: () => void;
  extracting: boolean;
  onCancelSummary: () => void;
  onCancelLenses: () => void;
  onRenameSpeaker: (speakerId: string) => void;
  onReassignSpeaker: (speakerId: string) => void;
};

export function InsightPane({
  meeting,
  lenses,
  tab,
  onTab,
  onToggle,
  onDismiss,
  onOpenLens,
  onJumpSegment,
  onRegenerateSummary,
  summaryModel,
  onSummaryModelChange,
  regenerating,
  lensExtractionStatus,
  lensExtractionError,
  onExtractLenses,
  extracting,
  onCancelSummary,
  onCancelLenses,
  onRenameSpeaker,
  onReassignSpeaker,
}: InsightPaneProps) {
  const settled = meeting.summaryStatus === "done" && !regenerating;
  return (
    <aside
      aria-label="인사이트"
      className="flex w-[var(--rail-insight)] shrink-0 flex-col overflow-hidden border-l border-border bg-[var(--surface-panel)]"
    >
      <Tabs
        value={tab}
        onValueChange={onTab}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        <div className="flex shrink-0 items-center border-b border-[color:var(--border-subtle)] bg-[var(--surface-card)] px-3 pt-1">
          <TabsList className="border-b-0">
            <TabsTrigger value="summary" data-tour="insight-tab-summary">
              요약
            </TabsTrigger>
            <TabsTrigger value="notes" data-tour="insight-tab-note">
              메모
            </TabsTrigger>
          </TabsList>
          {tab === "summary" && settled && (
            <IconButton
              label="요약 다시 만들기"
              size="sm"
              className="ml-auto"
              onClick={onRegenerateSummary}
            >
              <Icon name="sparkles" size={14} />
            </IconButton>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <TabsContent value="summary" className="mt-0">
            {settled ? (
              <SummarySegments
                segments={meeting.segments}
                onJump={onJumpSegment}
              />
            ) : (
              <SummaryState
                meetingStatus={meeting.status}
                status={meeting.summaryStatus}
                error={meeting.summaryError}
                onRegenerate={onRegenerateSummary}
                regenerating={regenerating}
                onCancel={onCancelSummary}
              />
            )}
            <div data-tour="lens-section">
              <Todos
                lenses={lenses}
                meeting={meeting}
                onToggle={onToggle}
                onMore={() => onOpenLens("action")}
                onJump={onJumpSegment}
                onDismiss={onDismiss}
              />
              <LensSection
                kind="decision"
                items={lenses.decision ?? []}
                marker={<CheckCircle />}
                meeting={meeting}
                onMore={() => onOpenLens("decision")}
                onJump={onJumpSegment}
                onDismiss={onDismiss}
              />
              <LensSection
                kind="promise"
                items={lenses.promise ?? []}
                marker={<Icon name="handshake" size={16} />}
                meeting={meeting}
                onMore={() => onOpenLens("promise")}
                onJump={onJumpSegment}
                onDismiss={onDismiss}
              />
              <LensState
                meetingStatus={meeting.status}
                status={lensExtractionStatus}
                error={lensExtractionError}
                onExtract={onExtractLenses}
                extracting={extracting}
                onCancel={onCancelLenses}
              />
            </div>
            {settled && <TopicList topics={meeting.topics} />}
            <Attendees
              meeting={meeting}
              onRename={onRenameSpeaker}
              onReassign={onReassignSpeaker}
            />
            {meeting.status === "done" && (
              <div className="flex items-center gap-2 px-3 py-3">
                <span className="text-xs whitespace-nowrap text-[color:var(--text-muted)]">
                  요약 다시 만들 때 모델
                </span>
                <Select
                  value={summaryModel}
                  onValueChange={(v) => onSummaryModelChange(v as SummaryModel)}
                >
                  <SelectTrigger aria-label="요약 모델" size="sm">
                    <SelectValue placeholder="전역 설정" />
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
            )}
          </TabsContent>
          <TabsContent value="notes" className="mt-0">
            <NotePane meetingId={meeting.id} />
          </TabsContent>
        </div>
      </Tabs>
    </aside>
  );
}
