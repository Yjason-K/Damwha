---
name: Damwha 제품 사이트
description: 제품이 첫 화면에서 직접 동작한다. 깊은 초록 바탕 위에 실제로 검색되는 창 하나를 둔다.
colors:
  ground: "#ffffff"
  soft: "#edf4f1"
  panel: "#ffffff"
  ink: "#10211c"
  ink-2: "#4f625b"
  rule: "#d9e4df"
  field: "#0c4a3d"
  on-field: "#f4fbf8"
  on-field-2: "#b5d6cb"
  found: "#cdf5e7"
  mint: "#1ddca5"
  mint-hover: "#45e6b8"
  on-mint: "#0b2a22"
typography:
  hero:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, sans-serif"
    fontSize: "clamp(2.875rem, 7.2vw, 6rem)"
    fontWeight: 620
    lineHeight: 1
    letterSpacing: "-0.04em"
  display:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, sans-serif"
    fontSize: "clamp(2rem, 3.9vw, 3.5rem)"
    fontWeight: 620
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
  window: "16px"
  full: "999px"
components:
  button-download:
    backgroundColor: "{colors.mint}"
    textColor: "{colors.on-mint}"
    rounded: "{rounded.control}"
    height: "48px"
  button-download-hover:
    backgroundColor: "{colors.mint-hover}"
  search-window:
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
눈에 띄는 것은 이 창과 초록 바탕뿐이다. 나머지는 흰 바탕, 글자, 실제 앱 캡처로 조용하게 둔다. 비유나 장식 그림은 쓰지 않는다.

## Colors

- **초록 바탕** (`field`): 머리글과 히어로, 개인정보 섹션. 한 페이지에 이 두 번만 쓴다.
- **민트** (`mint`): 다운로드와 재생 버튼, 찾은 말의 밑줄. 글자색으로 쓰지 않는다.
- **찾은 자리** (`found`): 고른 결과와 고른 발화, 고른 검색어.
- **옅은 바탕** (`soft`): 캡처 틀, 코드 블록, hover.
- **화자 색** (`--spk-N-solid`): `fe/`에서 가져온다. 화자 점과 그 화자의 파형에만 쓴다. 곁에 늘 이름을 둔다.

다크 테마는 같은 이름의 토큰을 다시 정한다. 새 글자·바탕 짝은 `scripts/contrast-guard.test.mjs`의 `TEXT_ON`에 넣는다.

## Typography

Wanted Sans 한 글꼴이다. 제목은 620 굵기로, 크기로만 위계를 만든다. Geist Mono는 실제 코드에만 쓴다.
한글은 빌드 때 `src/i18n`과 `src/data/sample.ts`에 나온 글자만 남기므로 다른 파일에 한글 문구를 두지 않는다.

## Layout

본문은 `.wrap`(최대 84rem) 왼쪽에 맞춘다. 섹션은 제목을 왼쪽, 설명을 오른쪽에 둔다. 1440×900 첫 화면에 히어로 창의 재생 줄까지 들어와야 한다.
기능은 첫 항목이 한 줄을 다 쓰고 나머지는 5:7, 7:5로 엇갈린다. 캡처는 틀의 오른쪽과 아래로 잘려 나간다.

## Elevation & Depth

그림자는 히어로 창과 캡처에만 쓴다. 아래로 떨어지는 초록빛 그림자이고 버튼과 글에는 쓰지 않는다.

## Components

- **검색 창** (`Search.astro`): 검색 줄, 결과, 대화, 재생 줄. 검색은 브라우저 안에서 하고 음성은 재생할 때만 받는다. 소리는 버튼을 눌러야 난다.
- **다운로드 버튼**: 앱 용량, 요구 사항, 모델 용량을 늘 곁에 둔다.
- **캡처** (`src/assets/app/`): 공개 데모를 라이트·다크로 찍은 짝이다.

## Do's and Don'ts

- **Do** 새 내용은 실제 제품 화면이나 데모 데이터로 보여 준다.
- **Do** 동작 줄이기에서 스크롤 이동과 영상 자동 재생을 끈다.
- **Don't** 제목 위에 작은 머리말을 달지 않는다.
- **Don't** 화자 색을 장식에 쓰지 않는다.
- **Don't** 굵은 선, 큰 색면을 더하지 않는다. 초록 바탕 두 곳이면 충분하다.
