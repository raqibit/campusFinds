import { useCallback, useEffect, useRef, type HTMLAttributes } from "react";
import type { ApiChatRoom, ApiSession } from "@/lib/api";

// Cookie sessions deliberately have an empty token. Scope memory to the actual
// signed-in object so signing in again never restores another session's draft.
type RoomDraft = { text: string; reply?: string; requestId?: string };
const drafts = new WeakMap<ApiSession, Map<ApiChatRoom["id"], RoomDraft>>();
type Anchor = { id: string; offset: number };
const anchors = new WeakMap<ApiSession, Map<ApiChatRoom["id"], Anchor>>();

// Keep identifiers and offsets only. A removed message cannot be restored.
export function rememberRoomPosition(session: ApiSession, room: ApiChatRoom, list: HTMLElement) {
  const positions = anchors.get(session) ?? new Map<ApiChatRoom["id"], Anchor>();
  positions.delete(room.id);
  if (list.scrollHeight - list.scrollTop - list.clientHeight < 60) return;
  const top = list.getBoundingClientRect().top;
  const visible = Array.from(list.querySelectorAll<HTMLElement>("[data-message]")).find(
    (entry) => entry.getBoundingClientRect().bottom > top,
  );
  if (!visible?.dataset.message) return;
  positions.set(room.id, { id: visible.dataset.message, offset: visible.getBoundingClientRect().top - top });
  anchors.set(session, positions);
}

export function restoreRoomPosition(session: ApiSession, room: ApiChatRoom, list: HTMLElement) {
  const anchor = anchors.get(session)?.get(room.id);
  if (!anchor) return;
  const entry = list.querySelector<HTMLElement>('[data-message="' + anchor.id + '"]');
  if (entry)
    list.scrollTop += entry.getBoundingClientRect().top - list.getBoundingClientRect().top - anchor.offset;
}

export function roomDraft(session: ApiSession, room: ApiChatRoom) {
  return drafts.get(session)?.get(room.id);
}

export function retainRoomDraft(session: ApiSession, room: ApiChatRoom, draft?: RoomDraft) {
  if (!draft?.text) {
    drafts.get(session)?.delete(room.id);
    return;
  }
  const rooms = drafts.get(session) ?? new Map<ApiChatRoom["id"], RoomDraft>();
  rooms.set(room.id, draft);
  drafts.set(session, rooms);
}

function openActions(actions: HTMLDetailsElement) {
  if (!actions.isConnected) return;
  actions.open = true;
  actions.querySelector<HTMLButtonElement>("button:enabled")?.focus();
}

// Keep native summary activation and link context menus. A pan, release,
// cancellation or navigation cancels the pending long press.
export function useRoomActions(): HTMLAttributes<HTMLElement> {
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const cancel = useCallback(() => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  return {
    onPointerDown(event) {
      cancel();
      if (!event.isPrimary || event.pointerType === "mouse" || event.button !== 0) return;
      if ((event.target as Element).closest("a,button,summary")) return;
      const actions = event.currentTarget.querySelector("details");
      if (!actions) return;
      press.current = {
        x: event.clientX,
        y: event.clientY,
        timer: window.setTimeout(() => {
          cancel();
          openActions(actions);
        }, 520),
      };
    },
    onPointerMove(event) {
      const start = press.current;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) cancel();
    },
    onPointerLeave: cancel,
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu(event) {
      if ((event.target as Element).closest("a,button")) return;
      const actions = event.currentTarget.querySelector("details");
      if (!actions) return;
      event.preventDefault();
      cancel();
      openActions(actions);
    },
    onKeyDown(event) {
      const actions = event.currentTarget.querySelector("details");
      if (!actions || (event.target as Element).closest("a")) return;
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        openActions(actions);
      } else if (event.key === "Escape" && actions.open) {
        event.preventDefault();
        actions.open = false;
        actions.querySelector("summary")?.focus();
      }
    },
  };
}
