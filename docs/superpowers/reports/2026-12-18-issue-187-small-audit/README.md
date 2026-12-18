# #187 소형 패키지 주석 점검 기록 (2026-12-18, 기준 커밋 `4de64b7e`)

대상은 `cli/`, `share/`, `packages/{contracts,share-format,share-view}/`, `site/`다. 이 디렉터리는 앞으로 주석 정리 spec이 가리킬 블록 단위 분류표를 모은 곳이다. 읽기만 한 점검의 원본 산출물이고, 이후에 고치지 않는다(dated snapshot). 적용 PR이 판정을 바꾸면 그 PR 본문에 적는다.

| 파일 | 무엇 |
| --- | --- |
| `BRIEF-small.md` | 분류 지침. fe 지침(`2026-12-17-issue-187-fe-audit/BRIEF-fe.md`)을 이 패키지들에 맞게 고쳤다 |
| `REPORT-small.md` | 종합 보고. #187 코멘트와 같은 내용이다 |
| `codex-small.md` | codex 패스. D⚠·C·동작 결함만 다룬다 |
| `s1.md`~`s3.md` | 서브에이전트가 만든 블록 단위 표 `\| 줄 범위 \| 분류 \| 요지 \| 비고 \|`. B✓의 근거 테스트 위치와 B의 검사 후보가 여기 있다 |
| `measure-small.py` | 주석 양 측정 스크립트 |

묶음별 범위(테스트·`dist/` 제외):
- `s1` `cli/`
- `s2` `share/`, `packages/share-format/`, `packages/share-view/`
- `s3` `packages/contracts/`, `site/`

| 묶음 | A | B | B✓ | C | D | D⚠ | 블록 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| s1 | 18 | 6 | 48 | 1 | 15 | 0 | 88 |
| s2 | 8 | 4 | 48 | 0 | 10 | 4 | 74 |
| s3 | 4 | 4 | 13 | 1 | 33 | 4 | 59 |

주의:
- D⚠와 C는 서브에이전트 표와 codex 패스가 크게 갈린다. 서브에이전트는 D⚠ 8, C 2를 냈고, codex는 D⚠ 23, C 19를 냈다. 적용 PR은 두 결과의 합집합을 쓴다.
- codex가 "Confirmed"로 적은 결함 6건은 리드가 코드로 다시 확인했다(`REPORT-small.md` §4). "?"로 적은 5건은 확인하지 않았다.
