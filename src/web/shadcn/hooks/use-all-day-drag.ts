"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { addDays } from "date-fns";

import {
  isPrimaryPress,
  suppressNextClick,
  usePointerGesture,
} from "@/shadcn/hooks/use-pointer-gesture";
import type {
  AllDayDragState,
  CalendarEvent,
  PointerGestureStart,
} from "@/shadcn/calendar-types";

interface UseAllDayDragOptions {
  days: Date[];
  dayColumnWidth: number;
  allDayContainerRef: React.RefObject<HTMLDivElement | null>;
  events: CalendarEvent[];
  onEventChange?: (event: CalendarEvent) => void;
  onEventClick?: (event: CalendarEvent) => void;
}

interface UseAllDayDragReturn {
  allDayDragState: AllDayDragState | null;
  handleAllDayDragPointerDown: (
    e: React.PointerEvent<HTMLElement>,
    event: CalendarEvent,
    startColumn: number,
    endColumn: number,
  ) => void;
}

const DRAG_THRESHOLD_PX = 4;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

interface DragInfo {
  eventId: string;
  event: CalendarEvent;
  /** Pointer driving the gesture; moves from other pointers are ignored */
  pointerId: number;
  /** "mouse", "pen" or "touch" */
  pointerType: string;
  startClientX: number;
  isDragging: boolean;
  originalStartColumn: number;
  originalEndColumn: number;
  /** Column index where the gesture started (used for move delta) */
  startColumnIndex: number;
  /** Offset from cursor to event left edge when the gesture started (px) */
  cursorOffsetX: number;
  /** Latest start column, committed to the parent on pointerup */
  currentStartColumn: number;
}

