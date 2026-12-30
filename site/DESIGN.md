---
name: Damwha 제품 사이트
description: 제품이 첫 화면에서 직접 동작한다. 한 가지 바탕색 위에 창틀을 두른 실제 화면을 차례로 놓는다.
colors:
  ground: "#eceff0"
  soft: "#f5f6f7"
  panel: "#ffffff"
  ink: "#14191b"
  ink-2: "#50595d"
  rule: "#d3d9db"
  found: "#cdf5e7"
  mint: "#1ddca5"
  mint-hover: "#45e6b8"
  on-mint: "#0b2a22"
typography:
  hero:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, sans-serif"
    fontSize: "clamp(2.875rem, 7vw, 6rem)"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.045em"
  display:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, sans-serif"
    fontSize: "clamp(2rem, 3.9vw, 3.5rem)"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.03em"
  heading:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, sans-serif"
    fontSize: "clamp(1.625rem, 2.3vw, 2.125rem)"
    fontWeight: 620
    lineHeight: 1.2
    letterSpacing: "-0.022em"
  body:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.625
rounded:
  control: "8px"
  row: "10px"
  window: "12px"
  full: "999px"
components:
  button-download:
    backgroundColor: "{colors.mint}"
    textColor: "{colors.on-mint}"
    rounded: "{rounded.control}"
    height: "48px"
  button-download-hover:
    backgroundColor: "{colors.mint-hover}"
  window:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.window}"
  row-found:
    backgroundColor: "{colors.found}"
    textColor: "{colors.ink}"
    rounded: "{rounded.row}"
---

# Design System: Damwha 제품 사이트

사이트(`site/`)만 다룬다. 앱 화면은 `../fe/DESIGN.md`를 따른다. 색의 원본은 `src/styles/site.css`이고 위 값은 라이트 기준 사본이다.

## Overview

첫 화면에서 제품을 설명하지 않고 써 보게 한다. 히어로의 창은 데모 대화 세 건을 실제로 검색하고, 고른 말로 이동해 그 음성을 들려준다.
구성은 <https://terminal.dori.bot/>을 참고했다. 떠 있는 머리글, 가운데 놓은 큰 제목, 창, 목차, 그리고 제목과 창이 이어지는 섹션이다.
비유나 장식 그림은 쓰지 않는다.

## Colors

- **바탕** (`ground`): 페이지 전체가 한 색이다. 라이트는 밝은 회색 `#eceff0`, 다크는 먹색 `#2a2e2d`. 섹션마다 바탕을 바꾸지 않는다.
- **창과 판** (`panel`): 창, 머리글, 표, 코드 블록. 라이트에서는 바탕보다 밝고 다크에서는 바탕보다 어둡다.
- **옅은 바탕** (`soft`): 창의 제목 줄, 창 안의 hover.
- **민트** (`mint`): 앱을 받는 버튼과 재생 버튼, 찾은 말의 밑줄. 글자색으로 쓰지 않는다.
- **찾은 자리** (`found`): 고른 결과와 고른 발화, 고른 검색어.
- **화자 색** (`--spk-N-solid`): `fe/`에서 가져온다. 화자 점과 그 화자의 파형에만 쓴다. 곁에 늘 이름을 둔다.

다크 테마는 같은 이름의 토큰을 다시 정한다. 새 글자·바탕 짝은 `scripts/contrast-guard.test.mjs`의 `TEXT_ON`에 넣는다.
`ground`를 바꾸면 `Base.astro`의 `theme-color` 값과 `make-og.mjs`도 바꾼다.

## Typography

Wanted Sans 한 글꼴이다. 제목은 600~620 굵기로, 크기로만 위계를 만든다. Geist Mono는 실제 코드에만 쓴다.
한글은 빌드 때 `src/i18n`과 `src/data/sample.ts`에 나온 글자만 남기므로 다른 파일에 한글 문구를 두지 않는다.

## Layout

본문은 `.wrap`(최대 80rem)에 맞춘다. 히어로만 가운데 정렬이고 나머지는 왼쪽 정렬이다. 섹션은 제목, 설명, 창 순서로 쌓는다.
1440×900 첫 화면에 히어로 창의 검색 줄과 고른 발화까지 들어와야 한다.
기능은 넓은 창, 글과 창, 나란한 두 창, 창과 글로 폭을 바꿔 간다.

## Elevation & Depth

그림자는 히어로 창(`raised`)과 떠 있는 머리글에만 쓴다. 아래로 떨어지는 무채색 그림자다. 나머지 창은 테두리로만 구분한다.

## Components

- **창** (`Window.astro`): 제목 줄과 테두리. 실제 앱 화면(검색, 영상, 캡처)만 담는다. 글을 담는 상자로 쓰지 않는다.
- **머리글** (`Header.astro`): 스크롤해도 위에 떠 있다. 좁은 화면에서는 언어와 다운로드만 남긴다.
- **화면 모드** (`ThemeSwitch.astro`): 시스템·라이트·다크. 768px 미만에서는 꼬리글에 둔다. 고른 값은 `localStorage`의 `damwha-site.theme`에 남고, 없으면 시스템을 따른다. 첫 페인트 전 적용은 `Base.astro`가 한다.
- **목차** (`Contents.astro`): 각 섹션 제목을 그대로 쓴다.
- **검색 창** (`Search.astro`): 검색 줄, 결과, 대화, 재생 줄. 검색은 브라우저 안에서 하고 음성은 재생할 때만 받는다. 소리는 버튼을 눌러야 난다.
- **다운로드 버튼**: 앱 용량, 요구 사항, 모델 용량을 늘 곁에 둔다. 머리글의 버튼은 이 자리로 보낸다.
- **캡처** (`src/assets/app/`): 공개 데모를 라이트·다크로 찍은 짝이다.

## Do's and Don'ts

- **Do** 새 내용은 실제 제품 화면이나 데모 데이터로 보여 준다.
- **Do** 동작 줄이기에서 스크롤 이동과 영상 자동 재생을 끈다.
- **Don't** 제목 위에 작은 머리말이나 번호를 달지 않는다. 번호는 순서가 있는 처리 과정에만 쓴다.
- **Don't** 화자 색을 장식에 쓰지 않는다.
- **Don't** 색을 채운 큰 면을 두지 않는다. 색은 민트가 맡는다.
