# CLAUDE.md — `fe/` (damwha-fe)

## What this is

`damwha-fe` is the web frontend for **Damwha** (담화, "conversation") — a personal/self-hosted conversation recording + search platform. A recording may be a meeting, an interview, a call, or just a conversation; nothing in the pipeline assumes "meeting". The backend (`damwha-be`, NestJS) lives in the **same repo** at `be/` — a pnpm workspace sibling — serving meetings/speakers/jobs over REST. The core domain object is an **utterance** (speaker-attributed, timestamped, traceable to source audio).

`meeting` stays the term in code, DB, and API paths — that's an intentional scope decision (see below), not an oversight. Only UI copy and docs use "대화"/conversation.

Note on names: the directory is `fe/` but the package is `damwha-fe` (mirrors `damwha-be`) — that package name is what `pnpm --filter damwha-fe` takes. The service is always "Damwha" in user-facing text. "Timbre" is the internal codename for the design system only — never surface it to users.

The API layer (Axios + TanStack Query) makes real requests against `damwha-be` — meetings/speakers/search and the `settings` feature (processing settings + spec detection) all call live endpoints.

## Product concept

Full spec: [`docs/product-concept.md`](docs/product-concept.md) (개념 정의서 v0.6). The essentials that shape the UI and data model:

- **Primary object = utterance.** Every utterance ties to a **speaker · timestamp · source audio · surrounding context**. Search, organize, and review all build on this traceability. The signature capability is **utterance-jump**: from anywhere, jump to the exact moment and inspect original text + audio + adjacent turns.
- **Three jobs (priority order):** 기록 (record as structured speaker-attributed utterances) → 정리 (organize per-speaker/per-conversation; topics + paragraph summary is the **base layer** that applies to every recording, with typed extraction — action items/decisions/promises — as an **extension layer** on top, see Lenses below) → 검색 (compound search over date + topic + attendee + content). 추적 (tracing) is a by-product of traceability, **not** the product's center.
- **Browse-first shell, search always present.** Opening the app shows the meeting list (recognition over recall), not an empty search box. Search is a global ⌘K / top-bar action reachable from any screen — never a dedicated home. This is why `/meetings/:meetingId` is a three-pane shell: left = meetings/folders, center = transcript (speaker timeline + utterances), right = insight panel (summary + lenses).
- **Lenses** = an extension layer over utterances, not an optional toggled-on view — it simply yields nothing when a conversation isn't meeting-shaped (0 extracted items ⇒ the section disappears on its own; no conversation-type field was introduced to gate it). v1 kinds: FE `LensKind` is `action | decision | promise` — `topic` was removed from the lens domain; topics now live in the summary base layer, not as a lens. Generated via AI auto-extraction. Scoped per-meeting (right panel) or global (left-nav view). Extraction is **non-blocking + post-editable**: auto-filled with no gate, each item carries a source (AI / user-added / user-edited), confidence is only a non-blocking hint, and re-extraction is non-destructive (human-touched items are preserved/merged).
- **Pipeline:** `audio → VAD → diarization → identification (vector DB / cosine similarity) → STT (Whisper) → structured JSON → search indexing (+ optional type extraction) → store`. Speaker identity comes from one-time voiceprint enrollment.
- **Privacy stance:** personal/self-hosted; all voiceprints stored locally only, no recording notice. The boundary is **export/share** — keep it disabled by default with intentional friction (confirm/warn).
- **Non-goals (initial):** team collaboration/wiki, per-member analytics dashboards (surveillance-flavored), meeting knowledge graph. The product is a _personal_ conversation memory, not a team monitoring tool.

## Commands

This repo requires **Node 22** and **pnpm** (`engine-strict=true`; npm/yarn will fail). If `node -v` is not 22, prefix the command with `nvm use 22 &&`.

```bash
pnpm install          # from the REPO ROOT only (one lockfile for the workspace)
pnpm dev              # Vite dev server
pnpm build            # tsc -b (project-references typecheck) THEN vite build
pnpm preview          # serve the production build
pnpm lint             # eslint .
pnpm format           # prettier --write .
pnpm test             # vitest run (jsdom)
pnpm test:watch       # vitest watch mode
pnpm verify:worklet   # check the BUILT pcm-worklet asset — needs `pnpm build` first

# single test file / by name
pnpm vitest run src/pages/index-route.test.tsx
pnpm vitest run -t "/는 전체 회의 목록으로 리다이렉트한다"
```

`pnpm build` runs the typecheck and the bundle separately — `tsc -b` is the source of truth for type errors (Vite does not typecheck). Run it (or `pnpm build`) to verify types.

`vitest.setup.ts` polyfills the Pointer Capture / `scrollIntoView` APIs jsdom lacks so Radix (Select etc.) works under test. Radix `Select` doesn't open on a jsdom click — in tests, focus the trigger then fire `keyDown` `ArrowDown` to open it, and click the option.

## Architecture

Vite 8 + React 19 SPA, **feature-based-lite** layout. Path alias `@/*` → `src/*` (configured in both `vite.config.ts` and `tsconfig.app.json` — keep them in sync).

