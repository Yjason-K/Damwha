# desktop/ — Damwha macOS 앱 (Electron)

Electron main이 네 서비스를 감독한다 — 번들 PostgreSQL, NestJS API(자식), worker·embed. **packaged는 번들 python(`Resources/python/bin/python3.12 -m …`)으로 돌고 저장소 체크아웃을 모른다**(Phase 4 Part 2). dev만 `uv run`과 저장소를 쓴다. 설계는 Phase별 스펙에 있다:
[Phase 1](../docs/superpowers/specs/2026-09-11-electron-phase-1-app-foundation-design.md) ·
[Phase 2](../docs/superpowers/specs/2026-09-12-electron-phase-2-service-orchestration-design.md) ·
[Phase 3](../docs/superpowers/specs/2026-09-14-electron-phase-3-embedded-postgres-design.md) ·
[Phase 4](../docs/superpowers/specs/2026-09-16-electron-phase-4-embedded-python-runtime-design.md).

## 명령

```bash
pnpm desktop:dev     # build-postgres.sh·build-python.sh·build-ffmpeg.sh·build-models.sh(넷 다 캐시)·build-cli.sh·build-system-audio.sh → tsc → electron .
pnpm desktop:build   # 위 여섯 → tsc → be·fe build → pnpm deploy → electron-builder
                     #   → hardened runtime 서명(plist 둘) → check-bundle
bash desktop/scripts/build-postgres.sh [--fresh]               # 내장 PG
bash desktop/scripts/build-python.sh   [--fresh|--print-key]   # 내장 Python 3.12 + worker 층 (1.3 GB)
bash desktop/scripts/build-ffmpeg.sh   [--fresh]               # 내장 ffmpeg·ffprobe
bash desktop/scripts/build-models.sh   [--fresh]               # 화자 분리 모델 스테이징 (31 MB, 빌드 머신만 HF 토큰)
bash desktop/scripts/publish.sh --notes-file <파일>            # 릴리스 발행 — 공개 동작, 아래 "서명·배포"
bash desktop/scripts/build-icon.sh                             # build-resources/icon.svg → icon.icns (결과 커밋, 마크를 고쳤을 때만)
```

캐시는 `desktop/.cache/{postgres,python,ffmpeg,models}`, 스테이징은 `desktop/build/<이름>` (둘 다 gitignore).

**캐시가 비면 `desktop:dev`도 1.3 GB를 빌드한다** — Python 런타임 층 ~140초 + worker 층 ~150초
(`~/.cache/uv`가 온난할 때). 캐시가 적중하는지 확인하려고 그냥 돌리면 미스일 때 그 자리에서
빌드가 시작되므로, 두 층의 키와 적중 여부만 보려면 `build-python.sh --print-key`를 쓴다.

루트 `pnpm build`·`pnpm dev`는 이 여섯을 빌드하지 않고 Electron을 띄우지 않는다.

## 번들 — `Resources/` 아래 일곱

`desktop/build/<이름>`에 스테이징한 것을 `electron-builder.yml`의 `extraResources: - from: build`가
그대로 `Contents/Resources/<이름>`으로 싣는다. dev는 `desktop/build/`를 같은 자리로 본다 (Phase 4 §6.1).

| `Resources/` | 만드는 것 |
| --- | --- |
| `api/` | `package.mjs` — `pnpm deploy` 산출물에 `dist/public`으로 SPA를 얹는다 |
| `postgres/` | `build-postgres.sh` |
| `python/` | `build-python.sh` — 인터프리터·의존성 층(`rt-<키>`) 위에 `damwha_worker` 층(`wk-<키>`) |
| `ffmpeg/` | `build-ffmpeg.sh` |
| `models/` | `build-models.sh` — pyannote community-1 (CC-BY-4.0). 서명 대상 아님, `.app` 봉인에 들어간다 |
| `cli/` | `build-cli.sh` — `damwha`(런처, 원본 `scripts/cli-launcher.sh`)와 `damwha.cjs`(esbuild 번들). 서명 대상 아님 |
| `system-audio/` | `build-system-audio.sh` — `damwha-system-audio`(원본 `native/system-audio/main.swift`, swiftc). `package.mjs`가 entitlements 없이 runtime으로 서명, `check-bundle` 25번. 같은 스테이징 디렉터리에 `damwha-mic-watch`(원본 `native/mic-watch/main.swift`, `check-bundle` 25번)도 들어간다 |

