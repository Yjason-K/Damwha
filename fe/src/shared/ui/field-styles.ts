/**
 * 입력 필드와 팝오버 표면이 함께 쓰는 클래스. 포커스는 두 방식이다 — 안에 실제 `<input>`이 있는
 * 필드는 `focus-within`, 버튼이 곧 필드인 트리거(날짜·시간·셀렉트)는 `focus-visible`.
 */
export const FOCUS_WITHIN_RING =
  "border-border hover:border-[color:var(--border-strong)] focus-within:border-[color:var(--border-focus)] focus-within:[box-shadow:0_0_0_3px_var(--accent-2)]";

export const FOCUS_VISIBLE_RING =
  "border-border hover:border-[color:var(--border-strong)] focus-visible:border-[color:var(--border-focus)] focus-visible:[box-shadow:0_0_0_3px_var(--accent-2)]";

export const POPOVER_SURFACE =
  "z-[110] rounded-md border border-border bg-popover text-popover-foreground [box-shadow:var(--shadow-md)] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2";
