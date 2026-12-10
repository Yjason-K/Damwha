# desktop main.ts 코디네이터 분리 1단계 — 창·렌더러 부착 구현 계획

**Goal:** `main.ts`의 `win`·`attachedWindow`·`updateAttached`를 `windows/main-window-controller.ts`가 소유하게 하고, 그 전이를 Vitest로 고정한다.

**Architecture:** electron을 import하지 않는 제네릭 팩토리 `createMainWindowController<W>(deps)`가 세 상태를 클로저에 숨긴다. `main.ts`는 `new BrowserWindow`·`loadURL`·`showStatus` 같은 잎을 deps와 hook으로 넘기고, 세 변수를 읽던 자리는 조회 함수로 바꾼다. 동작·로그 문구·이벤트 등록 순서는 바꾸지 않는다.

**Tech Stack:** TypeScript, Electron 44, Vitest (`pnpm desktop test`), `tsc -p tsconfig.lint.json` (`pnpm desktop lint`).

**Spec:** [`docs/superpowers/specs/2026-12-10-desktop-main-coordinators-design.md`](../specs/2026-12-10-desktop-main-coordinators-design.md) §5 공통 규칙, §7 1단계

브랜치: `refactor/issue-177-stage1-window-controller` (dev `2c630f9a`에서, 스펙 커밋 `4d311d42`). 줄 번호는 `2c630f9a`의 `desktop/src/main.ts` 기준.

## Global Constraints

- 새 모듈은 electron을 값으로도 타입으로도 import하지 않는다. 창 타입은 제네릭 `W`.
- 상태는 팩토리 클로저 안. 필드를 노출하지 않고 조회·명령만 내보낸다.
- 로그 문구·대화상자 문구·주석의 계약 문구를 바꾸지 않는다. 옮긴 주석은 함께 옮기고, `main.ts` 함수명을 가리키면 새 이름으로 고친다.
- `tests/`는 `src/`와 같은 트리: `tests/windows/main-window-controller.test.ts`.
- 커밋 메시지는 한국어.
- 다른 코디네이터 상태(`quitting`·`generation`·`updateScheduler` 등)는 이 단계에서 `main.ts`에 그대로 둔다. `activeWindow(mine)`도 `main.ts`에 남고 `mainWindow.current()`를 읽는다.

## Review Focus

1. 새 창을 연 뒤 옛 창의 `closed`가 늦게 오는 경우 — 새 창을 지우지 않아야 한다. → Task 1 `closed of an older window does not clear the newer one`.
2. `loadURL` 도중 상태 갱신이 `showShell`로 같은 창을 준비 화면으로 되돌리는 경우 — 업데이트·언어·감지 hook은 불리지 않고 `settled`(상태 창 재확인)는 불려야 한다. → Task 1 `showShell during load cancels the attach but still settles`.
3. `loadURL`이 거부되는 경우 — 거부가 그대로 전파되고 `settled`는 불리지 않으며 `attached()`는 그 창으로 남는다(현행). → Task 1 `rejected load propagates and does not settle`.
4. 렌더러가 죽은 뒤 준비 화면을 거쳐 같은 창에 다시 붙는 경우 — 두 번째 부착이 첫 번째와 똑같이 상태를 올려야 한다. → Task 1 `reattach after showShell restores the update target`.
5. 창이 파괴됐지만 `closed`가 아직 오지 않은 순간 — `current()`는 그 창을 돌려주고(현행 `win`과 같다), 파괴 판정은 부르는 쪽이 한다. → Task 1 `current returns the window until closed fires`.

---

### Task 1: `createMainWindowController` 모듈과 테스트

**Files:**
- Create: `desktop/src/windows/main-window-controller.ts`
- Test: `desktop/tests/windows/main-window-controller.test.ts`

**Interfaces:**
- Consumes: `import type { ShellStatus } from "./shell-window";` — `main.ts`가 `showStatus`와 함께 가져오는 그 타입.
- Produces:

