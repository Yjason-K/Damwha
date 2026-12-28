---
name: Damwha 제품 사이트
description: 화자는 노선, 발화는 역이다. 대화를 지하철 노선도와 역명판으로 보여 준다.
colors:
  ground: "#f1f5f5"
  panel: "#ffffff"
  ink: "#0f161e"
  ink-2: "#46535f"
  rule: "#c9d3d6"
  line: "#0f161e"
  zone: "#cdf5e7"
  tunnel: "#0f161e"
  on-tunnel: "#f1f5f5"
  on-tunnel-2: "#a9b6c0"
  mint: "#1ddca5"
  mint-hover: "#45e6b8"
  on-mint: "#0f161e"
typography:
  hero:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "6.8cqw"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.04em"
  display:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "clamp(2.25rem, 4.6vw, 4.25rem)"
    fontWeight: 750
    lineHeight: 1.06
    letterSpacing: "-0.03em"
  said:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "clamp(1.25rem, 2.05vw, 1.875rem)"
    fontWeight: 700
    lineHeight: 1.36
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "clamp(1.5rem, 2.2vw, 2rem)"
    fontWeight: 720
    lineHeight: 1.2
    letterSpacing: "-0.022em"
  lede:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "clamp(1.125rem, 1.4vw, 1.3125rem)"
    fontWeight: 400
    lineHeight: 1.6
  body:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.625
  label:
    fontFamily: "Wanted Sans Variable, -apple-system, Apple SD Gothic Neo, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 550
    lineHeight: 1.4
    fontFeature: "tnum"
  code:
    fontFamily: "Geist Mono, ui-monospace, SF Mono, Menlo, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.625
rounded:
  label: "4px"
  control: "6px"
  media: "8px"
  zone: "28px"
  full: "999px"
spacing:
  gutter: "clamp(1.25rem, 4.45vw, 5.35rem)"
  section: "6rem"
components:
  button-download:
    backgroundColor: "{colors.mint}"
    textColor: "{colors.on-mint}"
    rounded: "{rounded.control}"
    height: "48px"
    padding: "0 20px"
  button-download-hover:
    backgroundColor: "{colors.mint-hover}"
  button-download-on-mint:
    backgroundColor: "{colors.on-mint}"
    textColor: "{colors.mint}"
    rounded: "{rounded.control}"
    height: "48px"
    padding: "0 20px"
  button-outline:
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "48px"
    padding: "0 20px"
  button-outline-hover:
    backgroundColor: "{colors.line}"
    textColor: "{colors.ground}"
  button-play:
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "44px"
  button-play-hover:
    backgroundColor: "{colors.line}"
    textColor: "{colors.panel}"
  station:
    size: "44px"
    rounded: "{rounded.full}"
  station-selected:
    backgroundColor: "{colors.mint}"
  sign:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
  zone:
    backgroundColor: "{colors.zone}"
    textColor: "{colors.ink}"
    rounded: "{rounded.zone}"
---

# Design System: Damwha 제품 사이트

사이트(`site/`)만 다룬다. 앱 화면은 `../fe/DESIGN.md`를 따른다. 색의 원본은 `src/styles/site.css`이고 위 값은 라이트
기준 사본이다. 둘이 다르면 `site.css`가 맞다. 제품 사실은 `PRODUCT.md`에 있다.

## Overview

**Creative North Star: "승강장의 노선도"**

화자는 노선, 발화는 역이다. 방문자는 노선도에서 역을 하나 골라 누가 언제 무슨 말을 했는지 읽고 그 순간의 음성을 듣는다. 장식으로 그은 노선은 없다. 히어로의 노선과 역은 데모 시드의 실제 화자와 발화다.

바탕은 차가운 법랑 흰색이고 글자와 구조선은 잉크다. 머리글, 발화 점프 영상, 바닥글은 잉크 터널이다. 다크 테마는 같은 역할의 토큰을 다시 정한 한 벌이고, 시스템 설정을 따른다. 전환 버튼은 없다.

히어로 아래에서도 같은 말을 쓴다. 기능은 한 노선에 선 역이고, 처리 과정은 "내 Mac" 구역 안의 노선이며, 공유 링크만 점선으로 구역을 나간다. CLI 문서는 노선 없이 굵은 잉크 괘선과 글자로만 짠다.

