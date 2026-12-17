import * as fs from "fs";
import * as path from "path";
import { stripComments } from "../structure/source";

const REPO = path.join(__dirname, "..", "..", "..");

/** 저장소 루트 기준 경로의 파일. 없으면 경로를 담아 던진다. */
export function readPeer(repoRel: string): string {
  const file = path.join(REPO, repoRel);
  if (!fs.existsSync(file)) throw new Error(`계약 상대 파일이 없다: ${repoRel}`);
  return fs.readFileSync(file, "utf8");
}

/** `readPeer`에서 `//`·`/* *\/` 주석을 걷어낸 코드. 주석 안의 글자를 계약으로 읽지 않게 한다(문자열 리터럴은 남는다). */
export function readPeerCode(repoRel: string): string {
  return stripComments(readPeer(repoRel));
}

/**
 * `re`의 첫 캡처 그룹. 매치가 정확히 하나가 아니면 `what`을 담아 던진다 — 상대가 이름을 바꿔 못 찾는 것을
 * 통과로 두면 검사가 조용히 사라진다.
 */
export function extractOne(text: string, re: RegExp, what: string): string {
  const all = [...text.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`))];
  if (all.length !== 1) throw new Error(`${what}: 매치가 ${all.length}개다 (정확히 1개여야 한다) — ${re}`);
  const value = all[0][1];
  if (value === undefined) throw new Error(`${what}: 캡처 그룹이 없다 — ${re}`);
  return value;
}