```ts
export interface MainWindowHost<W> {
  /** 창을 만든다 (main.ts의 createWindow — new BrowserWindow와 webContents 배선). */
  create(): W;
  /** 창의 'closed'에 듣는다 (main.ts: win.on("closed", cb)). */
  onClosed(win: W, cb: () => void): void;
  /** 셸 화면을 건다 (main.ts: showStatus(target, status)). */
  showStatus(target: W, status: ShellStatus): Promise<void>;
}

export interface AttachHooks<W> {
  /** loadURL 뒤에도 여전히 붙어 있을 때만. updateTarget이 이미 target으로 선 뒤 불린다. */
  attached(target: W): void;
  /** load가 성공했으면 붙어 있든 아니든 조건 없이 (statusWindow.reconsider). 거부되면 불리지 않는다. */
  settled(): void;
}

export interface MainWindowController<W> {
  open(): W;
  current(): W | null;       // 옛 `win`
  attached(): W | null;      // 옛 `attachedWindow`
  updateTarget(): W | null;  // 옛 `updateAttached`
  showShell(target: W, status: ShellStatus): Promise<void>;
  /** true = 붙음(updateTarget이 target), false = 로드 도중 showShell이 끼어듦. load 거부는 그대로 던진다. */
  attach(target: W, load: () => Promise<void>, hooks: AttachHooks<W>): Promise<boolean>;
}

export function createMainWindowController<W>(host: MainWindowHost<W>): MainWindowController<W>;
```

전이 규칙 (`main.ts` 현행과 같다):
- `open()`: `host.create()` → `current = created` → `host.onClosed(created, () => { if (current === created) current = null; })` → `created` 반환.
- `showShell(target, status)`: `attached = null; updateTarget = null;` 그다음 `return host.showStatus(target, status)` (`main.ts:556-560`).
- `attach(target, load, hooks)`: `attached = target` → `await load()` → `attached === target`이면 `updateTarget = target; hooks.attached(target)` → `hooks.settled()` → 붙었는지 반환 (`main.ts:1279-1294`).

- [ ] **Step 1: 실패하는 테스트 작성**

가짜 창은 `{ id: string }` 객체, host는 `closed` 콜백을 창별로 보관해 테스트가 직접 쏘는 가짜. `load`는 `tick`을 기다리는 비동기 가짜(`tests/app/window-flow.test.ts`의 `tick` 패턴). 테스트:

- `open sets current and returns the created window` — `open()` 반환값이 `create()`가 만든 것이고 `current()`가 그것.
- `closed of an older window does not clear the newer one` — `a = open()`, `b = open()`, a의 closed 발사 → `current()`는 `b`. 이어서 b의 closed 발사 → `null`.
- `current returns the window until closed fires` — 파괴 표시와 무관하게 closed 전까지 `current()`가 그 창.
- `showShell clears both latches and forwards to showStatus` — attach 성공 뒤 `showShell(t, { state: "quitting" })` → `attached()`·`updateTarget()` 모두 `null`, `host.showStatus`가 `(t, { state: "quitting" })`로 한 번 불림, 반환 프라미스가 `showStatus`의 것으로 resolve.
- `attach raises attached before load and update target after` — `load` 안에서 `attached() === t`이고 `updateTarget() === null`; 끝난 뒤 `updateTarget() === t`; 반환 `true`; hook 기록 `["attached:t", "settled"]` (이 순서).
- `showShell during load cancels the attach but still settles` — `load` 안에서 `void ctrl.showShell(t, status)` → 반환 `false`, `updateTarget() === null`, `attached() === null`, hook 기록 `["settled"]`.
- `rejected load propagates and does not settle` — `load`가 `new Error("ERR_ABORTED")`로 거부 → `attach`가 같은 오류로 거부, hook 기록 `[]`, `attached() === t`, `updateTarget() === null`.
- `reattach after showShell restores the update target` — attach 성공 → `showShell` → 같은 `t`로 attach 다시 → `updateTarget() === t`, hook 기록에 `attached:t`가 두 번.

- [ ] **Step 2: 실패 확인**

