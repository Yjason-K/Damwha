# 주석 분류 점검 (이슈 #187, 소형 패키지: cli·share·packages·site) — 공통 지침

레포: /Users/jason/projects/Damwha2 (커밋 4de64b7e). **읽기만 한다. 지정된 출력 파일 외에는 어떤 파일도 고치지 않는다.**
배경: 에이전트가 쓴 코드에서 주석은 다음 에이전트가 따라 할 선례가 된다. 주석으로만 적힌 규칙은 기계 검사로 옮기고,
우회 정당화는 근본 수정 후보로 뽑고, 코드 반복은 지운다. 이번은 그 전 단계인 **블록 단위 분류표**다. 적용 PR이 이 표를 보고 블록마다 처리한다.
선례: fe/src 점검(`docs/superpowers/reports/2026-12-17-issue-187-fe-audit/f4.md`)과 같은 형식이다. 먼저 훑어 형식을 맞춘다. 각 패키지의 README·CLAUDE.md(`cli/README.md`, `share/README.md`, `site/README.md`)와 루트 CLAUDE.md의 패키지 설명을 읽고 시작한다.

## 대상
`cli/`·`share/`·`packages/`·`site/` 아래 소스(`.ts`·`.tsx`·`.mts`·`.js`·`.mjs`·`.css`·`.astro`, 설정 파일 포함). `dist/`·`node_modules/`·생성물은 제외. `*.test.*`·`*.spec.*`·`test/`·`tests/` 파일은 제외한다(테스트는 B✓ 근거로만 읽는다). 각 묶음의 파일 목록은 디스패치 지시에 있다.

## 단위
- "주석 블록" = 연속된 `//` 줄 묶음, `/* */`·JSDoc 블록 하나, JSX의 `{/* */}` 하나, CSS의 `/* */` 하나, Astro·HTML의 `<!-- -->` 하나. 코드 줄 끝 꼬리 주석도 하나의 블록.
- 한 블록 안에 성격이 다른 문장이 섞여 있으면 문장 단위로 쪼개 각각 분류한다(줄 범위를 나눠 적는다).
- `eslint-disable*`·`@ts-expect-error`·`@ts-ignore` 같은 지시문은 블록으로 센다. 이유가 붙어 있으면 그 이유를 분류한다(C 후보가 많다).

## 분류 (판정 질문: "이 주석의 내용을 검사로 만들 수 있는가?")
- **A 코드 반복**: 코드·이름·타입을 읽으면 아는 내용. 컴포넌트·훅 이름을 풀어 쓴 JSDoc, prop 이름을 되풀이하는 설명. → 삭제 대상.
- **B 강제 가능**: 지켜야 할 규칙·불변식인데 주석으로만 적혀 있다. → 검사로 옮길 대상.
  - 이미 테스트(각 패키지의 테스트, 또는 be/test·desktop/tests·fe의 대조 테스트)나 타입·lint가 그 규칙을 강제하면 **B✓**로 표시하고
    강제하는 위치 `file:line`(또는 테스트 이름)을 적는다. grep으로 실제로 찾은 것만 적는다.
- **C 우회 정당화**: 바른 수정을 하지 않은 이유. `workaround`·`임시`·`hack`·"나중에"·"Phase N에서", 이유가 붙은 setTimeout·재시도·폴링 간격·여유값,
  `eslint-disable`·`@ts-expect-error`·`as`·`any` 옆 변명, "원래는 X여야 하지만 Y 때문에 Z". → 근본 수정 후보.
- **D 표현 불가한 왜**: 외부 제약(Node·브라우저 WebCrypto·MCP SDK·Astro·Cloudflare·React·esbuild 동작), 사고 이력, 실측 근거, 의도된 제품·디자인 정책(패키지 README, `docs/superpowers/specs/`, `fe/DESIGN.md`). → 유지.
  - 지금 코드와 다르면 **D⚠**. 반드시 실제 코드를 열어 대조하고 근거 `file:line`을 적는다.
    **다른 런타임·패키지(be/src, be/worker, desktop/src, fe/src, 다른 패키지)에 대한 주장도
    그 코드를 열어 대조한다** — 앞선 점검에서 가장 많이 놓친 종류다. be HTTP API 모양(cli가 부른다), 공유 봉투·페이로드(be가 암호화, 뷰어가 복호화), fe CSS·토큰(site가 sync한다)에 대한 주장은 상대 코드로 확인한다.

경계 판정 규칙:
- 라이브러리·브라우저 때문에 다른 길이 없으면 C가 아니라 D. 의도된 제품 정책이면 C가 아니라 D. 원 설계 문서(`docs/superpowers/specs/`, 패키지 README)에 적힌 정책이면 D.
- 사고 이력이지만 그 교훈이 검사 가능한 불변식이면 B로 적고 "B/D 경계"라고 메모.
- 이 레포는 사고 이력을 주석에 남기는 문화라 D가 많아도 괜찮다. 억지로 A/B로 밀지 않는다.
- 끊어진 참조(커밋 안 된 문서, 끝난 계획의 "Task N"·"Phase N" 번호, 옛 줄 번호, 없는 함수·컴포넌트 이름)는 D⚠.

## 검사 수단 (B 후보)
패키지마다 자기 테스트가 있다: `cli/` vitest, `share/` vitest(node + 뷰어 jsdom), `packages/contracts`·`share-format`·`share-view` 테스트, `site/` vitest(`scripts/sync-from-fe.test.mjs` 등), 각 패키지 `tsc`.
상대 패키지가 이 소스를 읽어 대조하는 테스트(be `test/structure.spec.ts`, desktop `tests/contracts/`, fe 테스트)도 B✓ 근거다. `@damwha/contracts`로 상수를 옮기는 것도 수단이다.
각 B마다 어떤 검사를 어느 파일에 둘지 한 줄로 쓴다.

## 실행 금지
테스트·빌드·dev 서버를 실행하지 않는다. 정적 읽기와 grep만 한다. 환경 변수를 출력하지 않는다.

## 출력
지정된 출력 파일 하나에 Markdown으로 쓴다(이 디렉터리 `docs/superpowers/reports/2026-12-18-issue-187-small-audit/`):
1. 머리에 범위·기준 커밋·약어(`C/` = `cli/`, `SH/` = `share/`, `P/` = `packages/`, `SI/` = `site/`, `F/` = `fe/src/`, `B/` = `be/src/`).
2. 파일별 절(`## <레포 루트 기준 경로>`)과 표: `| 줄 범위 | 분류 | 요지(한 줄) | 비고 |`
   - 비고: B면 검사 후보, B✓면 강제하는 테스트 위치, C면 무엇을 우회하는지 + 근본 수정 아이디어 + 난이도(소/중/대), D⚠면 무엇이 틀렸는지와 근거 file:line.
   - 주석이 없는 파일은 절 제목에 "(주석 없음)"만 적는다.
3. 맨 끝 요약: 분류별 블록 수와 대략의 주석 줄 수(표), B 전부(한 줄씩), C 전부(표), D⚠ 전부, "곁가지 — 동작 의심"
   (주석의 가정이 코드에서 깨지는 곳. 호출처·설계를 확인한 것만 확정으로 적고 나머지는 ?).

최종 답장에는 출력 파일 경로와 요약의 숫자 줄만 짧게 적는다. 확신 없는 항목은 "?"를 붙인다.
