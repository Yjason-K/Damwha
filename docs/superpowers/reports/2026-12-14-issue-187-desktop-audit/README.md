# #187 desktop 주석 점검 기록 (2026-12-14, 기준 커밋 `5294520a`)

[spec](../../specs/2026-12-14-issue-187-desktop-comment-cleanup-design.md)이 가리키는 블록 단위 분류표다. 읽기만 한 점검의
날 산출물이고, 이후에 고치지 않는다(dated snapshot). 적용 PR이 판정을 바꾸면 그 PR 본문에 적는다.

| 파일 | 무엇 |
| --- | --- |
| `BRIEF-desktop1.md`, `BRIEF-desktop2.md` | 분류 지침 (desktop 2는 desktop 1에서 배운 것을 더했다) |
| `desktop*/g*.md` | 서브에이전트 패스 — 파일별 `| 줄 범위 | 분류 | 요지 | 비고 |` 표. **B✓의 근거 테스트 위치와 B의 검사 후보가 여기 있다** |
| `desktop1/codex-g1g3.md` | codex 전체 분류 — `worker-shutdown.ts`·`worker-discovery.ts`·`config-reload.ts` 세 파일 대조용 |
| `desktop*/codex2-*.md` | codex 패스 — D⚠·C·동작 결함만. 알려진 항목은 빼고 찾게 했다 |
| `desktop*/REPORT-*.md` | #187에 올린 종합 보고와 같은 내용 |

묶음 → 파일:
- desktop 1: `g1` services(supervisor·worker-shutdown·worker-discovery·worker·failure·specs), `g2` services(types·model-readiness·embed·embed-probe)·postgres, `g3` config·`process/orphans`, `g4` process(나머지)·`services/api*`. codex2 `a`~`d`가 같은 순서다.
- desktop 2: `g1` main.ts·메인 창·메뉴·렌더러, `g2` 종료·회수·복원(app), `g3` 서비스 수명주기·상태 창·회의 감지, `g4` diagnostics·update·dev·i18n, `g5` 셸·녹음 브리지·프로토콜·알약·감지 창.

주의:
- 블록 수는 근사치이고, 두 패스의 A·B✓·D 경계는 자주 갈린다(처리 결과는 비슷하다 — 규칙 문장은 지우고 왜는 남긴다).
- 서브에이전트 표의 줄 번호는 `5294520a` 기준이다. 앞 PR이 머지되면 밀리므로 내용으로 찾는다.
- codex 표의 "버그" 행은 코드로 확인한 것만 #188·#189에 올렸다. 표에 남은 나머지는 미확인이다.