**Key Characteristics:**
- 굵은 노선, 둥근 모서리, 흰 역 표식
- 이전·이번·다음을 보여 주는 화면 폭의 역명판
- 민트 한 색으로 "가는 쪽"을 가리킴
- 그림자와 그라디언트가 없는 평면
- 크고 굵은 Wanted Sans

## Colors

차가운 흰 바탕과 잉크에 민트 하나를 쓴다. 여러 색이 나오는 곳은 화자의 노선뿐이다. 잉크와 민트는 브랜드 마크의 두 색이다.

### Primary
- **민트** (`mint`, `mint-hover`, 그 위 글자 `on-mint`): 다운로드 버튼, 다운로드 구역의 바탕, 고른 역, 움직이는 열차, 역명판 띠의 재생 진행. 브라우저의 글자 선택색과 폼 강조색도 민트다.

### Neutral
- **법랑** (`ground`): 페이지 바탕.
- **판** (`panel`): 역명판과 코드 블록의 면.
- **잉크** (`ink`), **옅은 잉크** (`ink-2`): 본문과 보조 글자.
- **구조선** (`line`): 역명판 테두리, 기능·처리 과정 노선, 외곽선 버튼, 구획 괘선. 다크에서는 밝게 뒤집힌다.
- **가는 괘선** (`rule`): 표와 FAQ의 나눔선, 캡처 테두리.
- **내 Mac 구역** (`zone`): 처리 과정을 감싸는 면. 여기에만 쓴다.
- **터널** (`tunnel`, `on-tunnel`, `on-tunnel-2`): 두 테마 모두 어두운 면과 그 위 글자.

화자 색은 `scripts/sync-from-fe.mjs`가 `fe/src/index.css`에서 가져온 `--spk-N-solid`다. 사이트에서 값을 다시 정하지 않는다. 화자 번호와 토큰 번호는 다르다. `src/data/line-map.ts`의 `SPEAKER_TOKEN`이 히어로 바로 아래 발화 점프 영상과 같은 색으로 잇는다. 앱은 화면마다 나온 순서로 색을 주므로 화자 관리 캡처와는 색이 다르다.

### Named Rules

**The 가는 쪽 Rule.** 민트는 갈 곳(다운로드, 열차, 진행)과 찾은 순간(고른 역)에만 쓴다. 제목, 링크, 아이콘, 장식에는 쓰지 않는다.

**The 화자 색 Rule.** `--spk-*`는 화자를 뜻할 때만 쓴다. 화자의 노선, 원 번호, 역명판 띠가 전부다. 화자와 상관없는 노선은 `line`으로 긋는다.

**The 두 테마 Rule.** `--site-*` 토큰은 `:root`와 `.dark`에 같은 이름, 같은 순서로 둔다. 글자와 바탕의 새 짝은 `scripts/contrast-guard.test.mjs`의 `TEXT_ON`에 넣어 4.5:1을 확인한다.

## Typography

**Display / Body Font:** Wanted Sans Variable (시스템 산세리프로 대체)
**Label/Mono Font:** Geist Mono (코드 전용)

한 글꼴의 굵기와 크기로 위계를 만든다. 큰 제목은 굵고 자간이 좁다. 한국어는 `:lang(ko)`에서 줄 간격을 넓히고 어절 단위로 줄을 바꾼다.

### Hierarchy
- **Hero** (`hero`): 히어로 `h1`. 1280px부터 `cqw`로 커진다. 한국어는 조금 작다. 그 아래에서는 `Hero.astro`의 `vw` 규칙을 쓴다.
- **Display** (`display`, `.display`): 랜딩의 큰 섹션 제목과 CLI·404의 `h1`.
- **Said** (`said`): 역명판의 이번 발화. 한국어 62자, 영어 105자를 넘으면 한 단계 작은 `.said.long`을 쓴다.
- **Title** (`title`): 기능 역의 `h3`. 동의·FAQ·CLI의 섹션 제목은 Tailwind `text-3xl font-bold tracking-tight`다.
- **Lede** (`lede`, `.lede`): 섹션 첫 문단. 줄 길이는 62–66ch에서 끊는다.
- **Body** (`body`): 설명. 줄 길이는 68ch를 넘기지 않는다.
- **Label** (`label`): 역의 시각. 시각과 용량처럼 바뀌는 숫자는 `tabular-nums`로 쓴다.
- **Code** (`code`): 명령, 옵션, 설정, 종료 코드.

### Named Rules

**The 코드만 모노 Rule.** Geist Mono는 실제 코드에만 쓴다. 시각, 화자 번호, 용량은 Wanted Sans다.

