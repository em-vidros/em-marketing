"use client";

import * as React from "react";
import { createPortal } from "react-dom";

import { useCalendarRenderSlots } from "./calendar-provider";
import type {
  CalendarEvent,
} from "./calendar-types";

interface EventContextMenuProps {
  event: CalendarEvent;
  position: { x: number; y: number };
  onClose: () => void;
}

/**
 * The app's right-click menu for an event, placed at the pointer and flipped
 * to stay inside the window. A press outside it or Escape closes it.
 */
export function EventContextMenu({
  event,
  position,
  onClose,
}: EventContextMenuProps) {
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [adjustedPos, setAdjustedPos] = React.useState(position);
  const [ready, setReady] = React.useState(false);
  const { renderEventContextMenu } = useCalendarRenderSlots();

  React.useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;

    const menuHeight = menu.offsetHeight;
    const menuWidth = menu.offsetWidth;
    let y = position.y;
    let x = position.x;

    if (position.y + menuHeight > window.innerHeight) {
      y = position.y - menuHeight;
    }
    if (position.x + menuWidth > window.innerWidth) {
      x = position.x - menuWidth;
    }

    setAdjustedPos({ x, y });
    setReady(true);
  }, [position]);

  React.useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (!menuRef.current) return;
      if (menuRef.current.contains(e.target as Node)) return;
      onClose();
    }

    function handleEscape(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      onClose();
    }

    // Use capture to close before other handlers fire
    document.addEventListener("mousedown", handleClickOutside, true);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside, true);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={menuRef}
      className="fixed z-50"
      style={{
        top: adjustedPos.y,
        left: adjustedPos.x,
        opacity: ready ? 1 : 0,
      }}
    >
      {renderEventContextMenu({ event, close: onClose })}
    </div>,
    document.body,
  );
}
