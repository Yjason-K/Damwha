# #187 be/worker 주석 점검 기록 (2026-12-16, 기준 커밋 `f05ae9a8`)

be/worker 주석 정리 spec이 가리킬 블록 단위 분류표다. 읽기만 한 점검의 원본 산출물이고, 이후에 고치지 않는다(dated snapshot).
적용 PR이 판정을 바꾸면 그 PR 본문에 적는다.

| 파일 | 무엇 |
| --- | --- |
| `BRIEF-worker.md` | 분류 지침 |
| `REPORT-worker.md` | 종합 보고 — #187 코멘트와 같은 내용 |
| `codex-worker.md` | codex 패스 — D⚠·C·동작 결함만 |
| `w1.md`~`w5.md` | 서브에이전트 블록 단위 표 `| 줄 범위 | 분류 | 요지 | 비고 |`. B✓의 근거 테스트 위치와 B의 검사 후보가 여기 있다 |

묶음 → 범위 (`be/worker/damwha_worker/` 기준):
- `w1` `__init__`, `__main__`, dispatch, jobs, errors, config, heartbeat, console, reaper, runtime_report, wiring, browser_guard, storage, output_language
- `w2` contracts, lens_client, summary_client, llm_server, llm_entry, llm_guard, embed_service, capabilities, inventory
- `w3` `db/`, `audio/`
- `w4` `models/`, `evaluation/`
- `w5` `pipeline/`

| 묶음 | A | B | B✓ | C | D | D⚠ | 블록 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| w1 | 69 | 14 | 61 | 6 | 65 | 7 | 222 |
| w2 | 24 | 10 | 58 | 5 | 62 | 4 | 163 |
| w3 | 61 | 5 | 43 | 0 | 49 | 8 | 166 |
| w4 | 36 | 2 | 36 | 6 | 112 | 7 | 199 |
| w5 | 55 | 6 | 50 | 4 | 62 | 3 | 180 |

주의:
- 블록 수는 근사치다. 묶음마다 행을 쪼갠 기준이 조금씩 다르다.
- D⚠는 서브에이전트 표(29)보다 codex 패스(80)가 훨씬 많다. 겹침은 약 15건이다. 적용 PR은 표와 `codex-worker.md`의 합집합을 쓴다.
- "곁가지 — 동작 의심"의 확정 표시는 서브에이전트·codex의 판정이다. `REPORT-worker.md`의 결함 ①~③만 직접 재확인했다. 이슈로 올리기 전에 호출처와 원 설계를 확인한다(#212 오판).
- 주석 양 측정은 `#` 줄 + AST docstring 줄이다(#187 본문 수치는 docstring을 빠뜨렸다).
