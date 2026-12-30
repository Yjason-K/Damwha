# Product

<!-- impeccable:product-schema 1 -->

> 저장소 문서(`README.md`, `fe/DESIGN.md`, `docs/superpowers/specs/2026-09-26-product-site-design.md`, `src/i18n/*`)에서
> 추린 제품 사실이다. *(추론)* 표시가 붙은 줄은 사용자가 직접 확인하지 않았다.

## Platform

web

## Users

- 회의·대화를 자주 녹음하고 "그때 누가 뭐라고 했지"를 다시 찾아야 하는 Mac 사용자. 한국어와 영어 방문자 모두.
- 대화 내용을 클라우드에 올리고 싶지 않은 사람. *(추론)*
- 터미널·코딩 에이전트에서 회의 기록을 쓰려는 개발자 — `/cli/` 페이지의 독자.

## Product Purpose

녹음한 대화를 화자·시각·원본 음성에 묶인 발화 단위로 남기고, 검색해서 그 순간의 음성으로 바로 가게 한다.
사이트의 성공은 방문자가 "발화 점프"를 이해하고 앱을 받거나 데모를 여는 것이다.

## Positioning

모든 말이 누가·언제·어느 음성인지에 묶여 있고, 전사·화자 식별·검색·요약이 전부 내 Mac에서 돈다.

## Capabilities and Constraints

- 기본 객체는 발화(utterance). 용어는 `docs/superpowers/specs/2026-09-26-i18n-ko-en-design.md` §7을 따른다.
- 한 번 등록한 화자는 다른 대화에서도 알아본다. 렌즈(결정·할 일·약속)는 근거 발화로 이어진다.
- Apple Silicon, macOS 15 이상. 모델 8–40 GB를 처음 쓸 때 받는다. 녹음 고지를 띄우지 않는다.
- 공유 링크를 만들 때만 암호화된 사본이 서버로 간다. 오디오는 공유되지 않는다.
- 영어 화면은 번역 중이다. 사이트는 이 사실을 숨기지 않는다.

## Brand Commitments

- 이름 Damwha / 담화. 마크는 `fe/public/favicon.svg`가 원본이다.
- 한국어 문구는 "-요"체. 문구는 `src/i18n/en.ts`·`ko.ts`에만 있다.
- 화자 색(`--spk-1..8`)은 화자를 뜻할 때만 쓴다(`fe/DESIGN.md` §2).

## Evidence on Hand

- 앱 화면 캡처 `src/assets/*.png`, 발화 점프 영상 `public/media/`, 라이브 데모 `https://damwha-demo.0kimjae.dev`.
- 없는 것: 사용자 수·후기·평점·벤치마크. 지어내지 않는다.

## Product Principles

1. 주장하지 말고 보여 준다 — 화자, 시각, 그 순간의 음성.
2. 받기 전에 알아야 할 제약(용량, 칩, 동의 책임)을 버튼 곁에 둔다.
3. 두 언어가 같은 무게다.

## Accessibility & Inclusion

WCAG AA 대비, 키보드 포커스, `prefers-reduced-motion`. 모바일 Lighthouse 네 항목 95 이상(사이트 설계 §1).
