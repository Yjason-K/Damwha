import { toast } from "@/shared/ui/use-toast";

/** 서버와 같은 기준(`audio/*`)으로 고른 파일을 거른다. 아니면 알리고 null을 돌려준다. */
export function acceptAudio(file: File | undefined): File | null {
  if (!file) return null;
  if (file.type.startsWith("audio/")) return file;
  toast({
    variant: "error",
    title: "오디오 파일만 올릴 수 있어요",
    description: file.name,
  });
  return null;
}
