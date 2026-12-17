# #187 fe/src 주석 점검 기록 (2026-12-17, 기준 커밋 `0b21d906`)

fe/src 주석 정리 spec이 가리킬 블록 단위 분류표다. 읽기만 한 점검의 원본 산출물이고, 이후에 고치지 않는다(dated snapshot).
적용 PR이 판정을 바꾸면 그 PR 본문에 적는다.

| 파일 | 무엇 |
| --- | --- |
| `BRIEF-fe.md` | 분류 지침 |
| `REPORT-fe.md` | 종합 보고 — #187 코멘트와 같은 내용 |
| `codex-fe.md` | codex 패스 — D⚠·C·동작 결함만 |
| `f1.md`~`f5.md` | 서브에이전트 블록 단위 표 `| 줄 범위 | 분류 | 요지 | 비고 |`. B✓의 근거 테스트 위치와 B의 검사 후보가 여기 있다 |

묶음 → 범위 (`fe/src/` 기준, `*.test.*`·`*.spec.*` 제외):
- `f1` `features/meeting/lib/`
- `f2` `features/meeting/ui/`, `features/meeting/model/`
- `f3` `features/meeting/api/`, `shared/{api,lib,config,i18n}/`, `app/`, `main.tsx`, `vite-env.d.ts`
- `f4` `pages/`, `shared/ui/`, `index.css`
- `f5` `features/{settings,demo,models,lens,speaker,share,saved-utterance,integrations,theme}/`

| 묶음 | A | B | B✓ | C | D | D⚠ | 블록 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| f1 | 29 | 8 | 131 | 0 | 57 | 11 | 236 |
| f2 | 47 | 7 | 71 | 4 | 64 | 12 | 205 |
| f3 | 48 | 5 | 63 | 6 | 114 | 14 | 250 |
| f4 | 53 | 13 | 42 | 3 | 59 | 4 | 174 |
| f5 | 34 | 13 | 92 | 3 | 90 | 8 | 240 |

주의:
- 블록 수는 근사치다. 묶음마다 행을 쪼갠 기준이 조금씩 다르다.
- D⚠는 서브에이전트 표(49)와 codex 패스(65)가 많이 갈린다. 적용 PR은 표와 `codex-fe.md`의 합집합을 쓴다.
- "곁가지 — 동작 의심"의 확정 표시는 서브에이전트·codex의 판정이다. `REPORT-fe.md`의 결함 ①~④와 타입 드리프트만 직접 재확인했다. 이슈로 올리기 전에 호출처와 원 설계를 확인한다(#212 오판).
- 주석 양 측정은 `//` 줄 + `/* */`·JSDoc·JSX `{/* */}`·CSS 주석 블록의 줄이다(`.ts`·`.tsx`·`.css`, 테스트 제외). 스크립트는 `REPORT-fe.md`에 있다.
