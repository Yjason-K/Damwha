---
version: 1
slug: "src-components-landing-astro"
primary_target: "src/components/Landing.astro"
related_targets: ["src/components/Hero.astro","src/components/CliDocs.astro"]
---

# 제품 사이트 랜딩 (`/`, `/ko/`) + CLI 문서 (`/cli/`, `/ko/cli/`)

- Mode: Persuade (랜딩), Read (CLI 문서는 같은 세계를 조용하게)
- Audience: 회의를 녹음하고 다시 찾는 Mac 사용자, 한국어·영어
- Job: "발화 점프"를 이해하고 앱을 받거나 데모를 연다
- Proof: 데모 시드의 실제 발화·화자·시각·음성(NotebookLM 합성 대화), 앱 화면 캡처, 발화 점프 영상
- Constraints: 기존 문구 유지(짧은 라벨만 추가), 라이트·다크 둘 다, 화자 색은 화자에게만, 외부 요청 없음
- User decisions: 방향은 에이전트에게 위임, 문구는 유지

## Direction contract

- **THESIS:** 화자는 노선, 발화는 역이다. 대화를 지하철 노선도로 읽고 아무 역에나 내려 그 순간을 듣는다. 앱 창 스크린샷을 가운데 세우는 제품 페이지를 거부한다.
- **OWN-WORLD:** 차가운 법랑 흰 바탕, 화자 네 명의 굵은 노선 색, 잉크 터널, "가는 쪽"을 뜻하는 민트. 승강장 역명판(이전·이번·다음), 흰 역 표식, 원 안의 노선 번호. Wanted Sans.
- **STORY:** 한 역을 골라 누가 언제 무슨 말을 했는지 보고 듣는다 → 검색으로 같은 일이 된다는 것을 영상으로 본다 → 모든 처리가 내 Mac 구역 안에 있음을 본다 → 받는다.
- **FIRST VIEWPORT:** 왼쪽 위 두 줄 헤드라인(영문 6.8cqw·한글 6.3cqw — 1280px에서 다운로드 조건 세 줄이 첫 노선 이름과 부딪히지 않는 최대)과 다운로드. 노선이 왼쪽 아래에서 들어와 헤드라인을 45도로 돌아 오른쪽 위로 간다. 바닥에 화면 폭의 역명판과 재생 버튼.
- **FORM:** 지하철 노선도와 승강장 역명판, 근거 목록 5번. seed:8e7fa511371bcc72
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
