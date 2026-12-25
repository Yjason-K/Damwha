import * as React from "react";

import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { Switch } from "@/shared/ui/switch";
import { toast } from "@/shared/ui/use-toast";

import { useMeetingLenses } from "../api/lenses";
import { mapMeetingLenses } from "../api/mappers";
import { useMeetingNote } from "../api/notes";
import type { Meeting } from "../model/types";
import { buildSummaryExport, type SummarySource } from "../lib/export-summary";
import {
  buildTranscriptExport,
  exportFilename,
  transcriptHeader,
  type ExportFormat,
} from "../lib/export-transcript";

/**
 * srt에서 시간 토글을 숨기는 이유: 자막 규격이 시각을 요구하므로 끌 수 있는 것처럼
 * 보이면 거짓말이 된다.
 */

export type ExportMeeting = SummarySource &
  Pick<Meeting, "id" | "date" | "utterances">;

type ExportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meeting: ExportMeeting;
};

const FORMATS: { value: ExportFormat; label: string }[] = [
  { value: "txt", label: "TXT" },
  { value: "srt", label: "SRT" },
];

type ExportContent = "transcript" | "summary";

const CONTENTS: { value: ExportContent; label: string }[] = [
  { value: "transcript", label: "전사" },
  { value: "summary", label: "요약" },
];

const MIME: Record<ExportFormat | "md", string> = {
  txt: "text/plain;charset=utf-8",
  srt: "application/x-subrip;charset=utf-8",
  md: "text/markdown;charset=utf-8",
};

export function ExportDialog({
  open,
  onOpenChange,
  meeting,
}: ExportDialogProps) {
  const [content, setContent] = React.useState<ExportContent>("transcript");
  const [format, setFormat] = React.useState<ExportFormat>("txt");
  const [timestamps, setTimestamps] = React.useState(true);
  const [speakers, setSpeakers] = React.useState(true);
  const [withLenses, setWithLenses] = React.useState(true);
  // 메모는 혼자 보려고 적은 것일 수 있어 켤 때만 넣는다.
  const [withNote, setWithNote] = React.useState(false);

  const summary = content === "summary";
  const lenses = useMeetingLenses(
    open && summary && withLenses ? meeting.id : undefined,
  );
  const note = useMeetingNote(
    open && summary && withNote ? meeting.id : undefined,
  );
  const failed = [
    withLenses && lenses.isError && "할 일·결정·약속",
    withNote && note.isError && "메모",
  ].filter(Boolean);
  const ready = summary
    ? (!withLenses || lenses.isSuccess) && (!withNote || note.isSuccess)
    : meeting.utterances.length > 0;

  const build = () => {
    if (summary) {
      return buildSummaryExport(meeting, {
        lenses: withLenses
          ? mapMeetingLenses(lenses.data?.items ?? [], meeting.speakers)
          : {},
        note: withNote ? (note.data?.body_md ?? "") : "",
      });
    }
    const body = buildTranscriptExport(meeting, format, {
      timestamps,
      speakers,
    });
    return format === "txt" ? transcriptHeader(meeting) + body : body;
  };

  const handleExport = () => {
    const kind = summary ? "md" : format;
    const url = URL.createObjectURL(new Blob([build()], { type: MIME[kind] }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = exportFilename(meeting, kind);
    anchor.click();
    URL.revokeObjectURL(url);
    onOpenChange(false);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(build());
    } catch {
      toast({ variant: "error", title: "복사하지 못했어요." });
      return;
    }
    toast({ variant: "success", title: "클립보드에 복사했어요." });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>회의 내용 내보내기</DialogTitle>
          <DialogDescription>
            “{meeting.title}” 회의를 파일로 저장하거나 복사해요.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <SegmentedControl
            options={CONTENTS}
            value={content}
            onChange={setContent}
            aria-label="내보낼 내용"
          />

          {summary ? (
            <div className="flex flex-col gap-3">
              <Switch
                label="할 일·결정·약속 포함"
                checked={withLenses}
                onChange={(e) => setWithLenses(e.currentTarget.checked)}
              />
              <Switch
                label="메모 포함"
                checked={withNote}
                onChange={(e) => setWithNote(e.currentTarget.checked)}
              />
              <p className="text-xs text-[color:var(--text-muted)]">
                Markdown 파일로 저장해요. AI가 만든 내용이라 틀릴 수 있어요.
                보내기 전에 원문과 대조해 주세요.
              </p>
              {failed.length ? (
                <p
                  role="alert"
                  className="text-xs text-[color:var(--red-text)]"
                >
                  {failed.join(", ")} 내용을 불러오지 못했어요. 끄거나 잠시 후
                  다시 시도해 주세요.
                </p>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <SegmentedControl
                options={FORMATS}
                value={format}
                onChange={setFormat}
                aria-label="파일 형식"
              />
              {format === "txt" && (
                <Switch
                  label="시간 기록 포함"
                  checked={timestamps}
                  onChange={(e) => setTimestamps(e.currentTarget.checked)}
                />
              )}
              <Switch
                label="화자 이름 포함"
                checked={speakers}
                onChange={(e) => setSpeakers(e.currentTarget.checked)}
              />
            </div>
          )}
        </div>

        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="secondary">
              취소
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="secondary"
            disabled={!ready}
            onClick={() => void handleCopy()}
          >
            복사
          </Button>
          <Button type="button" disabled={!ready} onClick={handleExport}>
            내보내기
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