/** Moves all-day bars across the day columns by whole days */
export function useAllDayDrag({
  days,
  dayColumnWidth,
  allDayContainerRef,
  events,
  onEventChange,
  onEventClick,
}: UseAllDayDragOptions): UseAllDayDragReturn {
  const [allDayDragState, setAllDayDragState] =
    useState<AllDayDragState | null>(null);
  const { startGesture } = usePointerGesture({
    containerRef: allDayContainerRef,
  });

  const dragRef = useRef<DragInfo | null>(null);
  const onEventChangeRef = useRef(onEventChange);
  const onEventClickRef = useRef(onEventClick);
  const eventsRef = useRef(events);
  const daysRef = useRef(days);
  const dayColumnWidthRef = useRef(dayColumnWidth);

  useEffect(() => {
    onEventChangeRef.current = onEventChange;
  }, [onEventChange]);
  useEffect(() => {
    onEventClickRef.current = onEventClick;
  }, [onEventClick]);
  useEffect(() => {
    eventsRef.current = events;
  }, [events]);
  useEffect(() => {
    daysRef.current = days;
  }, [days]);
  useEffect(() => {
    dayColumnWidthRef.current = dayColumnWidth;
  }, [dayColumnWidth]);

  const handlePointerMoveRef = useRef<((e: PointerEvent) => void) | null>(null);
  const handlePointerUpRef = useRef<((e: PointerEvent) => void) | null>(null);
  const handlePointerCancelRef = useRef<((e: PointerEvent) => void) | null>(
    null,
  );

  const cleanup = useCallback(() => {
    if (handlePointerMoveRef.current) {
      window.removeEventListener("pointermove", handlePointerMoveRef.current);
    }
    if (handlePointerUpRef.current) {
      window.removeEventListener("pointerup", handlePointerUpRef.current);
    }
    if (handlePointerCancelRef.current) {
      window.removeEventListener(
        "pointercancel",
        handlePointerCancelRef.current,
      );
    }
    document.body.style.removeProperty("--cursor");
  }, []);

  useEffect(() => {
    handlePointerMoveRef.current = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;

      const deltaX = Math.abs(e.clientX - drag.startClientX);
      if (!drag.isDragging && deltaX < DRAG_THRESHOLD_PX) return;

      if (!drag.isDragging) {
        drag.isDragging = true;
        document.body.style.setProperty("--cursor", "grabbing");
      }

      const container = allDayContainerRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      const currentDays = daysRef.current;
      const columnIndex = clamp(
        Math.floor((e.clientX - rect.left) / dayColumnWidthRef.current),
        0,
        currentDays.length - 1,
      );

      const span = drag.originalEndColumn - drag.originalStartColumn;
      const newStartColumn = clamp(
        drag.originalStartColumn + columnIndex - drag.startColumnIndex,
        0,
        currentDays.length - 1 - span,
      );
      drag.currentStartColumn = newStartColumn;

      setAllDayDragState({
        eventId: drag.eventId,
        event: drag.event,
        currentStartColumn: newStartColumn,
        currentEndColumn: newStartColumn + span,
        isDragging: true,
        clientX: e.clientX,
        clientY: e.clientY,
        cursorOffsetX: drag.cursorOffsetX,
      });
    };

    handlePointerUpRef.current = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;

      cleanup();
      dragRef.current = null;
      setAllDayDragState(null);

      // Touch selects on release, after the gesture, rather than on press
      if (drag.pointerType === "touch") {
        onEventClickRef.current?.(drag.event);
      }
      if (!drag.isDragging) return;
      // A move swaps the pressed bar for a ghost, so the browser's click
      // lands on the row and would clear the selection
      suppressNextClick(drag.pointerType);

      // Commit from the handler, never from inside a state updater:
      // updaters run during render, and calling the parent's setState
      // there triggers "Cannot update a component while rendering".
      const event =
        eventsRef.current.find((e) => e.id === drag.eventId) ?? drag.event;

      const daysMoved = drag.currentStartColumn - drag.originalStartColumn;
      if (daysMoved === 0) return;

      onEventChangeRef.current?.({
        ...event,
        start: addDays(event.start, daysMoved),
        end: addDays(event.end, daysMoved),
      });
    };

    // The browser took the pointer over (e.g. for a system gesture): drop
    // the gesture without committing it
    handlePointerCancelRef.current = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;

      cleanup();
      dragRef.current = null;
      setAllDayDragState(null);
    };
  }, [allDayContainerRef, cleanup]);

  const beginDrag = useCallback(
    (
      { clientX, pointerId, pointerType }: PointerGestureStart,
      event: CalendarEvent,
      startColumn: number,
      endColumn: number,
    ) => {
      // Mouse and pen select the event immediately
      if (pointerType !== "touch") onEventClickRef.current?.(event);

      // Compute the column under the cursor at the start for move delta
      const container = allDayContainerRef.current;
      let startColumnIndex = startColumn;
      let cursorOffsetX = 0;
      if (container) {
        const rect = container.getBoundingClientRect();
        const colWidth = dayColumnWidthRef.current;
        startColumnIndex = clamp(
          Math.floor((clientX - rect.left) / colWidth),
          0,
          daysRef.current.length - 1,
        );
        // Compute offset from cursor to the event element's left edge
        cursorOffsetX = clientX - (rect.left + startColumn * colWidth);
      }

      dragRef.current = {
        eventId: event.id,
        event,
        pointerId,
        pointerType,
        startClientX: clientX,
        isDragging: false,
        originalStartColumn: startColumn,
        originalEndColumn: endColumn,
        startColumnIndex,
        cursorOffsetX,
        currentStartColumn: startColumn,
      };

      setAllDayDragState({
        eventId: event.id,
        event,
        currentStartColumn: startColumn,
        currentEndColumn: endColumn,
        isDragging: false,
      });

      if (handlePointerMoveRef.current) {
        window.addEventListener("pointermove", handlePointerMoveRef.current);
      }
      if (handlePointerUpRef.current) {
        window.addEventListener("pointerup", handlePointerUpRef.current);
      }
      if (handlePointerCancelRef.current) {
        window.addEventListener(
          "pointercancel",
          handlePointerCancelRef.current,
        );
      }
    },
    [allDayContainerRef],
  );

  const handleAllDayDragPointerDown = useCallback(
    (
      e: React.PointerEvent<HTMLElement>,
      event: CalendarEvent,
      startColumn: number,
      endColumn: number,
    ) => {
      if (!isPrimaryPress(e)) return;
      e.stopPropagation();
      startGesture(e, (start) =>
        beginDrag(start, event, startColumn, endColumn),
      );
    },
    [startGesture, beginDrag],
  );

  useEffect(() => {
    return cleanup;
  }, [cleanup]);

  return { allDayDragState, handleAllDayDragPointerDown };
}
