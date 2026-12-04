import * as React from "react";

import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { useSamplePlayer } from "@/shared/lib/use-sample-player";
import { useSpeakers, type SpeakerItem } from "@/features/speaker/api/speakers";
import { SpeakerRow } from "@/features/speaker/ui/speaker-row";
import { EnrollSpeakerDialog } from "@/features/speaker/ui/enroll-speaker-dialog";
import { toErrorMessage } from "@/features/speaker/ui/error";

function PlusIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function MicIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="6" y="1.5" width="4" height="8" rx="2" />
      <path d="M3.5 7.5a4.5 4.5 0 009 0M8 12v2.5" />
    </svg>
  );
}

/** 목록 로딩 상태. */
function LoadingState() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="flex flex-col items-center gap-3 py-16 text-[color:var(--text-muted)]"
    >
      <span
        aria-hidden="true"
        className="size-6 animate-spin rounded-full border-2 border-current border-r-transparent"
      />
      <span className="text-sm">화자 목록을 불러오는 중이에요…</span>
    </div>
  );
}

/** 목록 조회 실패 상태. */
function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <Card padding="lg" className="flex flex-col items-center gap-3 text-center">
      <p className="text-base font-medium text-foreground">
        화자 목록을 불러오지 못했어요.
      </p>
      <p className="text-sm text-[color:var(--text-muted)]">{message}</p>
      <Button variant="secondary" onClick={onRetry}>
        다시 시도
      </Button>
    </Card>
  );
}

/**
 * 화자가 하나도 없을 때의 안내. 등록 버튼은 두지 않는다 — 헤더의 "화자 등록"과 같은
 * 버튼이 한 화면에 두 번 뜨었다.
 */
function EmptyState() {
  return (
    <Card
      padding="lg"
      className="flex flex-col items-center gap-4 py-14 text-center"
    >
      <span
        aria-hidden="true"
        className="flex size-12 items-center justify-center rounded-full bg-[var(--accent-2)] text-[color:var(--accent-text)] [&_svg]:size-6"
      >
        <MicIcon />
      </span>
      <div className="flex flex-col gap-1">
        <h2 className="text-h2 font-semibold text-foreground">
          아직 등록된 화자가 없어요
        </h2>
        <p className="text-sm text-[color:var(--text-muted)]">
          화자를 등록하면 회의에서 목소리를 자동으로 식별할 수 있어요.
        </p>
      </div>
    </Card>
  );
}

function SpeakerSection({
  title,
  description,
  speakers,
  tintOf,
  player,
}: {
  title: string;
  description?: string;
  speakers: SpeakerItem[];
  tintOf: (id: string) => number;
  player: ReturnType<typeof useSamplePlayer>;
}) {
  if (speakers.length === 0) return null;
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h2 className="flex items-center gap-2 text-h3 font-semibold text-foreground">
          {title}
          <span className="font-mono text-xs text-[color:var(--text-faint)]">
            {speakers.length}
          </span>
        </h2>
        {description ? (
          <p className="text-sm text-[color:var(--text-muted)]">
            {description}
          </p>
        ) : null}
      </div>
      <ul className="flex flex-col gap-2">
        {speakers.map((speaker) => (
          <li key={speaker.id}>
            <SpeakerRow
              speaker={speaker}
              tint={tintOf(speaker.id)}
              playing={player.playingId === speaker.id}
              onToggleSample={() => {
                if (speaker.sample) player.toggle(speaker.id, speaker.sample);
              }}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * 화자 관리 페이지 — 목록 조회 + 등록/이름 변경/병합/삭제. 회의에서 자동으로 찾은 화자
 * (provisional)는 "확인 필요"로 따로 모아 등장 회의와 병합 후보를 보인다.
 */
export function SpeakersPage() {
  const [enrollOpen, setEnrollOpen] = React.useState(false);
  const speakers = useSpeakers();
  // 목록 전체가 <audio> 하나를 공유한다 — 한 번에 한 화자만 들린다.
  const player = useSamplePlayer();
  // 아바타 색은 섹션이 아니라 전체 목록 순서로 정한다 — 섹션을 나눠도 화자마다 색이 그대로다.
  const tintOf = (id: string) =>
    (speakers.data?.findIndex((s) => s.id === id) ?? 0) + 1;

  return (
    <main
      data-tour="speakers-page"
      className="col-start-2 h-full overflow-y-auto bg-background text-foreground"
    >
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-10">
        <header className="flex items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-h1 font-semibold text-foreground">화자 관리</h1>
            <p className="text-base text-[color:var(--text-muted)]">
              등록된 화자의 목소리를 관리하고 새 화자를 추가할 수 있어요.
            </p>
          </div>
          <Button iconLeft={<PlusIcon />} onClick={() => setEnrollOpen(true)}>
            화자 등록
          </Button>
        </header>

        {speakers.isPending ? (
          <LoadingState />
        ) : !speakers.data ? (
          // 데이터가 없을 때만 오류다 — 재조회 실패가 보이던 목록을 덮지 않는다 (이슈 100).
          <ErrorState
            message={toErrorMessage(speakers.error)}
            onRetry={() => {
              void speakers.refetch();
            }}
          />
        ) : speakers.data.length === 0 ? (
          <EmptyState />
        ) : (
          <>
            <SpeakerSection
              title="확인 필요"
              description="회의에서 자동으로 찾은 목소리예요. 이미 있는 사람이면 병합하고, 새 사람이면 이름을 지어 주세요."
              speakers={speakers.data.filter((s) => s.status === "provisional")}
              tintOf={tintOf}
              player={player}
            />
            <SpeakerSection
              title="등록된 화자"
              speakers={speakers.data.filter((s) => s.status !== "provisional")}
              tintOf={tintOf}
              player={player}
            />
          </>
        )}
      </div>

      {player.element}
      <EnrollSpeakerDialog open={enrollOpen} onOpenChange={setEnrollOpen} />
    </main>
  );
}
