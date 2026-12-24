import type { SpeakerItem } from "../api/speakers";

const normalize = (name: string) => name.trim().normalize("NFC").toLowerCase();

export function findSameName(
  speakers: SpeakerItem[],
  name: string,
): SpeakerItem | undefined {
  const key = normalize(name);
  return speakers.find((s) => normalize(s.name) === key);
}
