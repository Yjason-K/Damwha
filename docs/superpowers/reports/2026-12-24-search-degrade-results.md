# 의미 검색이 빠졌을 때의 검색 결과

- Spec: [`../specs/2026-12-24-search-degrade-design.md`](../specs/2026-12-24-search-degrade-design.md)
- Plan: [`../plans/2026-12-24-search-degrade.md`](../plans/2026-12-24-search-degrade.md)
- 브랜치: `fix/issue-290-search-degrade`

## 검증

| 명령 | 결과 |
|---|---|
| `pnpm exec jest --runInBand test/search` (be) | 18개 통과. 새 테스트는 수정 전 0건으로 실패 |
| `pnpm exec tsc --noEmit -p tsconfig.build.json` (be) | 오류 없음 |
| `pnpm test` (fe) | 1,205개 통과. 새 테스트는 수정 전 실패 |
| `pnpm exec tsc -b`, `pnpm lint` (fe) | 오류 없음. 이번 변경과 무관한 경고 1건 |

be 전체 테스트는 돌리지 않았다. 바꾼 함수는 검색에서만 쓴다.

화면은 데모 덤프(회의 3건, 발화 212개)를 올린 일회용 Postgres와 API, Vite로 확인했다. 데스크톱 앱이 아니라 1440px 폭의 브라우저에서 봤다.

## 완료 기준별 판정

- **C1 충족.** 임베딩을 끄면 팔레트에 안내가 뜨고, 켜면 사라진다.
- **C2 충족.** 앞의 두 질의는 화면과 테스트에서, `규정집`은 같은 환경의 API 요청으로 확인했다(2건). `바나나 케이크`는 0건이다.
- **C3 충족.** 임베딩을 끈 채 검색한 뒤 켜고 팔레트를 다시 열자 새 결과가 나왔다. 테스트로도 고정했다.

## 남은 한계

- `규정집을 안 읽는 신입`은 임베딩이 없으면 두 발화 중 하나만 찾는다. 다른 하나(`아, 규정집 안 읽는 열정적인 인턴이요?`)는
  세 낱말 중 하나만 맞는다.
- 점검 중 처음 0건이 나온 원인이 0.8초 초과였는지는 확인하지 못했다.