**시스템 오디오 (2026-10-26).** 실시간 녹음에 화상회의 상대 목소리를 섞는다. 헬퍼는 CoreAudio Process Tap(macOS 14.2+)으로
이 맥에서 나는 소리(담화 자신은 뺀다)를 16 kHz·mono·int16 LE로 stdout에 흘리고, stdin EOF·SIGTERM에 tap을 지우고 끝난다.
렌더러는 커스텀 스킴 `damwha-audio://system/{status,pcm}`를 fetch해 받는다(`windows/system-audio-protocol.ts`) — **스펙
§6.11(렌더러 → main 경로 없음)의 첫 예외**다(둘째는 `damwha://app/__api`, 아래 "화면 origin"). preload·IPC는 여전히 없다. 허용 origin만 받고(packaged 화면 `damwha://app`의 fetch는 Origin·referrer를 싣지 않아 main의 `webRequest.onBeforeRequest` 관문이 호출 프레임의 origin을 본다 — `maySystemAudioCaller`, 이슈 122), 한 번에 헬퍼 하나,
본문을 cancel하면 헬퍼가 꺼진다. 새로고침·창 파괴에서 Electron이 본문을 cancel한다는 보장이 없어 main이
`did-start-navigation`(메인 프레임·다른 문서)·`render-process-gone`·`destroyed`에서 `stopAll()`을 부르고
(`stopOnRendererReset`), `beginQuit`도 부른다. 시작 중이던 헬퍼도 그때 꺼진다. 렌더러가 읽지 않아 본문 큐가
`SYSTEM_AUDIO_MAX_QUEUED_BYTES`(1 MiB, 약 32초)에 닿으면 본문을 실패로 끝내고 헬퍼를 끈다(#85) — 헬퍼 stdout을 멈추는
backpressure는 쓰지 않는다(쓰기에서 막힌 헬퍼는 stop() 뒤에도 끝나지 못한다). fe는 그것을 `lost`로 받는다. 헬퍼는 장치가 도는 동안 무음이어도 0을 흘리므로, 바이트가 5초 끊기면 fe가 `stalled`로 보고
감지 카드가 "시스템 소리가 들어오지 않아요"를 10초 펼친다(`RecordingSnapshot.systemAudioStalled`, 이슈 107 DCS-6). 출력 장치 변경 때
실제로 바이트가 멈추는지는 실측 전이다 — 헬퍼는 여전히 시작할 때의 출력 장치에 묶인다.
- "담화 자신은 뺀다"는 Electron main **과 그 자식 전부**다 — Chromium은 소리를 오디오 서비스 utility 프로세스에서
  낸다. 제외 목록은 tap을 만들 때 한 번 정한다(돌고 있는 tap의 설명을 바꾸면 `'!hog'`로 거부됨, 실측). 녹음기가
  마이크를 연 뒤에 헬퍼를 띄우므로 그때 오디오 서비스는 이미 CoreAudio 프로세스다 — 이 순서를 바꾸지 않는다.
- 권한은 "시스템 오디오 녹음" TCC이고 주체는 헬퍼를 띄운 앱이다(dev에서는 터미널). Info.plist의
  `NSAudioCaptureUsageDescription`이 없거나 권한이 거부되면 tap은 **오류 없이 0만** 흘린다 — 알려진 한계다.
- Electron의 `setDisplayMediaRequestHandler` loopback을 쓰지 않는 이유: 화면 소스를 같이 요청해야 하고, 앱이 픽커를
  쥐면(`useSystemPicker: false`) 오디오 트랙이 `ended`로만 나오는 버그가 열려 있다(electron/electron#52738).

## 화면 origin — `damwha://app` (이슈 122, 2026-11-30)

packaged 화면은 API 포트가 아니라 고정 origin `damwha://app`에서 뜬다 — 예전처럼 `http://127.0.0.1:<API 포트>/`에서 띄우면
3000이 막혀 포트가 바뀔 때마다 localStorage(테마·최근 회의 등)가 갈렸고, API가 재시작해 포트가 바뀌면 창이 옛 포트에 남아
모든 요청이 실패했다. 스펙 `docs/superpowers/specs/2026-11-30-issue-122-stable-ui-origin-design.md`.

- **스킴은 정적 서빙만 한다** (`windows/app-protocol.ts`). SPA 산출물은 `Resources/api/dist/public`. API는 화면이 http로
  **직접** 부른다(CORS, be가 정확히 `damwha://app`만 예외로 받는다 — `be/src/access/access-policy.ts`). 프록시는 Electron
  44.3에서 취소·호출자 판별·메모리가 성립하지 않아 버렸다(스펙 §2).
- **`damwha://app/__api`가 §6.11의 두 번째 예외다** — 읽기 전용, 본문 없음. api가 running이고 origin·instance가 있으면
  `{base, instance}`, 아니면 503 `API_NOT_READY`. fe(`VITE_API_BASE_URL=desktop` 빌드, `fe/src/shared/api/api-base.ts`)가
  이것을 5초(숨김 30초)마다·포커스 때 보고, 바뀌면 쿼리 전체를 무효화한다. main → 렌더러로 미는 통로는 없다.
- **옛 설정 1회 이전** (`app/ui-origin-migration.ts` 판단, `windows/migration-window.ts` 숨은 창). 첫 화면 로드 전, 앱의 api가
  정확히 `http://127.0.0.1:3000`일 때만 옛 origin의 다섯 키를 읽어 새 저장소에 **없는 키만** 쓴다. 성공하면
  `<userData>/ui-origin-migration.json`, 실패·시간 초과(5초)면 표시 없이 로그만 남기고 다음 기동에 다시. 언어 키는 옮기지 않는다.
- 두 스킴은 한 `registerSchemesAsPrivileged` 호출로 등록한다(ready 전에만 된다). packaged의 `allowedOrigins()`는 `[damwha://app]`이다.
- packaged be도 `dist/public`을 `http://127.0.0.1:<포트>/`에서 여전히 서빙하지만, 그 번들은 `damwha://app/__api`를 찾으므로 일반 브라우저로 열면 동작하지 않는다 — 지원하지 않는 사용이다.

## 회의 감지 (2026-11-01)

Zoom·Chrome(Meet)이 마이크를 쥐면 카드를 띄워 녹음을 권한다. 스펙은
`docs/superpowers/specs/2026-11-01-meeting-detection-design.md`.

- **헬퍼 `damwha-mic-watch`.** CoreAudio의 프로세스별 입력 상태를 폴링해 JSON 줄로 stdout에 쓴다. 마이크를 열지
  않고 TCC 권한도 필요 없다. 변화가 있을 때만 줄을 쓰고, 오류가 나면 종료한다.
- **판단은 전부 `app/meeting-detection.ts`.** 순수 상태 기계이고 타이머·창·렌더러는 deps로만 만진다.
  `DETECTION_TARGETS`는 Zoom + Chrome이다. Teams는 실측 전이라 뺐다.
- **`불명` 규칙.** 헬퍼 종료·오류·일시 중단(suspend)이면 상태를 모른다. 판단은 전체 스냅숏을 한 번 받은 뒤에만
  하고, resume·재활성화 뒤에는 이유와 무관하게 main이 헬퍼를 재기동해 새 스냅숏을 받는다(헬퍼는 변화가 있을
  때만 쓰므로 재기동이 유일한 방법이다).
- **카드 `shell/detect.html`.** `type:"panel"` 창이고 `showInactive`로 띄워 포커스를 뺏지 않는다. 버튼은
  `next()` 반환값으로만 main에 닿는다 — 그래서 §6.11에 새 예외가 없다. `회의 보기`는 사용자가 직접 눌렀으니
  `app.focus({ steal: true })`로 담화를 활성 앱으로 올린다.
- **녹음 중 알약 `shell/pill.html`.** 카드로 시작한 녹음이 도는 동안 카드를 대신하는 별도 `panel` 창이다
  (`windows/pill-window.ts`). `focusable: false`라 포커스를 받지 않는다. 옮기기는 `-webkit-app-region: drag`가 아니라
  페이지 JS가 하고(`drag` 이벤트로 main이 창을 옮긴다) 버튼은 `next()`로 답한다 — `-webkit-app-region: drag`가 호버와
  클릭을 삼켰기 때문이다(전체 화면 Chrome Meet에서 실측, 스펙 2026-11-02 §3). 경고가 나면 카드가 10초 동안
  펼쳐졌다가 알약으로 돌아오고, 녹음 중 뜨는 카드는 알약이 있는 화면에 나타난다. 자리는 `detection-state.json`의
  `pill`에 저장한다.
- **자동 정지는 카드로 시작한 녹음만.** 모달 등 다른 경로의 녹음은 건드리지 않는다.
- **호출 상한.** 렌더러 호출 3초, `finish` 90초(flush 2 + drain 60 + POST 10 + 409 재POST 10 + 여유), 정지는 handshake,
  시작 60초는 상태 기계 안에서 잰다.
- **상태 저장.** `<userData>/detection-state.json`(`{"enabled":bool,"pill":{x,y}|null}` — `pill`은 알약을 마지막으로 둔 자리)과 앱 메뉴의 체크박스. 끄면 헬퍼가 종료된다.
- **T0 실측.** Zoom·Meet은 음소거여도 입력을 쥔다. 회의가 끝나면 입력이 내려간다. 백그라운드 시작은 Electron
  44.3에서 `autoplayPolicy` 설정 없이 됐다.

**`cli/`는 번들의 Electron 바이너리에 기댄다.** 런처가 `ELECTRON_RUN_AS_NODE=1 Contents/MacOS/Damwha damwha.cjs …`로
돌리므로 별도 Node가 필요 없다 — 그래서 Electron 퓨즈의 `RunAsNode`를 끄면 CLI가 죽는다(지금은 켜 둔
기본값이고 `check-bundle` 24번이 `--version` 실행으로 잡는다). `~/.local/bin/damwha`는 이 런처를
가리키는 심볼릭 링크이고, 런처는 링크를 `readlink` 루프로 스스로 끝까지 따라간다(macOS에 `readlink -f`가
없다). 번들 밖(dev `desktop/build/cli`)에서는 PATH의 `node`로 떨어진다. spec 2026-10-20 §2.6.

**`api.json`.** API가 준비되면 `<userData>/api.json`(`{port, app_pid, instance, version}`)을 쓰고 정지·종료 중에도
확실히 지운다(`services/api-file.ts`). `damwha` CLI가 앱의 API를 찾는 유일한 길이고, `instance`는 기동마다 새
nonce라 `/health`와 맞대어 옛 파일이 새 API를 가리키는 일을 막는다. 앱은 API 프로세스에 `DAMWHA_CLI_LAUNCHER`(런처
경로)를 넘겨 `/api/integrations`를 켠다 — 없으면 설정 화면의 CLI · MCP 섹션이 없다.

서명은 electron-builder가 아니라 `package.mjs`가 그 뒤에 한다(`identity: null`이 자동 탐색을 끈다).
**plist 둘로 갈린다** — `build-resources/entitlements.python.plist`(키 둘)는 `Resources/python`의
Mach-O 전수와 `Resources/ffmpeg/bin/*`에, `entitlements.mac.plist`(키 셋 — 둘 + `allow-jit`)는
`.app` 본체에 `--deep`으로. 둘 다 `--options runtime`이다.

- **안쪽을 먼저 서명한다.** `.app` 서명이 Resources를 해시로 봉인하므로 순서가 뒤집히면 봉인이
  서명 전 내용을 가리키고 `codesign --verify`가 깨진다.
- `.app`에 python plist를 주면 V8이 `allow-jit` 없이 CodeRange 예약에 실패해 rc=133으로 죽는다.
  거꾸로 Python 트리에 `allow-jit`은 주지 않는다 — 안 쓰는 권한이다.
- `Resources/postgres`도 hardened runtime을 진다(Ruling R12, Task 6) — entitlements는 주지 않는다.
  원래는 "별개 프로세스라 자기 서명의 플래그로 돈다"며 runtime을 걸지 않았으나, Apple 공증이 번들 안
  실행 파일에 hardened runtime을 요구한다(실측: 제출 id 88197b1f-daae-41bc-aa68-e62176a321de가
  `postgres/bin`의 실행 파일 32개 전부를 "hardened runtime 없음"으로 거절했다, task-6-report.md).
  entitlements를 안 주는 이유는 그대로다 — postgres 트리 전체(pgvector·pg_bigm 포함)가 이미 같은
  Team ID로 서명돼 있어 hardened runtime의 library validation이 disable-library-validation 없이도
  통과한다(2026-09-21 실측: 재빌드한 앱을 띄워 postgres가 pgvector 0.8.6·pg_bigm 1.2를 로드하며
  뜨는 것과 api·worker의 DB 연결을 확인했다). `check-bundle.mjs`의 hardened runtime 단언은 이제
  postgres·python·ffmpeg 트리와 `Contents/Frameworks`(8b — Squirrel의 ShipIt, 최종 리뷰 I3) 전부에
  건다. `lib/signing.mjs`의 `codesign()`과 `package.mjs`의 `signAll()`은 runtime을 **기본으로
  켠다** — entitlements가 없다는 것은 runtime을 끌 이유가 아니다(R12).
- 서명한 뒤 **번들 python을 실행하지 않는다.** `__pycache__`가 봉인 밖에 생기고, `.pyc`에는
  빌드 머신의 절대 경로가 `co_filename`으로 박힌다 (`check-bundle.mjs`가 둘 다 잡는다).

## 서명·배포 (Phase 6a)

Developer ID로 서명하고 공증까지 마친 DMG로 배포한다. ad-hoc은 더 없다 — `signing.json`이
없거나 그 신원이 키체인에 없으면 패키징이 그 자리에서 죽는다(`scripts/lib/signing.mjs`).

- **신원은 `desktop/scripts/signing.json`**(gitignore 아님, 비밀이 아니다) — `identity`(sha1
  지문 `C35965CC0997E3897DED5C0975B4064D8AA4E27A`), `teamId`(`L5Y9SZHGRN`), `notaryProfile`
  (`damwha`, 키체인 앱 암호 프로필 이름). **이름이 아니라 지문을 쓴다** — 이 키체인에 동명
  `iPhone Distribution` 항목이 넷 있고, 2026-09-13에 이름 중복이 `codesign`을 `ambiguous`로
  실패시킨 적이 있다.
- **개인 키·`.p12` 백업은 `~/Documents/damwha-signing`**(0700, 저장소 밖·커밋 안 함) —
  `signing.mjs:35`가 신원을 못 찾으면 이 경로에서 import하라고 바로 안내한다. **잃어도 업데이트와
  TCC·`safeStorage` 연속성은 끊기지 않는다.** 앱의 designated requirement가 인증서가 아니라 팀에
  묶여 있다 — `codesign -d -r- out/mac-arm64/Damwha.app`(2026-09-21): `identifier "kr.damwha.app"
  and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] and certificate
  leaf[field.1.2.840.113635.100.6.1.13] and certificate leaf[subject.OU] = L5Y9SZHGRN`. 인증서
  해시도 공개 키도 없다. 같은 팀으로 새 Developer ID Application 인증서를 발급받아 서명한 앱도
  이 요구 조건을 만족하므로, TCC와 키체인은 그것을 같은 앱으로 본다. 키를 잃은 비용은 폐기·
  재발급과 `signing.json`의 지문 교체이고, 그동안 릴리스를 못 낸다 — 그래서 백업은 여전히 둔다.
  (재발급을 실제로 해 보지는 않았다. DR 판독에서 내린 결론이다.) **스펙 §3-7은 "이 맥 밖에 한 벌 더
  둔다"고 적었으나, 실제로 그렇게 됐는지는 확인된 적이 없다 — 위치 미기재, 사용자 확인 필요.**
- **6a 이전(ad-hoc) 빌드 이력이 남은 맥은 업데이트 때 키체인 암호를 1회 묻는다.** T12 실측
  (2026-09-22, macOS 26.x) — ad-hoc 빌드를 실행한 이력이 있는 맥에 Developer ID 빌드를
  덮어쓰면 키체인 접근 창이 뜬다("… 키체인의 기밀 정보를 사용하려고 합니다 … 'login' 키체인
  암호"). 토큰 재입력·마이크 권한 재요청은 없다. 그 이력이 없는 맥은 아무것도 안 묻는다. 두
  맥의 유일한 차이가 그 잔재라 원인으로 보지만 **표본 1**이다(결과 문서 §2 P6a-C11).
- **`--release`가 유일한 새 플래그다**(`pnpm run package:release` = `package.mjs --release`).
  없으면(`pnpm desktop:build`가 쓰는 `package:desktop`) 지금까지와 같은 `--dir`뿐 — 공증·DMG가
  전혀 안 돌아 개발 루프 시간이 늘지 않는다. `--release`일 때만: 태그가 버전과 맞는지 확인(어긋나면
  electron-builder 앞에서 멈춤) → `.app` 공증·스테이플 → `check-bundle` 재확인 → `--prepackaged`로
  DMG 생성(재서명하지 않고 이미 서명·스테이플된 바이트를 그대로 담는다) → DMG 서명·공증·스테이플·
  `sha256` → 마운트해 안의 `.app`도 재검증. **`gh release create`는 여기 없다** — 자산 발행은
  별도 스크립트 `scripts/publish.sh`다(아래). 되돌리기 어려운 공개 동작을 빌드에 숨기지 않는다.
- **정책(2026-09-23~): Damwha는 데스크톱 앱으로만 배포한다.** 셀프호스팅 웹 배포(`v<version>`
  태그, `deploy/release.sh`·`deploy/Makefile`)는 걷어냈다 — `v0.1.1`~`v0.2.3` 태그는 과거 기록으로만
  남는다. 저장소의 "Latest"는 이제 데스크톱 릴리스다.
- **태그는 `v<version>`이다 (2026-09-23~, Phase 6b-1 스펙 §3-2).** 6a는 웹 배포의 `v<version>`과
  구분하려고 `desktop-v<version>`을 썼고, 웹 배포를 걷어낸 뒤 관례대로 되돌렸다. 이미 나간
  `desktop-v0.3.0`·`desktop-v0.3.1`은 이름을 바꾸지 않는다(공유된 링크). 앱의 새 버전 조회
  (`src/update/release-check.ts`)는 `v*`와 옛 `desktop-v*`를 다 읽는다. 규칙은
  `scripts/lib/release-tag.mjs` 한 곳에 있다.
- **데스크톱 릴리스는 `bash desktop/scripts/publish.sh --notes-file <파일>`로 낸다 — 손으로
  `gh release create`를 치지 않는다.** 스크립트는 gh를 부르기 전에 작업 트리가 깨끗한지, 태그
  `v<version>`이 HEAD를 가리키고 원격(origin)에도 같은 커밋으로 있는지(R22 — 없으면
  `--verify-tag`가 거절한다), `out/`의 DMG가 `.sha256`과 맞는지, **그 DMG가 태그 커밋의 깨끗한
  빌드인지**(이슈 #86, `scripts/lib/release-provenance.mjs`) 보고, 하나라도 어긋나면 아무것도
  내지 않는다. 마지막 검사는 `package.mjs --release`가 DMG 옆에 남기는 `<dmg>.provenance.json`
  (버전·태그·40자 커밋·DMG 이름·sha256)이 태그 커밋·실제 해시와 맞는지, DMG를 읽기 전용으로
  마운트해 읽은 `build-info.json`이 같은 커밋이고 `-dirty`가 아닌지다 — 해시만 보면 `out/`에
  남은 예전 커밋·dirty 빌드가 자기 체크섬과 함께 통과한다. provenance 파일은 DMG·`.sha256`과
  함께 릴리스 자산으로 올라간다. `package.mjs --release`도 dirty 빌드를 build-info를 쓰는 자리에서
  거절한다. 개발용 빌드(`package:desktop`)와 `check-bundle`은 `-dirty`를 그대로 허용한다.
  태그 푸시는 하지 않는다 — 사람이 먼저 한다. 발행은 `--verify-tag --latest`로
  하고(데스크톱 릴리스가 저장소 Latest가 된다), **발행 뒤 태그 없는 `gh release view`(= 저장소
  Latest)가 방금 낸 태그와 같은지 다시 본다.** 다르면 고치는 명령(`gh release edit v<ver>
  --repo Yjason-K/Damwha --latest`)을 출력하고 실패한다 — 자동으로 고치지는 않는다. 노트에는
  최소 macOS(15.0)를 적는다(스펙 §7.1).
- **최소 macOS 15.0을 세 자리가 같은 값으로 강제한다** — `scripts/lib/build-target.sh`의
  `MACOSX_DEPLOYMENT_TARGET`(postgres·ffmpeg 소스 빌드가 source), `electron-builder.yml`의
  `LSMinimumSystemVersion`, `scripts/lib/minos.mjs`의 `MAX_MINOS`(`check-bundle`이 번들 Mach-O
  전수의 `vtool -show-build` 값을 이 상한과 비교해 초과하면 exit 1). mlx·mlx-metal은
  `scripts/mlx-pin.txt`로 15.0 휠을 직접 URL 고정한다 — uv의 플랫폼 태그로는 못 고른다.

## 새 버전 알림 (Phase 6b-1)

- `src/update/`는 electron을 값으로 import하지 않는다. 조회(`release-check.ts`)·건너뛴 버전
  (`update-state.ts`, `<userData>/update-state.json`)·대화상자 옵션(`dialogs.ts`)·정책
  (`update-flow.ts`)·타이머(`scheduler.ts`)·모달 카운터(`modal-tracker.ts`)·플로우와 스케줄러의 소유(`update-wiring.ts`). `main.ts`는 잎만 준다.
- 조회는 `GET /repos/Yjason-K/Damwha/releases`의 모든 페이지에서 `v*`·옛 `desktop-v*` 중 최대를
  고른다. `/releases/latest`에 기대지 않는다. 다운로드 URL은 응답이 아니라 태그로 만든다.
- 자동 확인은 packaged에서만, 담화 화면이 처음 **실제로** 붙은 뒤(`main-window-controller`의 `updateTarget()`, loadURL 성공 뒤)
  1회 + 24시간. 타이머 해제는 `beginQuit` — `before-quit`이 아니다(종료 취소 뒤에도 살아야 한다).
- 실측용 env `DAMWHA_UPDATE_CHECK_INTERVAL_MS`(60,000~86,400,000): 주기를 줄이고 첫 확인도 한 주기
  뒤로 민다.
- 새 버전 대화상자는 `cancelId: 1` — 빼면 Escape가 "다운로드 페이지 열기"를 고를 수 있다.

## 업데이트 전 스냅샷·되돌리기 (Phase 6b-2)

- 데이터 가드(`app/data-guard.ts`의 `runDataGuard`)는 첫 기동에서 `reapBeforeStart` 뒤 명시적으로(보류 대화상자를 띄운다), "다시 시도"·상태 창 재시작에서는 postgres 어댑터의 `preLaunch` 훅(`launch()` 맨 앞)으로 돈다. 저널을 잇는 것은 첫 기동의 명시 호출(`journal: "advance"`)뿐이다 — 훅은 `journal: "refuse"`로 돌아, 저널을 만나면 아무것도 건드리지 않고 `restorePending`(`manual`)으로 거부한다. 자동 재시작은 API·worker가 떠 있는 동안에도 오므로 거기서 `data/`를 바꾸면 안 된다.
- 스냅샷은 packaged에서만, 빌드 식별자(`Resources/build-info.json` vs `data/.damwha-generation`)가 다를 때만 뜬다. 사본은 `/bin/cp -c -R`(`process/clone.ts`) — Node `fs.cp`는 macOS에서 clone하지 않는다.
- 되돌리기: 메뉴 "업데이트 전으로 되돌리기…" → 종료 흐름 `commit`이 `restore-journal.json`을 쓰고 → relaunch → 데이터 가드가 `data/` ↔ `restore-staging/<rid>`를 교체 → 보류 대화상자. 실측용 env `DAMWHA_RESTORE_PAUSE_AFTER_STEP`.
- 메뉴가 안 뜰 때의 수동 절차는 [`docs/RESTORE.md`](../docs/RESTORE.md).
- 스펙: [Phase 6b-2](../docs/superpowers/specs/2026-09-24-electron-phase-6b-restore-design.md).

## 디스크 부족 — 진입점 셋 (Phase 6a)

디스크가 부족할 때 원인·복구 안내가 화면에 뜨는 경로가 셋이다. 문구 원천은
`desktop/src/diagnostics/causes.ts`의 `diskFull` 하나뿐이고, worker·API·FE는 서로 다른
런타임(파이썬·Node·별개 워크스페이스)이라 import를 못 해 바이트 단위로 재현한다 — 그 파일의
머리 주석이 새 사본 만들기를 금한다.

| 경로 | 어디서 잡나 | 화면 |
| --- | --- | --- |
| worker 모델 다운로드(job·embed·LLM 셋 다 공통) | `models/disk.py` + `downloads.py`의 `hooked`(HF 진행 훅 설치 지점, 우회 분기 앞·캐시 우선 분기 뒤). 필요량은 그 호출이 **실제로 받을** 파일만 — 호출의 리비전에서, 캐시에 이미 있는 blob은 빼고, snapshot의 안쪽 파일은 다시 재지 않는다(최종 리뷰 I1) | job은 회의 카드, embed는 상태 창에 `DISK_FULL` 사유. LLM은 모델을 요청 스레드에서 받으므로 세 번째 줄을 거쳐 **그 job의 실패**가 된다 — 상태 창이 아니다 |
| 업로드(회의 생성·화자 등록) | `be/src/storage/disk-full.filter.ts` — ENOSPC를 507로 | `meeting`·`job` 행이 생기기 전에 507 — multer가 컨트롤러 진입 전에 쓴다 |
| LLM 서버 요청 스레드 | `llm_server.py`의 `run_guarding_disk_full` + `_start_stderr_relay`(`popen()` 직후부터 자식 stderr를 장수 스레드로 감시) | `lens_llm_timeout_seconds`(기본 300초)를 기다리지 않고 그 자리에서 `DISK_FULL`로 job 실패. 요약은 요약 카드에 사유가 뜬다. **렌즈는 사유가 안 뜬다** — API가 `extraction_status`만 주고 화면은 "할 일과 결정을 찾지 못했어요."만 그린다(최종 리뷰 M3, 알려진 한계) |

세 번째 줄은 Phase 6a 안에서 나중에 더해졌다(Ruling R16) — `mlx_lm.server`의 요청 처리 스레드
안에서 올라온 예외가 Python 기본 스레드 예외 훅에 삼켜져, 고치기 전에는 5분 뒤 거짓 사유
(`llm_request_failed`/"시간이 초과됐어요")로만 보였다.

## 구조 — `src/`는 "무슨 일을 맡는가"로 나눈다

| 경로 | 맡는 일 |
| --- | --- |
| `main.ts` | Electron 초기화와 이벤트 배선. 창·부착 상태는 `windows/main-window-controller`로, 종료 진행·되돌리기 예약 상태는 `app/quit-coordinator`로, 업데이트 플로우·스케줄러는 `update/update-wiring`으로, 메뉴 핸들러는 `windows/menu-wiring`으로, 기동 세대·감독자·재시도·정지는 `app/service-lifecycle`로, 상태 표시·api.json은 `app/status-feed`로, 모델 준비도 주기는 `app/readiness-watch`로, 상태 창 액션은 `windows/status-actions`로, 화면 주소·dev Vite는 `windows/renderer-target`으로 옮겼다(이슈 #177). 여기 남는 것은 코디네이터 조립·electron 잎·상태 없는 조회다 |
| `app/` | 앱 전체의 시작·복구·종료 흐름 — 종료·창 닫기 흐름(`quit-flow`), 종료 상태와 before-quit 본문(`quit-coordinator`), 기동·재시도·감독자·정지 상태(`service-lifecycle`), 상태 표시와 api.json 공급(`status-feed`), 모델 준비도 주기(`readiness-watch`), UI origin 이전(`ui-origin-migration`), 창 재열기(`window-flow`), 재시도 정책, 스폰 가드 |
| `windows/` | 창과 화면 — 메인 창·부착 상태(`main-window-controller`), 셸·상태 창, 화면 판정(`shell-url`·`status-view`), 메뉴와 그 배선(`menu-wiring`), 상태 창 액션(`status-actions`), 화면 주소와 dev Vite 재기동(`renderer-target`), 권한·출처 경계, 렌더러 왕복(`recording-bridge`) |
| `services/` | 서비스별 정책과 감독 — `supervisor`, api·worker·embed 스펙, `postgres/`(레이아웃·핸들·페어링·마이그레이션) |
| `process/` | 서비스들이 함께 쓰는 실행·조회 도구 — 핸들 타입, 출력 싱크, python 런처(`python-launcher`: packaged는 번들 python, dev는 `uv run`), 번들 경로 판정(`runtime-paths`), 고아 회수(`orphans`), 도구 러너, 프로세스 트리·포트·실행 파일 탐색, 준비 프로브 |
| `config/` | `config.json` 읽기·재로딩, DB URL 마스킹, 저장소 루트 판정 |
| `diagnostics/` | 로그 회전, stderr 요약, 원인 목록(`causes`), main 오류 기록(`main-errors`) |
| `dev/` | dev 전용 — Vite 자식 |

- 순수한가가 아니라 책임으로 나눈다. electron을 쓰는 `windows/shell-window.ts`와 순수 판단인 `windows/shell-url.ts`가 같은 폴더다. 테스트 가능성은 **파일** 단위 분리로 지킨다(아래 "지키는 것"의 마지막 줄).
- 한 서비스가 다른 서비스의 파일을 import하지 않는다(공통인 `types`·`failure`와 스펙을 조립하는 `specs`는 예외). 둘 이상이 쓰게 되면 `process/`로 꺼낸다 — `launchWithUv`·`makeSink`가 그렇게 worker·api에서 나왔다. `process/`는 `services/types`의 타입 말고는 서비스를 모른다.
- `tests/`는 `src/`와 같은 트리다(`tests/services/postgres/handle.test.ts` ↔ `src/services/postgres/handle.ts`). 테스트가 `__dirname`으로 `shell/`·`build/`·`../fe`를 읽으므로 옮기면 그 깊이도 고친다.

## 데이터 위치 — dev와 packaged가 **같은** 곳을 쓴다

`~/Library/Application Support/Damwha` (`main.ts`의 `app.setName("Damwha")`). 클러스터도 하나다 — dev는
`desktop/build/postgres`, packaged는 `Resources/postgres`의 바이너리로 같은 PGDATA를 연다.

| 경로 | 무엇 |
| --- | --- |
| `data/postgres/` | 내장 클러스터 (PGDATA) |
| `data/storage/` | 그 클러스터와 짝인 파일 저장소. `.damwha-cluster` 마커가 짝을 증명한다 — 지우거나 옮기면 앱이 기동을 거부한다 |
| `data/.damwha-generation` | 이 `data/`를 마지막으로 연 packaged 빌드 식별자(Phase 6b-2). 되돌리기가 `data/`와 함께 되감는다 |
| `run/` | 소켓 디렉터리(0700). TCP는 열지 않는다 |
| `backups/` | 데이터가 있는 DB에 마이그레이션을 적용하기 전의 `pg_dump -Fc`, 최근 5개 |
| `snapshots/` | 판올림 스냅샷(Phase 6b-2), 최근 2개 |
| `detection-state.json` | 회의 감지 켜짐 여부와 알약 자리(`{"enabled":bool,"pill":{x,y}|null}`) |
| `restore-journal.json` | 되돌리기 진행 상태(Phase 6b-2) |
| `restore-staging/` | 되돌리기 교체용 임시 사본(Phase 6b-2) |
| `data.replaced-*` | 되돌리기가 옮겨 둔 그때의 `data/`(Phase 6b-2) — **앱은 지우지 않는다** |
| `logs/` | `supervisor.log`·`api.log`·`worker.log`·`embed.log`·`postgres.log`(초기 stderr), `postgres/`(서버 로그). 10 MB×3세대 — 기동 때와 실행 중 모두 돌린다(자식 로그는 `makeSink`가 동기 쓰기로, `supervisor.log`는 줄마다). 메뉴 서비스 › 로그 폴더 열기로 Finder에서 연다(이슈 107) |
| `storage/` | Phase 1·2가 Docker DB와 쓴 파일. 앱은 읽지도 쓰지도 않는다 (Phase 5가 데이터 이전을 범위에서 뺐다 — 옮기는 주체가 없다) |
| `config.json` | 사람이 고치는 설정. 앱은 다시 쓰지 않는다(`REPO_ROOT` 저장 제외). 손으로 고친 뒤 JSON이 유효한지 확인한다 |

파괴적인 실험(DB 삭제·`PG_VERSION` 변경 등)은 앱을 끄고 `ditto data data.<이름>-backup`으로 통째로 복사한 뒤에만 한다 —
dev와 packaged가 같은 클러스터라 버려도 되는 "dev 클러스터"가 따로 없다.

## 중단된 작업의 회수 — 층이 넷

앱은 job을 직접 처리하지 않지만 **중단을 넷으로 나눠 거둔다** (Phase 5 스펙 §4·§8). 대상도 주체도
달라서 하나가 다른 하나를 대신하지 않는다.

| 층 | 언제 | 무엇을 | 어디 |
| --- | --- | --- | --- |
| 기동 회수 | API 기동 1회 (`onApplicationBootstrap`) | **앞 실행**이 남긴 `running` job — `locked_by`가 `desktop-`으로 시작하고 이번 실행 신분이 아닌 행 | `be/src/jobs/reaper.service.ts` → `JobsRepository.reclaimOrphaned` |
| 시간 기반 reaper | 5분 크론 | `locked_at`이 30분(`REAPER_STALE_MINUTES`)보다 오래된 `running` job — **이번 실행 중에** 죽은 것 | 같은 `ReaperService`, 그리고 worker의 같은 CTE |
| `--once` 스캔 | worker를 다시 띄우기 **직전** (크래시 재시작·사람이 누른 재시작 둘 다) | **프로세스** — 이번 실행 run-id를 단 `--once` 자식 | `services/supervisor.ts`의 `reapOwnOnceBefore` → `process/orphans.ts`의 `reapOwnOnceChildren` |
| 자기 고아 회수 | worker supervisor가 **자기 자식이 하나도 없는 순간** — 기동 직후·자식을 거둔 직후·DB 재접속 직후 | 자기 `WORKER_ID`로 잠긴 `running` job, **시간 조건 없이** | `be/worker/damwha_worker/__main__.py`의 `_reap_own_orphans` → `db/queue.py`의 `reap_own_orphans`

- **신분은 `RUN_WORKER_ID`(`desktop-<uuid>`)이고 앱 실행마다 새로 발급된다.** `withAppOwned`가 모든
  자식 env에 `WORKER_ID`로 얹는다. 터미널 `pnpm worker`(`worker-1`)와 웹 배포판은 접두사에 걸리지
  않아 **앱이 그 job을 건드리지 않는다** — Phase 2의 "외부 서비스와 앱 소유를 구분한다"와 같은 결이다.
- 회수는 **중단을 센다** — `job.interruptions`를 +1 하고 그것으로 상한을 판정한다(마이그레이션 `026`,
  Phase 6b-3 스펙 §4.2). `attempts`는 읽지도 바꾸지도 않는다. 세 갈래: 중단 예산이 남은 비-live는
  `queued`로, 다 쓴(`interruptions + 1 >= max_interruptions`, 기본 3) 비-live는 `failed`(`app_restarted`)로 —
  딸린 `meeting`·요약·렌즈 run·화자까지 함께 닫되 **회의는 그 job이 아직 `current_job_id`일 때만** —
  `live_session`은 언제나 `failed`로. 앱을 세 번 강제 종료하면 그 job은 실패한다. 그것이 정직하다
  (그 job이 앱을 죽이고 있을 수 있다). 라이브의 봉인·마무리는 회수가 아니라 API의
  `LiveOrphanService`가 한다 — 회수는 그 경로를 30분 기다리지 않고 여는 것뿐이다.
- **회수도 스캔도 기동·재시작을 막지 않는다.** 회수 SQL은 `FOR UPDATE SKIP LOCKED`라 남이 쥔 행을
  기다리지 않고(기동 훅은 HTTP 리슨 **전에** 대기한다 — 잠금 대기는 예외가 아니라 try/catch가
  못 잡는다), 실패하면 로그만 남긴다. `--once` 스캔 실패도 재시작을 계속한다.
- 기동 시 **프로세스** 고아 정리(`app/reap-on-start.ts` → `reapOrphans`)는 이 셋과 다른 일이다 —
  그쪽은 앞 실행 run-id의 프로세스, 기동 회수는 DB 행이다. `--once` 스캔이 보는 것은 **이번 실행**
  run-id라 기동 정리가 보지 않는 사각이다.
- **네 번째 층이 왜 있나 (P5-C8, 2026-09-20 실측).** postgres가 죽으면 그 job을 쥔 `--once` 자식도
  연결이 끊겨 죽는데, supervisor 부모는 재연결에 성공해 살아남는다. 그러면 앞의 셋이 모두 비켜 간다 —
  기동 회수는 **앞 실행**의 행만 보고, `--once` 스캔은 supervisor가 재시작해야 도는데 재시작이 없었다.
  남는 것이 30분 reaper뿐이라 그 행은 `running`인 채 얼어 있었고(실측 4분 30초) 화면은 "회의를
  처리하고 있어요 · 35%"라는 거짓을 계속 말했다. 자기 고아 회수가 그 자리를 메운다. 성립 근거는
  **부모가 자식을 한 번에 하나만 띄우고 `_wait_child`로 거둔다**는 것 — 그래서 저 세 순간에는 자기
  신분으로 잠긴 행이 전부 고아다. 시간 조건이 없어도 남의 행을 건드리지 않는다.
- 자기 고아 회수도 같은 규칙이다(`reap_stale`과 SQL 한 벌을 공유한다) — `interruptions` +1, 상한이면
  `failed`. `attempts`는 claim의 +1로만 오르고 회수는 `interruptions`만 올린다.

`WORKER_ID`와 `ps`에 보이는 `--run-id`는 **같은 실행 안에서도 값이 다르다** — 전자는 `config.ts`의
`RUN_WORKER_ID`로 `job.locked_by`에 들어가고, 후자는 supervisor의 실행 id다. 둘 다 `desktop-` 접두사를
쓰므로 정합성 질의에 넣을 값은 `worker.log`의 `supervisor <id> ready (db connected)` 줄에서 읽는다.

## 재시도 — 0 · 30초 · 90초 · 210초 · 450초

백오프 공식·두 한도(재시도 5, 중단 3)·회수 규칙의 원본은 [`be/CLAUDE.md`](../be/CLAUDE.md)의 "Failure classification and retry timing"과 "Job queue"다 — 여기에 공식을 다시 적지 않는다. 앱 쪽에서 알아 둘 것: **4회차가 3.5분에 닿으므로 3분짜리 끊김(모델 다운로드 등)을 사람 개입 없이 같은 job이 넘긴다.**

- 앱이 보기에 그 구간은 `queued`다. 화면은 "재시도 대기 · N/M회차 · 약 M분 뒤"와 마지막 오류 코드로
  말한다 — 그 문구가 없으면 정상 백오프와 worker 미기동·DB 장애가 한 얼굴이 된다.
- 마이그레이션 `025` **전에 만들어진 job은 그대로 `max_attempts=3`**이다. 새 기본값은 그 뒤에
  enqueue된 job에만 붙는다.
- `live_session`은 `maxAttempts: 1`을 명시해 이 기본값을 타지 않는다. 라이브 오류는 전부 PERMANENT다.
- **강제 종료는 재시도 예산을 먹지 않는다** (Phase 6b-3) — 회수는 `interruptions`만 올린다. 30분 reaper가 보는 것은 "30분간 heartbeat 성공 없음"이다 — 긴 job은 heartbeat가 살아 있는 한 회수되지 않는다.
- 화면의 재시도 문구는 stage보다 앞선다 — `requeue`가 stage를 지우지 않아서다. `· 중단 N회`는
  중단이 있을 때만. "마지막 오류"는 `requeue`가 쓰는 `job.error`다(6b-3 전에는 비어 있었다).
- `026` 전에 만들어진 job은 `interruptions=0`이다 — 그 전에 크래시로 먹은 시도는 예산 소비로 남는다.

## 디버깅

- 내장 DB 접속: 상태 창(메뉴 → 서비스 → 서비스 상태)의 데이터베이스 줄에 명령이 있다 — `"<번들>/bin/psql" -h "<userData>/run" -U damwha damwha`.
- 앱 자체의 오류도 `supervisor.log`에 남는다(이슈 107): main의 처리 안 된 예외(`uncaughtExceptionMonitor` — Electron의 오류 대화상자는 그대로)·거부, GPU·유틸리티 자식의 `child-process-gone`(정상 종료 제외), 담화 창의 `did-fail-load`(ERR_ABORTED·하위 프레임 제외, URL은 쿼리 없이)·`unresponsive`/`responsive`. 렌더러가 죽은 창은 감지·새 버전 알림이 "붙지 않음"으로 보고, 진행 중이던 감지 호출은 그 순간 거부된다(`windows/renderer-call.ts`).
- 거부·실패 사유: 기동(`launch`) 실패는 `supervisor.log`에 `기동 실패 — …`로 남는다. 준비 판정(판정표 2) 거부는 화면에만 뜨고 로그에는 상태 줄만 남는다. 마이그레이션 러너의 출력 전체는 `supervisor.log`에 있다.
- Docker 개발 DB에 붙여 재현: `config.json`에 `"DEBUG_EXTERNAL_DATABASE_URL": "postgres://postgres:postgres@localhost:5432/damwha"`. 내장 PG를 띄우지 않고, 마이그레이션은 **감지만** 하며, 상태 창에 `외부 DB(디버깅)`이 상시 뜬다. 모드 변경은 앱을 다시 켜야 반영된다. 이 모드에서도 worker는 기동하며 `app_setting.worker_capabilities`를 그 DB에 쓴다.

## 창 배경과 셸 페이지 — 다크 모드

**창 배경과 셸 페이지는 앱 안 테마가 아니라 macOS 다크를 따른다.** `src/windows/window-background.ts`가 `nativeTheme.shouldUseDarkColors`로 `backgroundColor`를 고르고, 두 값은 fe의 라이트·다크 `--gray-2`와 같아야 한다(`tests/windows/window-background.test.ts`). `shell/*.html`의 `@media (prefers-color-scheme: dark)` 블록은 `tests/windows/shell-html.test.ts`가 fe `.dark` 값과 맞대어 보고, 셸 `<style>`을 고치면 CSP `style-src` 해시도 바뀐다. 제목 표시줄을 앱 안 선택에 맞추려면 렌더러 → main 경로가 필요한데, 단방향 desktop-bridge 계약이 그것을 막는다.

## 지키는 것

- postmaster에는 SIGINT(fast)·SIGQUIT(immediate)만. `services/postgres/handle.ts`의 신호 타입이 SIGKILL을 막는다.
- 앱이 지우는 것은 데이터 영역(`data/`·`snapshots/`·`backups/`·`restore-staging/`)에서 여덟 가지뿐 — `data/postgres.initdb-*`, 증명한 낡은 락, 5개 초과 백업(단 세대별 첫 덤프는 고정), `*.dump.partial`, 보존 상한(2)을 넘은 완료 스냅샷, 미완료 스냅샷, `restore-staging/<rid>`, 그 백업의 sidecar(덤프와 함께). `data.replaced-*`는 지우지 않는다. 거부 경로는 아무것도 만들거나 지우지 않는다.
  데이터 영역 밖에서는 하나 — 0.4.x까지 쓰던 암호화 토큰 파일 `<userData>/hf-token.bin`을 기동 때 지운다(`app/legacy-token-cleanup.ts`, 스펙 2026-09-30 §5.1).
- 마이그레이션 실패·페어링 거부 같은 `manual` 실패는 자동 재시도하지 않는다(`app/retry-policy.ts`, 창 재열기도 재시도하지 않는다 — `app/window-flow.ts`). `writersAlive`·`snapshotFailed`·`restoreIncomplete`·`restoreJournalUnreadable`·`restorePending`(Phase 6b-2, 데이터 가드)도 같은 `manual`이다. 감독자를 세우기 전에 던진 실패는 `app/service-lifecycle`이 `lastStartFailure`로 보존해, 감독자 없이 창을 다시 열어도 자동 재시도하지 않는다. 메뉴의 "다시 시도"만 다시 돈다.
- `desktop/package.json`의 `dependencies`는 비어 있다(번들 위생). DB에는 번들 `psql`·`pg_controldata`와 `migrate.js`로만 묻는다.
- 셸 페이지(`shell/*.html`)는 fe 토큰을 **같은 이름으로** 옮겨 적고, macOS 다크를 `@media (prefers-color-scheme: dark)` 블록으로 따른다(fe의 `.dark` 값 사용) — CSP상 fe의 CSS를 못 불러오고, localStorage를 못 읽어 앱 안 테마 선택은 반영되지 않는다. 색은 `:root`와 다크 `@media` 블록의 `:root`에만 나타나고, 그 밖에는 없다. `tests/windows/shell-html.test.ts`가 값이 `fe/src/index.css`와 같은지 본다. 시작 화면은 packaged에서 서비스 줄을 숨긴다(`shellStatusFrom`의 `packaged`) — 진행 상황은 상태 창 몫이다.
- **앱은 HF 토큰을 쓰지 않는다** (스펙 2026-09-30). 화자 분리 모델은 `Resources/models/`에 실려 `DIARIZATION_MODEL_DIR`로 worker에 간다. `childEnv`·`nodeChildEnv`는 셸에서 물려받은 `HF_TOKEN`도 버린다. 번들 파일은 pickle 가능한 체크포인트라 `models-checksums.txt`가 빌드·`check-bundle` 양쪽의 기준이다.
- **API 자식의 HOST와 허용 Origin은 앱이 정한다** (spec 2026-10-08 §3.6). `services/api-process.ts`의 `apiChildEnv`가 `HOST=127.0.0.1`을 마지막에 덮고, `ALLOWED_ORIGINS`·`ALLOWED_HOSTS`는 상속 env나 `config.json`에 있어도 덮어 다시 정한다: dev는 `ALLOWED_ORIGINS=http://localhost:5173`(`src/dev/vite-origin.ts`의 `VITE_ORIGIN`), packaged는 `ALLOWED_ORIGINS=damwha://app`(위 "화면 origin")이고 `ALLOWED_HOSTS`는 둘 다 빈 값이다. 런처가 없으면 `DAMWHA_CLI_LAUNCHER`도 빈 값이다 — 키를 지우면 dev be가 dotenv로 `be/.env`의 값을 되살린다(#189-5). be는 둘 다 빈 값을 "없음"으로 읽는다. `SHARE_API_URL`도 packaged에서는 상속값을 지워 be의 기본값(`https://damwha-share.0kimjae.dev`)을 쓰고, dev는 그대로 통과한다. 헬스 프로브는 헤더를 싣지 않는다 — be가 헤더 없는 요청을 통과시키는 것이 그 계약이고, `tests/process/readiness.test.ts`가 고정한다.
- `main.ts`는 electron을 값으로 import해 vitest가 부를 수 없다. 판단은 테스트 가능한 모듈로 빼고 `main.ts`에는 배선만 남긴다.