Run: `pnpm --filter damwha-desktop exec vitest run tests/windows/main-window-controller.test.ts`
Expected: FAIL — `Cannot find module '../../src/windows/main-window-controller'` (또는 같은 뜻의 해석 실패).

- [ ] **Step 3: `desktop/src/windows/main-window-controller.ts` 구현**

위 Interfaces와 전이 규칙대로. 파일 머리 주석에 이 모듈이 왜 있는지(스펙 §1, `main.ts`가 vitest에 안 잡힘)와, `main.ts:190-209`의 `attachedWindow`·`updateAttached` 설명 주석을 옮겨 적는다(“loadURL 전에 서므로 그 증거가 …” 문단 포함).

- [ ] **Step 4: 통과 확인**

Run: `pnpm --filter damwha-desktop exec vitest run tests/windows/main-window-controller.test.ts`
Expected: 8 passed.

- [ ] **Step 5: 커밋**

```bash
git add desktop/src/windows/main-window-controller.ts desktop/tests/windows/main-window-controller.test.ts
git commit -m "refactor(desktop): 창·부착 상태를 소유하는 main-window-controller를 더한다 (#177)"
```

---

### Task 2: `main.ts`를 컨트롤러로 배선

**Files:**
- Modify: `desktop/src/main.ts` — 선언 `:180`, `:190-209`, `createWindow` `:417`, `openWindow` `:460-466`, `showShell` `:556-560`, `activeWindow` `:577-586`, `ask` `:672`, `statusWindow` `:832-833`, `attachedRenderer`·`detection` `:868`, `:918-924`, `renderStatus` `:1252`, `reattachWindow` `:1279-1294`, `startOnce` `:1337`, whenReady 블록 `:1829-1850`, `:1893`, `:1934`, `activate` `:1960-1962`, `before-quit` `:2032-2062`

**Interfaces:**
- Consumes: Task 1의 `createMainWindowController<BrowserWindow>`, `MainWindowController`.
- Produces: 모듈 상수 `const mainWindow: MainWindowController<BrowserWindow>` — 2~4단계가 `mainWindow.current()`·`attached()`·`updateTarget()`로 읽는다.

- [ ] **Step 1: 선언 교체**

`let win`·`let attachedWindow`·`let updateAttached`(`:180`, `:196`, `:209`)를 지우고 같은 자리에:

```ts
const mainWindow = createMainWindowController<BrowserWindow>({
  create: createWindow,
  onClosed: (w, cb) => w.on("closed", cb),
  showStatus,
});
```

`createWindow`는 함수 선언이라 호이스팅되고, 첫 `open()`은 `whenReady` 안이라 초기화 순서 문제가 없다. 세 변수에 달려 있던 설명 주석은 Task 1에서 모듈로 옮겼으므로 여기서는 지운다.

- [ ] **Step 2: 쓰기 지점 교체**

- `openWindow`(`:460-466`): `const created = createWindow(); win = created; created.on("closed", …)`를 `const created = mainWindow.open();`으로. 그 뒤 close 래치·`runCloseFlow` 배선은 그대로.
- `showShell`(`:556-560`): 본문을 `return mainWindow.showShell(target, status);`로. 함수와 머리 주석은 남긴다(호출부가 많다).
- `reattachWindow`(`:1279-1294`): `attachedWindow = target; await target.loadURL(…); if (attachedWindow === target) {…} statusWindow.reconsider();`를

```ts
await mainWindow.attach(target, () => target.loadURL(withUiLanguage(renderer.url, languageBridge.current())), {
  attached: (t) => {
    updateScheduler?.onAttached();
    languageBridge.attach(t);
    detection.reevaluate();
  },
  settled: () => statusWindow.reconsider(),
});
```

로. 그 사이의 주석 셋(붙이기 전에 올린다 / 새 버전 알림이 붙었다로 읽는 시점 / 붙인 직후 한 번 더 묻는다)은 각 hook 옆으로 옮긴다.

- [ ] **Step 3: 읽기 지점 교체**