- `src/main.tsx` — mount point, renders `<AppProviders/>` in StrictMode.
- `src/app/` — composition root.
  - `providers.tsx` assembles `QueryClientProvider` + `RouterProvider`. The QueryClient is created once via `useState(createQueryClient)`.
  - `router.tsx` — `createBrowserRouter`. `AppShell` (`app/app-shell.tsx`) is a layout route owning the grid, `LeftNav`, and the ⌘K command palette; nested under it: `index` (redirects to `/meetings`), `meetings` and `folders/:folderId` (both the card meeting list `pages/meeting-list.tsx`; tab/sort/page/page size live in `?tab=&sort=&page=&size=`), `meetings/:meetingId`, `lenses/:kind`, `speakers`, `settings`, `*` (not-found). `/showcase` sits outside the shell. The shell and the index route are **eager**; the rest are **code-split** via `lazyRoute()` to keep the landing bundle small. Add new heavy routes through `lazyRoute`. `routes` is also exported separately so tests build the same tree via `createMemoryRouter(routes, { initialEntries })`.
- `src/pages/` — one component per route.
- `src/shared/` — cross-cutting building blocks:
  - `api/client.ts` — single Axios instance (baseURL from env).
  - `api/query-client.ts` — `createQueryClient()` factory (staleTime 60s, retry 1).
  - `config/env.ts` — typed access to `import.meta.env` (`VITE_API_BASE_URL`). Read env **only** through this module.
  - `api/demo-read-only.ts` — `VITE_DEMO_MODE=true` builds install a request interceptor on `apiClient` that rejects every non-GET request (except `POST /search`) with `ApiError(403, …, "DEMO_READ_ONLY")` before it reaches the server and shows one throttled toast. Mutations that already toast their own failure skip it via `isDemoBlocked(error)` — add that guard to any new `onError` toast. `features/demo/ui/demo-notice-dialog.tsx` is the first-visit notice, lazy-loaded from `providers.tsx` only in demo mode. The real protection is the API's `DemoReadOnlyGuard`; this layer just prevents optimistic-update flicker (design §3.6).
  - `lib/utils.ts` — `cn()` (clsx + tailwind-merge).
  - `ui/` — shadcn/Radix components (the `@/shared/ui` alias).

Future features go under `src/features/<feature>/`, each owning its own `api`/`ui`/`model`. Don't create empty placeholder folders.

The shell (`AppShell`, `app/app-shell.tsx`) owns the nav rail `<nav>` (sized by `--rail-nav`) and the ⌘K palette; `pages/meeting.tsx`'s `/meetings/:meetingId` view is the product's **three-pane browse shell** made concrete — content `<main>` (transcript) + insight `<aside>` (sized by `--rail-insight`) render inside the shell's `<Outlet/>`. It runs on live meeting data via TanStack Query hooks. (`--topbar-h` and `--content-max` are declared in `index.css` but currently unused — check them before inventing a new value.)

`src/features/meeting/` owns the `/meetings/:meetingId` view's data layer (UI layout and its rationale: [`docs/feature-notes.md`](docs/feature-notes.md)). Rules that are easy to break:

- `api/mappers.ts`'s `toMeetingDetail` maps the `summary` embedded in `GET /meetings/:id` into `topics`/`segments`/`summaryStatus`. `useGenerateSummary` takes an optional `summary_model` body (omitted ⇒ server uses the global setting; never persisted); a 409 means a different model is already summarizing and has its own toast. `useSyncSummaryStatus` reconciles the polled `/status` summary into the detail cache.
- Why the last lens extraction failed comes from `GET /meetings/:id/status` (`lens_extraction.error`), not from the lenses response. `LensState` maps the code to its own copy (`LENS_FAILURE_HINT`) and never shows the server `message`.
- Per-meeting lenses (`useMeetingLenses`, `GET /meetings/:id/lenses`) and notes (`useAutosaveNote`, `["meeting-note", id]`) use **their own query keys** — autosave touching `["meeting", id]` would re-render the whole transcript pane every 800ms.
- `InsightPane` stays presentational; the regeneration model-select state lives in `src/pages/meeting.tsx`. Lens section titles use `LENS_META` from `features/lens/model/meta.ts` (the one copy).