**The 글자 수집 Rule.** 한글 글꼴은 빌드 때 `scripts/subset-font.mjs`가 `src/i18n/en.ts`, `src/i18n/ko.ts`, `src/data/line-map.ts`에 나온 글자만 남겨 만든다. 다른 파일에 한글 문구를 두면 그 글자는 대체 글꼴로 나온다. 문구를 둘 파일이 늘면 `SOURCES`에 더한다.

## Layout

본문은 `.wrap`(최대 1920px, 좌우 `gutter`)에 놓는다. 섹션 위아래 간격은 `section`에서 시작해 1024px부터 넓어진다. 1024px부터는 12열로 나누고 제목과 본문을 다른 열에 둔다. 카드 격자는 쓰지 않는다.

역명판과 색 구역(터널, 민트)은 화면 끝까지 간다. 그 안의 글은 `.wrap`에 맞춘다.

### 히어로 노선도

`LineMap.astro`는 배치 셋을 모두 그리고 CSS로 하나만 보여 준다.

| 화면 폭 | 배치 | 모양 |
| --- | --- | --- |
| 640px 미만 | `narrow` | 가장자리에서 되돌아오는 뱀 모양. 글은 지도 위쪽 |
| 640–1279px | `medium` | 같은 뱀 모양. 헤드라인과 안내를 두 열로 |
| 1280px 이상 | `wide` | 노선이 헤드라인을 돌아 지나간다 |

`wide` 지도와 히어로 글은 폭 1440 단위의 좌표계 하나를 같이 쓴다. `.stage`가 컨테이너이고 `cqw`로 1920px까지 함께 커진다. 버튼과 안내 글은 `rem`이라 같이 줄지 않으므로, 가장 좁은 1280px에서 글이 상대적으로 가장 크다.

**The 1280 확인 Rule.** `wide`의 노선, 역, 범례나 히어로 문구를 옮기면 1280px에서 한국어와 영어 모두 헤드라인 묶음과 겹치지 않는지 본다.

역 간격은 도식이다. 시간에 비례하지 않는다.

## Elevation & Depth

그림자를 쓰지 않는다. 깊이는 바탕색 차이(`ground`, `panel`, `zone`, `tunnel`)와 굵은 선으로 만든다. 역명판은 지도 위에 놓이지만 그림자 없이 위아래 `line` 테두리로 끊는다. fe에서 함께 들어오는 `--shadow-*`는 사이트에서 쓰지 않는다.

## Shapes

- **노선:** 지도에서 두께 13단위(viewBox 기준)다. 두 화자의 노선은 중심 간격 17단위로 나란히 달린다. `src/lib/route.ts`의 `offset`이 나란히 옮기고 `route`가 모서리를 둥글린다.
- **꺾임:** `wide`는 45도로만 꺾는다. 뱀 모양 배치는 가장자리에서만 직각으로 되돌아온다. 다른 각도는 쓰지 않고, 곡선은 둥근 모서리뿐이다.
- **역:** 흰 점에 잉크 고리다. 지도에서는 테마와 상관없이 색이 같다. 기능·처리 과정 노선의 역은 바탕색 점에 `line` 고리라 다크에서 함께 뒤집힌다. 화자 색은 역이 아니라 노선이 갖는다.
- **모서리:** 시각 표지는 `label`, 버튼과 코드 블록은 `control`, 캡처와 영상은 `media`, 내 Mac 구역은 `zone`, 공유 링크 출구는 `full`이다.
- **점선:** 내 Mac 밖으로 나가는 길에만 쓴다.

## Components

### Buttons
납작하고 굵다. 아이콘은 인라인 SVG다.
- **다운로드** (`DownloadButton.astro`): 민트 면에 잉크 글자. hover는 `mint-hover`다. 민트 구역에서는 `onMint`로 잉크 면에 민트 글자로 뒤집고, hover에서 글자가 희어진다. 앱 용량, 요구 사항, 모델 용량(`DownloadMeta.astro`)을 늘 곁에 둔다.
- **외곽선** (데모): 2px `line` 테두리. hover에서 `line`으로 채운다.
- **재생:** 외곽선 버튼과 같은 모양이고 높이가 44px다. 재생 중에는 채운 상태를 유지하고 문구와 아이콘이 바뀐다.
- **포커스:** 모든 요소가 3px `currentColor` 외곽선을 쓴다. 민트를 쓰지 않는다.

