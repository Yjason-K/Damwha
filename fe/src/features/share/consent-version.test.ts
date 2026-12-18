// 사용자가 동의한 문구는 consent_version 숫자로만 서버에 남는다. 문구를 바꾸고 버전을 그대로 두면 옛 동의가
// 새 문구에 대한 동의로 기록된다. 그래서 버전마다 문구의 해시를 표에 둔다.
// 표는 행을 더하기만 한다. 옛 행을 고치지 않는 것은 테스트로 못 막으므로(같은 커밋에서 문구와 해시를 함께
// 바꾸면 통과한다) 리뷰 규칙이다. 버전을 올릴 때는 버전 1을 박아 둔 테스트도 고친다: contracts
// test/share.test.cjs, be test/shares.e2e-spec.ts·test/shares-lifecycle.e2e-spec.ts,
// fe features/share/api/share.test.tsx(옛 버전 거절 케이스는 그대로 둔다).
import { createHash } from "node:crypto";
import { SHARE_CONSENT_VERSION } from "@damwha/contracts";
import { expect, test } from "vitest";
import { share as en } from "@/shared/i18n/locales/en/share";
import { share as ko } from "@/shared/i18n/locales/ko/share";

const CONSENT_HASHES: Record<number, string> = {
  1: "f17b4b5326881b41d9082cc8958c05e9c7eab053d02de3f02cd63d550c40e0fb",
};

const CONSENT_KEYS = ["consent", "notice", "transcriptAck", "transcriptWarning"] as const;

function consentHash(): string {
  const tuples = (
    [
      ["en", en],
      ["ko", ko],
    ] as const
  ).flatMap(([locale, dict]) => CONSENT_KEYS.map((key) => [locale, key, dict.dialog[key]]));
  return createHash("sha256").update(JSON.stringify(tuples)).digest("hex");
}

test("동의 문구를 바꾸면 SHARE_CONSENT_VERSION을 올리고 표에 행을 더한다(표는 행을 더하기만 한다)", () => {
  expect(CONSENT_HASHES[SHARE_CONSENT_VERSION]).toBe(consentHash());
});