`win` → `mainWindow.current()`, `attachedWindow` → `mainWindow.attached()`, `updateAttached` → `mainWindow.updateTarget()`. 같은 식 안에서 두 번 이상 읽는 곳(`:832-833`, `:918-924`, `:1829-1831`, `:1838`, `:1849-1850`, `:1960-1962`, `:2032`, `:2054-2062`)은 식 앞에서 `const w = mainWindow.current();`처럼 한 번 받아 쓴다 — 현행도 한 동기 구간 안에서 같은 값을 읽으므로 동작이 같다. `:2032`처럼 `await`를 사이에 둔 곳은 현행이 `await` 전 값을 쓰는지 후 값을 쓰는지 보고 그대로 맞춘다. `ask`의 기본 인자(`:672`)는 `parent: BrowserWindow | null = mainWindow.current()`.

- [ ] **Step 4: 남은 참조 확인**

Run: `/usr/bin/grep -nE '\b(win|attachedWindow|updateAttached)\b' desktop/src/main.ts | /usr/bin/grep -vE '^[0-9]+:\s*(//|\*)'` (셸의 grep은 함수로 덮여 있을 수 있어 절대 경로)
Expected: 출력 없음(주석 안의 언급만 남는다; 주석이 옛 변수명을 가리키면 새 이름으로 고친다).

- [ ] **Step 5: 타입·린트·테스트**

Run: `pnpm desktop lint && pnpm desktop test && pnpm -r run typecheck`
Expected: 셋 다 성공, 테스트 실패 0.

- [ ] **Step 6: 문자열 리터럴 보존 확인**

Run:
```bash
d=$(mktemp -d)
git show 2c630f9a:desktop/src/main.ts > "$d/old.ts"
cat desktop/src/main.ts desktop/src/windows/main-window-controller.ts > "$d/new.ts"
lits() { /usr/bin/grep -oE '"[^"]{2,}"|`[^`]{2,}`' "$1" | sort -u; }
comm -23 <(lits "$d/old.ts") <(lits "$d/new.ts")
```
Expected: 출력 없음 — 옛 `main.ts`의 모든 문자열 리터럴이 새 `main.ts` 또는 컨트롤러에 그대로 있다.

- [ ] **Step 7: 커밋**

```bash
git add desktop/src/main.ts
git commit -m "refactor(desktop): main.ts의 창·부착 상태를 main-window-controller로 옮긴다 (#177)"
```

---

### Task 3: 문서 갱신과 패키징 검증

**Files:**
- Modify: `desktop/CLAUDE.md` — "구조" 표의 `main.ts`·`windows/` 줄

**Interfaces:**
- Consumes: Task 1·2 결과.
- Produces: 없음.

- [ ] **Step 1: 구조 표 갱신**

- `main.ts` 줄: "Electron 초기화와 이벤트 배선. 앱 상태도 아직 여기 있다" → "Electron 초기화와 이벤트 배선. 창·부착 상태는 `windows/main-window-controller`로 옮겼고, 나머지 앱 상태는 아직 여기 있다(이슈 #177 — 단계별로 옮긴다)".
- `windows/` 줄 목록에 "메인 창·부착 상태(`main-window-controller`)"를 더한다.

- [ ] **Step 2: packaged 빌드와 번들 검사**

먼저 `rm -rf desktop/out` (memory: 파일만 지우면 `.DS_Store`로 ENOTEMPTY). Docker 불필요.

Run: `pnpm desktop:build`
Expected: electron-builder 성공, 마지막 `check-bundle` 전 항목 통과(exit 0).

- [ ] **Step 3: 커밋**

```bash
git add desktop/CLAUDE.md
git commit -m "docs(desktop): 구조 표에 main-window-controller를 적는다 (#177)"
```

- [ ] **Step 4: 사용자 수동 확인 요청 (dev 앱)**

`pnpm desktop:dev`로 띄워 사용자가 확인한다: 창 닫기(⌘W) 뒤 Dock으로 다시 열기 → 화면 붙음, ⌘R 새로고침 → 언어 유지, ⌘Q 취소 → 앱 유지, ⌘Q 확정 → 정상 종료. 결과를 PR 본문에 적는다.