### Navigation
머리글은 터널 면이다. 마크, 이용 조건, CLI·GitHub·언어 링크를 한 줄에 둔다. hover와 현재 페이지는 3px 밑줄로 알린다. 링크의 누름 높이는 44px다.

### 역 (`.stop`)
44px 버튼 안에 점과 시각이 있다. 지도가 줄어도 버튼 크기는 그대로다. hover에서 점이 커진다. 고른 역은 더 크고 민트로 차며, 고리가 두꺼워지고 시각이 `line` 면으로 뒤집힌다. 상태는 `aria-pressed`로도 알린다.

역은 `src/data/line-map.ts`에서 `stop: true`인 발화다. 대화의 첫 발화와 마지막 발화는 역이 될 수 없다. 역을 더하면 `pnpm site line-audio`로 음성도 만든다.

### 역명판 (`.sign`)
이전 발화, 이번 발화, 다음 발화 순서다. 1280px 미만에서는 이번 발화가 위로 오고 이전·다음이 아래 두 열로 선다. 이번 자리에는 원 번호, 화자, 시각, 대화 제목, 발화, 재생 버튼이 있다. 이웃 발화가 역이 아니면 글은 보이고 버튼은 꺼진다. 위쪽 띠는 고른 화자의 노선 색이고, 재생하면 민트가 왼쪽부터 찬다.

한국어 화면은 전사 그대로를 쓴다. 영어 화면은 영어 뜻풀이를 크게, 한국어 원문을 그 아래 작게 둔다.

### 원 번호 (`.roundel`)
화자 색 고리 안에 화자 번호를 쓴다. 색을 구분하지 못해도 화자를 알 수 있다. 범례와 역명판이 같은 모양을 쓴다.

### 기능 노선 (`.branch`)
잉크 노선 하나에 기능이 역으로 선다. 노선은 마지막 역에서 끝난다. 캡처는 기능이 보이는 자리만 잘라 원본 크기에 가깝게 놓고 `rule` 테두리를 두른다. 640px 미만에서는 왼쪽 위를 확대해 글자를 읽을 수 있게 한다.

### 내 Mac 구역 (`.zone`)
굵은 `line` 테두리의 둥근 구역 안에서 처리 과정이 시작하고 끝난다. 1024px 미만에서는 세로 노선, 그 위로는 가로 노선이다. 공유 링크만 마지막 역에서 점선 지선으로 나간다.

### FAQ와 문서 표
위에 4px `line` 괘선을 긋고 항목은 `rule`로 나눈다. FAQ는 `details`이고 화살표가 뒤집힌다. 코드 블록은 `panel` 면에 `rule` 테두리이며 가로로 스크롤한다.

### 움직임
열차는 고른 역으로 노선을 따라 들어와 멈추면 사라진다. 같은 노선 묶음이면 지금 역에서, 아니면 도착 역 앞에서 출발한다. 색 전환은 짧고 역 점은 `--ease-out`으로 커진다. 동작 줄이기에서는 열차를 띄우지 않고, 영상은 자동 재생 대신 조작 버튼을 준다.

## Do's and Don'ts

### Do:
- **Do** 새 노선은 `route`와 `offset`으로 만들고 지도 안에서는 13단위 두께를 지킨다.
- **Do** 지도의 역은 흰 점과 잉크 고리로 그리고, 고른 역만 민트로 채운다.
- **Do** 역명판은 이전·이번·다음 순서를 지킨다.
- **Do** 화자 색 곁에는 번호나 이름을 함께 둔다.
- **Do** 문구는 `src/i18n/`에, 노선도 발화는 `src/data/line-map.ts`에만 둔다.
- **Do** 새 움직임은 `prefers-reduced-motion`에서 끈다.

### Don't:
- **Don't** 섹션 제목 위에 작은 머리말(kicker)을 달지 않는다. 제목부터 시작한다.
- **Don't** 화자 색을 기능, 상태, 장식에 쓰지 않는다.
- **Don't** 민트를 강조용으로 흩뿌리지 않는다.
- **Don't** 시각이나 라벨을 모노로 쓰지 않는다.
- **Don't** 그림자와 그라디언트를 쓰지 않는다.
- **Don't** 앱 창 전체 캡처를 히어로에 세우지 않는다. 히어로는 노선도다.
- **Don't** 글꼴, 이미지, 음성을 외부 서버에서 불러오지 않는다.
