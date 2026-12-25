import { useSpeakers } from "@/features/speaker/api/speakers";
import { RenameSpeakerDialog } from "@/features/speaker/ui/rename-speaker-dialog";

import type { Meeting } from "../model/types";
import { ResolveDialog } from "./resolve-dialog";

export type SpeakerEdit = { kind: "rename" | "reassign"; speakerId: string };

export function EditSpeakerDialogs({
  meeting,
  edit,
  onClose,
}: {
  meeting: Meeting;
  edit: SpeakerEdit | null;
  onClose: () => void;
}) {
  const speakers = useSpeakers();
  const speaker = speakers.data?.find((s) => s.id === edit?.speakerId);
  if (!edit || !speaker) return null;

  const close = (open: boolean) => {
    if (!open) onClose();
  };
  if (edit.kind === "rename") {
    return <RenameSpeakerDialog open onOpenChange={close} speaker={speaker} />;
  }
  return (
    <ResolveDialog
      open
      onOpenChange={close}
      meeting={meeting}
      speaker={speaker}
    />
  );
}