- **실시간 녹음(`recording` 상태).** `api/live.ts`의 `useStartLive`/`useStopLive`/`useLiveUtterances`가
  `POST /meetings/live`, `POST /meetings/:id/live/stop`, `GET /meetings/:id/live?after=<seq>`를 쓴다.
  라이브 발화는 상세 캐시와 분리된 `["live-utterances", id]` 키에 **커서 append**로 쌓고, 폴링은
  `recording` 1초 / `uploaded`·`processing` 3초 / `failed` 1회 / `done` 없음. 화면은 `ui/live-banner.tsx`
  (경과 시간, heartbeat가 워커 박동 주기의 3배=90초를 넘으면 "신호 끊김" + 그 상태의 버튼은
  `stop`이 아니라 `cancel` — 읽어 줄 워커가 없는 플래그 대신 회의를 그 자리에서 닫는다),
  **종료를 누른 뒤 회의가 `recording`을 벗어나기까지의 구간은 `stop_requested_at`으로 안다.**
  `POST /live/stop`은 봉인만 하고 200을 주고, 마무리(전사 꼬리 + finalize)는 워커가 자기
  주기에 한다 — 그동안 회의는 계속 `recording`이라 배너가 서 있는데, `stopLive.isPending`은
  이미 false로 돌아가 종료 버튼이 되살아났다(다시 누르면 레코더가 정리된 뒤라 "이 화면에서는
  종료할 수 없어요"만 떴다). 그래서 `GET /meetings/:id/live`가 그 필드를 같이 내려주고
  (`LiveState.stopRequestedAt`), 배너는 "녹음을 마무리하는 중"으로 바꾸며 버튼을 계속 죽여
  둔다. **서버 값이라 새로고침·다른 탭에서도 같은 판단이 선다.** 이 구간에도 stale 판정은
  살아 있어야 한다 — 마무리 도중 워커가 죽으면 `녹음 취소`가 유일한 탈출구이므로, 경과 시계를
  얼리는 방식으로 고치면 안 된다(틱이 stale 계산을 먹인다). 시계는 얼리는 대신 지운다.
  `ui/live-transcript.tsx`(자동 따라가기), 시작은
  `ui/new-meeting-dialog.tsx`의 실시간 녹음 탭(제목을 비우면 브라우저 시각으로 생성). 실패한
  회의에 라이브 행이 남아 있으면 `TranscriptPane`의 `livePreview`로 읽기 전용 미리보기를 그리고,
  `audio_device_failed`는 재처리 버튼을 숨긴다(파일이 없다). 사이드바의 “새 회의 기록하기”가 오디오 파일/실시간 녹음 탭을 가진 통합 모달을 연다. 공통 입력과 파일·일시는 탭 전환 시 유지하고 닫으면 초기화하며, 마지막 탭은 로컬 저장소에 기억한다. 데모 빌드도 두 탭을 다 보여주지만 실시간 녹음은 화면만이다 — 캡처 게이트를 돌리지 않아 마이크 권한을 묻지 않고(공개 데모에서 프롬프트를 띄우지 않는다), 시작 버튼은 잠겨 있으며 Enter 제출도 막힌다. 모달이 열릴 때의 탭은 데모에서 늘 파일이다(`readSource`) — 투어가 그 전제로 단계를 짠다.

- **"녹음 중"의 근거는 워커가 아니라 이 탭의 캡처다 (#327).** 레코더가 begun ACK에서 세우는 `captureStartedAt`이
  있으면 배너는 `stage`가 null이어도 녹음 중과 시계를 보이고, 자막 준비는 따로 말한다. 다른 탭·새로고침 뒤에는
  그 값이 없어 워커를 기다린다고 말한다. 처리 배너는 `startup_phase`로 모델 준비·오디오 변환을 가른다(재시도 문구가
  이긴다). 새 회의 모달은 열린 동안 `api/worker-preparation.ts`로 준비 힌트를 보내고 닫히면 같은 토큰으로 거둔다 —
  최선 노력이라 응답을 기다리거나 실패를 알리지 않는다.

- **캡처를 먼저 준비하고, 성공한 뒤에야 회의를 만든다** (`lib/live-session.ts`, `lib/live-recorder.ts`).
  순서가 이 기능의 correctness다: 권한 거절·장치 부재·`AudioContext` 생성 실패·`addModule` 실패·
  `ready` ACK 미도착은 **전부 `POST /meetings/live` 이전에** 드러나야 한다. 그래야 실패가 빈
  `recording` 회의를 남기지 않고, `meeting_single_recording_idx`가 이후 녹음을 막는 일도 없다.
  `RecorderPhase`가 그 계약을 타입으로 들고 있다 — `idle → preparing → prepared → recording →
  stopping → stopped`이고, **회의 id를 가질 자격은 `prepared` 이후에만 있다.**
  `prepareLiveRecorder()`는 첫 `await` **이전에** 모듈 수준 `active`를 예약한다. `getUserMedia`는
  몇 초가 걸리고 그 사이 버튼이 다시 눌리는데, 예약이 없으면 두 번째 준비가 마이크를 하나 더 열고
  둘 중 하나는 아무도 멈출 수 없는 채로 남는다. 생성 POST 이후의 실패는 `beginLiveCapture`가
  0바이트 stop으로 그 회의를 지운다 — id를 알고 있으니 orphan 스캐너를 90초 기다릴 이유가 없다.
  **모달의 “녹음 시작”은 두 번 눌러야 시작된다**: 첫 클릭은 `checkCaptureSupport()` 게이트(+장치
  목록 조회)이고 두 번째가 실제 시작이다. 자동화로 이 흐름을 몰 때 이걸 모르면 “아무 일도 안
  일어난다”로 보인다.

- **데스크톱 앱이 녹음 중 종료를 위해 `window.__damwha_desktop`을 부른다** (`lib/desktop-bridge.ts`, `main.tsx`에서
  한 번 설치). `isRecording()`과 `stopLiveRecording()`이 처음부터 있던 둘이고, 후자는 화면의 중지 버튼과 **같은**
  `stopActiveLiveCapture()`를 탄다 — 종료 경로를 따로 만들면 둘이 갈라진다. Electron main이 ⌘Q에서
  `executeJavaScript`로 이것을 불러 확인 대화상자를 띄울지 정하고, 승인하면 렌더러의 중지(flush·마지막
  청크·`POST /live/stop`)를 완주시킨 뒤 창을 닫는다(Phase 2 스펙 §6.9, P2-C13). 이름은 main.ts에
  문자열로만 적혀 있어 **이름을 바꾸면 데스크톱의 확인과 handshake가 조용히 건너뛰어진다.** 웹 배포에서는
  아무도 부르지 않아 무해하다.

  회의 감지(2026-11-01)로 늘어난 메서드: `startDetectedRecording()`·`cancelDetectedRecording()`·
  `recordingStatus()`·`finishRecording()`·`openMeeting(id)`. 규칙:
  - 세션의 종결 결과는 `live-session.ts`에 `active` 밖으로 따로 산다. 서버 ACK의 증거는 `stopOutcome`뿐이다.
  - `finishLiveCapture`가 있는 이유: 레코더가 실패하면 `hasLiveCapture()`가 거짓이라 서버 stop이 안 나간다.
  - 카드의 시작은 항상 시스템 오디오를 열고, 모달과 `startLiveRecording`(`lib/start-live.ts`)을 공유한다.

  `flushNotes()`(#133): 창 닫기·앱 종료는 렌더러를 React cleanup 없이 파괴해 메모 자동저장의 800ms
  debounce 창이 사라진다. main이 그 전에(종료는 "종료 중" 화면·서비스 정지보다 먼저) 5초 상한으로 부른다.
  `api/notes.ts`의 `flushPendingNotes()`가 마운트된 `useAutosaveNote`의 대기 입력을 보내고 이미 나간 PUT까지
  기다린다. 던지지 않는다.

- **시스템 오디오는 마이크에 더해져 한 채널로 올라간다** (`lib/system-audio.ts`, `lib/pcm-mix.ts`, 2026-10-26).
  데스크톱 앱에서만 모달에 "시스템 오디오도 녹음" 스위치가 보인다 — `damwha-audio://system/status` fetch가
  성공하는가로 알고, 브라우저에는 그 스킴이 없어 숨는다. 기본은 켬, 끈 선택은 `damwha:live-system-audio`에
  기억한다. 스트림은 `prepare()` 안에서, 회의를 만들기 **전에** 연다(위 "캐처를 먼저 준비" 규칙 그대로).
  **마이크가 시계다** — 섞인 프레임의 길이는 마이크 프레임과 같아 오프셋·경과 시간 규칙이 안 바뀐다. 시스템
  오디오 큐는 0.5초로 묶고(장치 시계 drift), `begin`에서 비운다. 녹음 도중 스트림이 끝나면 캡처 실패가
  아니라 `status.systemAudio = "lost"`와 토스트 한 번이다 — 마이크는 계속 녹음된다. 스트림이 열려 있는데 비어 있지 않은 청크가 5초
  없으면 `stalled`(다시 오면 `on`, 정체 구간마다 토스트 한 번)이고, 0만 1분 오면 `systemAudioSilent`(세션에 한 번, 권한 확인
  안내 — 재생 없음과 TCC 거부가 같은 모양이라 장애로 단정하지 않는다). 판정은 `lib/system-audio-health.ts`, 감시는 begin ACK 뒤
  1초 타이머로 마이크 프레임과 따로 돈다(이슈 107 DCS-6, 스펙 2026-12-04). 정체는 `RecordingSnapshot.systemAudioStalled`로
  데스크톱 카드에도 간다. 자원 반납은 스트림을
  cancel하고, 그것이 데스크톱 헬퍼를 끄는 유일한 신호다(`desktop/CLAUDE.md` "시스템 오디오").

- **녹음 중 입력 장치가 사라지면 기본 입력으로 이어 간다** (`LiveRecorder.reopenMic`, 2026-11-02). Chromium은 기본 장치로 연
  트랙도 옮겨 주지 않고 `ended`로 끝낸다. 사용자가 고른 장치였어도 기본 입력으로 간다. 5초 안에 못 열면 `device_ended`로
  마감한다. `AudioContext`와 Worklet은 그대로 쓰고, 공백은 2초를 넘으면 서버가 `capture_gap`으로 남긴다. 전환 사실은
  `status.micSwitches`로 나가 토스트와 데스크톱 카드(`RecordingSnapshot.micSwitched`)가 알린다.

- **Worklet 종료는 flush ACK로 끝난다** (`lib/pcm-worklet.ts`, `lib/pcm-worklet-protocol.ts`).
  메시지는 메인→Worklet `begin`/`flush`, Worklet→메인 `ready`/`begun`/`pcm`/`flushed` 넷뿐이고
  타입은 `pcm-worklet-protocol.ts` 한 곳에만 있다(양쪽이 값을 복제하지 않는다). 종료 시 그냥
  끊지 않고 `flush`를 보내 Worklet이 들고 있던 `rest`(청크를 못 채운 마지막 샘플들)를 받아낸 뒤
  `flushed`를 기다린다 — 이게 없으면 마지막 최대 1청크가 통째로 사라진다. `FLUSH_ACK_TIMEOUT_MS`
  (2초)를 넘기면 `capture_flush_failed`를 남기고 **받은 데까지만** 봉인한다(정지를 막지 않는다).
  그 자투리는 `POST /live/stop`의 **본문**으로 실려 간다: 마지막 청크와 봉인 사이에 창을 만들지
  않기 위해서다. 실측(2026-09-07, 프로덕션 빌드, 실제 맥 마이크): 46개 풀 청크 뒤 stop이
  27,392바이트 자투리를 싣고 갔고 `capture_error`는 NULL이었다.

- **`pcm-worklet.ts?worker&url`은 빌드 산출물 검사로만 지킨다.** jsdom에는 `AudioContext`가 없어 vitest는 이 파일을 절대 실행하지 않고,
  vitest/`vite build`는 pre-bundle하므로 초록불이어도 브라우저 동작을 증명하지 않는다.
  `pnpm fe verify:worklet`(`scripts/verify-pcm-worklet.mjs`)이 그 자리를 메운다: `fe/dist/assets/`
  에서 `pcm-worklet-*.js`가 **정확히 하나** 있고 `.ts` 원본이 에셋으로 복사되지 않았음을 확인한
  뒤, 그 산출물을 `node:vm`으로 평가해 protocol 테스트와 같은 begin/flush 시퀀스를 몰아 본다.
  Worklet을 건드렸으면 `pnpm fe build && pnpm fe verify:worklet`을 같이 돌린다. 그래도 실제
  `addModule()`은 브라우저에서만 증명된다.

- **409는 두 종류다.** `expected_offset`만 있는 409는 재동기화 신호(서버의 확정 경계 —
  `job.committed_bytes`로 맞춰 다시 보내라)이고, `code`가 붙은 409는 종료 사유다.
  `PostResult.code`가 값으로 다루는 건 `sealed`와 `duration_limit` 둘(`ServerSeal`)이고,
  024 이전 세션에 대한 거절은 `code: "io_error"`로 온다(디스크 오류가 아니라 호환성 거절인데
  라벨이 그렇다 — 어차피 code가 붙은 409는 전부 종결로 다룬다). `expected_offset`이 **없는**
  409도 종결적 실패다 — 여기서 `offset`을 `undefined`로 만들면 이후 모든 요청이 400이 되고
  봉인해야 할 stop까지 막힌다.

`src/features/settings/` (처리 설정) owns the processing-config surface: `api` (`useProcessingSettings` / `useUpdateProcessingSettings` / `useCapabilities`), `lib` (`PRESET_META` — each preset also pins a `summary_model` — + `SUMMARY_MODEL_OPTIONS` + `PRESET_META_REVISION` — **keep synced with the BE preset definitions**; a `preset_revision` mismatch surfaces a drift notice), and `ui` (`ProcessingSettingsForm`, `OverrideSection`). The `SummaryModel` type and the other wire enums come from `@damwha/contracts` (shared with BE) — never redeclare them locally. Reached via LeftNav "처리 설정" → the `/settings` route.

- **전사 언어는 자유 텍스트가 아니라 카탈로그 셀렉트다** (`STT_LANGUAGE_OPTIONS`, `sttLanguageOptions`, `isSttLanguage`). Whisper는 언어 토큰을 **하나만** 받으므로 다중 선택은 애초에 보낼 곳이 없다 — 한국어 문장에 섞인 영어 단어는 `ko` 하나로 그대로 전사된다. 셀렉트 아래 안내문이 그 사실을 말한다. `auto`는 "언어를 지정하지 않음"이고 워커가 whisper 자동 감지로 옮긴다(파일당 한 언어로 확정). 서버는 **쓰기만** 조이므로(`ProcessingSettingsUpdate.language`가 `SttLanguage`, `ProcessingConfig.language`는 `string`) 카탈로그 밖 값이 내려올 수 있다 — `sttLanguageOptions`가 그 값을 목록 끝에 얹고, 저장 버튼은 막힌 채 이유를 버튼 위에 적는다. 안내를 고급 설정 안에 두면 접혀 있을 때 비활성 버튼의 이유가 안 보인다.

- **업로드 모달은 후속 처리(렌즈/요약)를 미룰 수 있다.** 렌즈/요약 각각 실행 시점을 `SegmentedControl`(`자동 실행 | 나중에 실행`)로 고르고 **기본은 자동 실행**이라 기본 동작은 예전과 같다 — 전사 직후 워커가 두 job을 자동으로 건다. 스위치를 쓰지 않는 이유는 `"...은 나중에" + ON/OFF`가 이중 부정이라 ON이 "실행"인지 "미룸"인지 한 번 더 해석해야 했기 때문. "나중에 실행"을 고르면 multipart에 `defer_lens`/`defer_summary`가 `"true"`로 실리고, BE가 `process_meeting` payload(wire **v5**)의 `followups`를 꺼서 워커가 해당 후속 job을 큐잉하지 않는다. 미룬 뒤 실행하는 경로는 인사이트 패널이 준다: 요약은 `summaryStatus`가 null이라 기존 "요약 만들기"가 그대로 뜨고, 렌즈는 `GET /meetings/:id/lenses`가 함께 주는 `extraction_status`(현재 처리 버전의 마지막 run 상태, null = 돌린 적 없음)로 `LensState`가 "지금 찾기"/"다시 찾기"를 그린다 — **0건과 미실행을 가르는 값이 이것뿐이라** 이 필드 없이는 미룬 회의가 빈 화면으로만 보인다. `'done'`이면 아무것도 그리지 않아 "추출했는데 0건이면 섹션이 사라진다"는 원칙이 유지된다. 버튼은 기존 `useRetryExtraction`(`POST /meetings/:id/lenses/extract`)을 재사용하고, `queued`/`running` 동안 `useMeetingLenses`가 5초 폴링한다. 둘 다 `status='done'`에서만 눌린다. 재처리 다이얼로그에는 이 스위치가 **없다**: 이미 있는 결과를 새 버전으로 갈아끼우는 흐름이라 후속도 같이 따라가야 한다.
- **Override UI exposes preset + summary model.** `OverrideSection` (used by upload + reprocess dialogs) lets the user pick a per-job preset and summary model; the server contract still accepts the other individual field overrides (whisper/devices), but the UI keeps those hidden (approved product-scope reduction) to avoid the confusion of per-knob edits resolving to "custom" — summary model is the one exception, exposed because "just this once, bigger model" is a clear enough ask (it still resolves to `custom` server-side).
- **회의별 전사 언어는 `SttLanguageField`가 맡는다** (업로드·녹음·재처리 dialog, #282). 전역 설정값이 골라진 채로 뜨고, 그것과 다를 때만 `processing.language`를 보낸다 — 언어만 보내도 서버가 preset을 `custom`으로 기록하기 때문이다. `OverrideSection`은 접힐 때 자기 값을 통째로 비우므로 언어를 그 안에 넣지 않고 dialog가 따로 들고 있다가 보낼 때 합친다. 재처리 화면의 초기값도 전역 설정이지 그 회의가 지난번에 쓴 언어가 아니다(API가 내려주지 않는다).
- **화자 확인(`ResolveDialog`)은 워커의 2단계 판정을 그대로 받는다.** BE는 성문 점수가 `IDENTIFY_THRESHOLD` 이상이면 클러스터를 곧바로 그 화자에 묶고(이 경우 여기 안 나온다), 그 아래 `IDENTIFY_SUGGEST_THRESHOLD`까지의 제안 구간에 걸리면 클러스터에 **자기 화자를 그대로 둔 채** 후보만 달아 보낸다(`suggested_speaker_id` / `suggested_speaker_name` / `suggested_similarity`, BE 마이그레이션 `018`). 다이얼로그는 그 후보를 **미리 골라두고** "추천 · 유사도 NN%" 힌트로 이유를 밝히되, 연결은 사용자가 버튼을 눌러야 일어난다. 확정/거절 어느 쪽이든 기존 `POST /meetings/:id/clusters/:clusterId/resolve`가 처리하고 서버가 제안을 지운다 — 별도 엔드포인트는 없다.
- **선택 목록은 `ready` + `provisional` 둘 다다.** `ready`만 담으면 신규 설치는 `ready` 화자가 0명이라 드롭다운이 통째로 비고, 같은 사람을 회의 간에 이어붙일 방법이 사라진다(BE의 원래 버그와 같은 가정이었다). `pending`/`failed`는 성문이 아직 없거나 실패한 상태라 계속 제외하고, 클러스터가 이미 물고 있는 화자도 자기 자신으로의 연결이라 뺀다. `provisional` 화자는 이름이 전부 자동 생성 `Speaker_NNN`이므로 구분 라벨 없이 구분선으로만 나눈다.
- **Reprocess UI:** the `TranscriptPane` header shows a `waveform` button **only for `done`/`failed` meetings** (not `rotateCcw` — that arrow was shared with the far cheaper 요약 다시 만들기, now `sparkles`, and 10초 뒤로) → opens `ReprocessDialog` → `useReprocessMeeting` (in `features/meeting`).
- **GPU is conservative by default:** GPU is allowed only when `caps?.gpu_eligible === true` (unknown/loading/failed ⇒ disallowed). Because every preset uses GPU diarization, preset cards are disabled when not eligible. The GPU switch is asymmetric — turning **on** (cpu→gpu) is blocked when ineligible, but turning **off** (gpu→cpu) is always allowed (recovery path for a migrated DB).

`src/features/models/` (모델) owns the Settings › 모델 card: `api` (`useModels` — `GET /models`, polls every 3 s only while the server says `pending`), `lib` (`rows.ts` — row copy, default visibility, the "이 설정으로 쓰는 모델" summary lines — `summaryLines(view, pick)` builds the 전사·요약 lines from the **form's unsaved pick**, 렌즈 추출·기본 from the server; sizes use `@/shared/lib/format-bytes` — 1000-based, shared with the upload 507 message), `ui` (`ModelsCard` = the storage list only; `ModelsInUse` = the summary, rendered inside the 처리 방식 section of `ProcessingSettingsForm`). Short model names come from `modelShortLabel` in `features/settings/lib/presets.ts` — do not copy the label Records. Saving processing settings invalidates `["models"]`. D2: `lib/actions.ts`가 행 버튼(`rowAction`)과 job 오류 문구(`jobErrorText`, **code로만** 고름)·409 문구(`conflictText`)를 정한다. `ApiError.code`는 서버 본문의 `code`를 항상 싣는다. 화자 분리 모델 받기는 `useDiarizationGate().run()`을 거친다.

`src/features/lens/` (전역 렌즈 대시보드) owns the "모든 회의" view — `api` (`useLensList` infinite query, `useLensExtractionStatus` polling every 10s, `useSetLensCompletion`, `useRetryExtraction`), `lib/map-item.ts` (wire → view mapping incl. primary evidence), `model` (`LENS_META` = **action/decision/promise only**), and `ui` (`LensDashboard`, `LensList`, `LensFilterBar`, `LensExtractionBanner`). Design: `../be/docs/superpowers/specs/2026-07-21-lens-global-dashboard-design.md`.

- **`topic` is not a dashboard kind.** Topics are saved searches (roadmap 작업 4), so the lens domain here carries three kinds; don't reuse the meeting-domain `LensKind`.
- **Completion filter is a single-value segment** (`열림|완료`) because BE `completion_status` takes one value — there is no combined view. Toggling completion optimistically removes the row from the current list.
- **Evidence jump navigates to `/meetings/:id?u=<utteranceId>`** — the URL carries both the highlight and the audio seek, so search jumps and lens evidence jumps behave identically. Historical items whose utterance no longer exists after reprocess surface a toast and drop `?u=` with `replace: true`.

**회의 태그·폴더·최근 본 회의** — 화면 배치와 그 이유는 [`docs/feature-notes.md`](docs/feature-notes.md). 고칠 때 깨기 쉬운 것만:

- 태그는 분류(한 회의에 여럿), 폴더는 위치(정확히 하나, 미지정이면 서버가 `기본 폴더`). 태그는 항상 이름 목록 전체를 `PUT /meetings/:id/tags`로 보낸다 — 관리 화면 없음, 안 쓰는 태그는 서버가 지운다. 추천 태그(`tagSuggestions`)는 자동으로 붙이지 않는다.
- 사이드바 태그·폴더 선택과 ⌘K `facets` 태그 필터는 서로 독립 상태이고, `GET /tags`·`GET /folders`에서 사라지면 선택이 풀린다.
- 폴더별 회의 수는 `GET /folders`가 아니라 `useMeetings()` 목록에서 센다. 폴더 삭제는 `["meetings"]`·`["meeting"]`도 무효화한다(서버가 회의를 기본 폴더로 옮긴다). 기본 폴더에는 `…` 메뉴가 없다.
- 렌즈 개요 쿼리 키는 `["lens-overview", …]` — `["lenses"]` 아래에 두면 완료 토글의 낙관적 갱신이 이 캐시를 무한 목록 모양으로 다뤄 깨진다.
- 최근 본 회의는 `localStorage`(`damwha:recent-meetings`, 최대 15)에만 둔다 — 서버 기록 없음. 삭제·녹음 폐기는 `removeMeetingCaches`가 여기서도 지운다.

**URL contract:** `/` → replace-redirects to `/meetings` (opening the app lands on the card list, not a single meeting) · `/meetings/:id` meeting detail · `/meetings/:id?u=<utteranceId>` highlights that utterance and seeks the audio to it · `/meetings` all-meetings card list · `/folders/:folderId` one folder's card list (both take `?tab=mine|decisions|fav&sort=oldest|longest&page=N&size=20|30` — page size defaults to 10, unknown values fall back to it) · `/lenses/:kind` global lens dashboard · `/speakers` · `/settings`. The insight-pane tab and the sidebar meeting-list filter are intentionally not carried in the URL.

- **공유 (`features/share/`, spec 2026-10-09 selfhost).** 회의 헤더의 `ShareButton`, `ShareDialog`(범위 → 미리보기 → 고지·동의,
  관리 화면), 설정의 `SharedLinksSection`. 공유 라우트가 404면(Docker·데모 실행) 훅이 `"disabled"`를 돌려 UI를 통째로 숨긴다.
  미리보기는 be `POST …/share/preview`가 만든 **실제 페이로드**를 `@damwha/share-view`로 그리고, 그 미리보기가 성공해야
  공유 버튼이 켜진다. 문구는 `share` 네임스페이스(ko/en).

## Styling & design system

**Read [`DESIGN.md`](DESIGN.md) before creating or modifying any UI.** It holds the design intent, the "situation → token" index, interaction-state requirements, and the hard Don'ts (check both themes, no raw hex, no shadows on flat cards, no ad-hoc tokens). Don't re-derive visual decisions per screen — DESIGN.md is what keeps them consistent.

Division of labor: `DESIGN.md` = how it should look and why · `src/index.css` = the actual values (single SoT) · `src/shared/ui/` = the implementation. **Never copy token values into `DESIGN.md`** — it names tokens only, so the two can't drift.

**Tailwind v4 via `@tailwindcss/vite` — there is no `tailwind.config`.** All theming is CSS-first in `src/index.css`:

- `:root` holds the Damwha (Timbre) design tokens: raw scales (`--gray-*`, `--accent-*`, speaker palette `--spk-N-*`) and **semantic aliases** (`--surface-*`, `--text-*`, `--border-*`). Reference the semantic aliases in components, not raw scales.
- The **shadcn token contract** (`--background`, `--primary`, `--sidebar-*`, …) is mapped _onto_ those Timbre semantics at the bottom of the `:root` block, so shadcn components render on-brand automatically. Caveat: shadcn's `--accent` means "hover/subtle surface", and the primary button's ink is `--primary` (not `--accent`).
- **The accent scale is split by role, on purpose.** `--accent-9/10` are the neutral ink pair behind `--accent-solid` (primary button surface); `--accent-1/2/3/6/11/12` are the mint ramp behind `--accent-bg` / `--accent-text` / `--focus-ring` (selection, links, focus). Making the whole scale neutral would collapse "selected row" into "hovered row" — both grey. `--accent-11` doubles as `--text-link`, so it has to clear 4.5:1 on `--surface-app`.
- **`.dark` (right after `:root`) is the dark token set**, switched by `class="dark"` on `<html>`. Raw scales keep their names and roles and only change value, so components that reach for `--gray-*` directly still land right. The switch is decided twice: `index.html`'s inline script before first paint (it cannot import modules) and `src/shared/lib/theme.ts` (`themeStore`) afterwards, with `useTheme()` in `src/shared/lib/use-theme.ts`. The two copies of the rule are pinned together by `src/app/theme-inline-script.test.ts` — change one, change both. Speaker `-solid` values are not redefined in `.dark`.
- `@theme inline` / `@theme` blocks expose these as Tailwind utilities (`bg-primary`, `text-spk-1-text`, `rounded-md`, dense `text-*` scale, Inter + Geist Mono).
- **Speaker `-solid` values carry white initials** (`shared/ui/avatar.tsx`), so any new `--spk-N-solid` must clear 3.5:1 against white. `-bg` is the pale utterance surface and `-text` the ink on it.

The 2026-08 retone moved the reference tone to Mintlify's **documentation** surfaces. The source spec is kept as a dated snapshot at [`docs/design-references/mintlify.md`](docs/design-references/mintlify.md) — **read its header before reusing any value from it.** Only 13 of its 26 colours were taken verbatim; the other 39 in `index.css` are derived, because the reference's own accent fails contrast as a link colour and the speaker palette has no counterpart in the spec at all. It changed **colour, typeface, and radius only** — the dense `--text-*` scale, `--rail-nav`/`--rail-insight`, spacing, and component structure were deliberately left alone. Don't widen the body or the section rhythm to "match the reference": that is Mintlify's marketing rhythm, and this app is a three-pane dense reading shell. The brand mark was repainted in a **follow-up** commit, after the retone landed, so the indigo icon would stop fighting the mint accents.

**The mark lives in four files, not two.** `shared/ui/brand-mark.tsx` and `public/favicon.svg` hold the geometry; `public/favicon.ico` (16/32/48, PNG-in-ICO) and `public/apple-touch-icon.png` (180×180) are rasters derived from that same geometry, and `index.html`'s `theme-color` is a fifth place the base hue appears. The sixth is outside `fe/`: the desktop app icon `desktop/build-resources/icon.svg` (same geometry on the macOS 824-in-1024 grid) the `icon.icns` that `desktop/scripts/build-icon.sh` renders from it via headless Chrome, and an inline copy on the startup screen `desktop/shell/status.html`. Change one, change all six — the rasters had already drifted once. There is no SVG rasteriser on this machine; they were regenerated by drawing the SVG onto a `<canvas>` in a browser and reading `toDataURL()`, which preserves the transparent corners that a page screenshot would flatten to white. The fills are **flat** — no gradients — because the mark has to hold up at 16px.

shadcn config (`components.json`): **new-york** style, `lucide` icons, aliases pointing at `@/shared/*`. Components follow the CVA pattern — variants defined with `class-variance-authority`, co-located with the component, e.g. `buttonVariants` exported alongside `Button`.

**When you add a new `<name>Variants` CVA export** (or any other non-component export from a component file), register the name in `eslint.config.js` under `react-refresh/only-export-components` → `allowExportNames`. Otherwise lint fails.

## Conventions

- **TypeScript strict + `verbatimModuleSyntax`** → type-only imports must use `import type { ... }`. `noUnusedLocals`/`noUnusedParameters` are on.
- **Prettier:** double quotes, semicolons, trailing comma `all`, printWidth 80. Run `pnpm format` before finishing.
- UI copy, commit messages, and design/spec docs are written in **Korean**.
- Honor `prefers-reduced-motion` (already handled globally in `index.css`); convey loading state via `aria-busy` / `role="status"`, not motion alone.

## Docs

`docs/superpowers/specs/` and `docs/superpowers/plans/` are **dated snapshots** (e.g. the scaffold design/plan) and are not edited after the fact. Record ongoing/changed decisions in the **living docs** instead:

- `CLAUDE.md` (this file) — how to work in this repo
- `DESIGN.md` — how the UI should look; keep its token index in sync when `src/index.css` tokens change
- `docs/product-concept.md` — what the product is (개념 정의서)

## Behavioral guidelines

General agent guidelines (think before coding, simplicity, surgical changes, verifiable goals) live in the root [`CLAUDE.md`](../CLAUDE.md).
