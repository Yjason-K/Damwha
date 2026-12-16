# #187 be/src 주석 점검 기록 (2026-12-16, 기준 커밋 `e0fddf45`)

be/src 주석 정리 spec이 가리키는 블록 단위 분류표다. 읽기만 한 점검의 날 산출물이고, 이후에 고치지 않는다(dated snapshot).
적용 PR이 판정을 바꾸면 그 PR 본문에 적는다.

| 파일 | 무엇 |
| --- | --- |
| `BRIEF-be.md` | 분류 지침 |
| `REPORT-be.md` | 1차 점검(`51886327` 기준) 종합 보고 — [#187 코멘트](https://github.com/Yjason-K/Damwha/issues/187#issuecomment-7755364113)와 같은 내용 |
| `codex-be.md` | 1차 점검의 codex 패스 — D⚠·C·동작 결함만 |
| `g1.md`~`g4.md` | 서브에이전트 블록 단위 표 `| 줄 범위 | 분류 | 요지 | 비고 |`. B✓의 근거 테스트 위치와 B의 검사 후보가 여기 있다 |

묶음 → 디렉터리:
- `g1` live, storage
- `g2` shares, system, access, common, config, http, database, health, main.ts, app.module.ts
- `g3` meetings, jobs, speakers, search, saved-utterances, folders, notes, tags
- `g4` lenses, models, integrations, contracts, settings, summary

| 묶음 | A | B | B✓ | C | D | D⚠ | 블록 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| g1 | 22 | 6 | —¹ | 7 | 87 | 18 | 140 |
| g2 | 17 | 4 | 77 | 6 | 92 | 16 | 212 |
| g3 | 13 | 7 | 65 | 5 | 33 | 13 | 136 |
| g4 | 34 | 6 | 67 | 4 | 35 | 15 | 161 |

¹ g1은 규칙과 근거가 한 블록에 섞인 경우를 D로 두고 비고에 강제하는 테스트 위치를 적었다(약 50행). 처리는 B✓와 같다.

주의:
- 블록 수는 근사치다. 묶음마다 행을 쪼갠 기준이 조금씩 다르다.
- 줄 번호는 `e0fddf45` 기준이다. 앞 PR이 머지되면 밀리므로 내용으로 찾는다.
- "곁가지 — 동작 의심"의 확정 표시는 서브에이전트 판정이다. 이슈로 올리기 전에 호출처(fe·desktop·cli)와 원 설계를 확인한다(#212 오판).
- 범위 밖 발견: fe `pcm-convert.ts:5`의 "서버가 파일 크기만으로 다음 오프셋을 안다"는 낡았다(g1). fe 점검 때 반영한다.
