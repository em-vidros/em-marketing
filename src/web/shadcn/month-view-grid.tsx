"use client";

import { useRef, useState, useEffect, useMemo } from "react";
import { startOfDay } from "date-fns";
import type { CalendarEvent } from "./calendar-types";
import type { MonthWeekRow } from "@/shadcn/lib/event-utils";
import { calculateMonthCellLayout, getMonthSlotCount } from "@/shadcn/lib/event-utils";
import { MonthViewDayCell } from "./month-view-day-cell";

/** Default cell height in px before ResizeObserver measures the real height */
const DEFAULT_CELL_HEIGHT = 120;

interface MonthViewGridProps {
  weekRows: MonthWeekRow[];
  events: CalendarEvent[];
  currentMonth: Date;
  onEventClick?: (event: CalendarEvent) => void;
  onContextMenu?: (e: React.MouseEvent, event: CalendarEvent) => void;
  onMoreClick?: (date: Date) => void;
  onDayNumberClick?: (date: Date) => void;
  onBackgroundClick?: () => void;
  onDragPointerDown?: (
    e: React.PointerEvent<HTMLElement>,
    event: CalendarEvent,
  ) => void;
  selectedEventId?: string;
  /** ID of the event currently being dragged (renders as ghost) */
  dragEventId?: string;
  /** Target date for drag placeholder */
  dragTargetDate?: Date;
  /** The event being dragged (for placeholder rendering) */
  dragEvent?: CalendarEvent;
  /** Closes the given event's popover (clears it only while it is still selected) */
  onEventPopoverClose?: (eventId: string) => void;
  /** Number of rows visible in the viewport (for row height calculation) */
  visibleRowCount?: number;
  /** Index in `weekRows` of the first on-screen row (the rest are scroll buffer) */
  visibleRowStart?: number;
  /** CSS style for scroll transform */
  scrollStyle?: React.CSSProperties;
  /** Forwarded ref for the grid container (used by drag hook) */
  gridRef?: React.RefObject<HTMLDivElement | null>;
}

export function MonthViewGrid({
  weekRows,
  events,
  currentMonth,
  onEventClick,
  onContextMenu,
  onMoreClick,
  onDayNumberClick,
  onBackgroundClick,
  onDragPointerDown,
  selectedEventId,
  dragEventId,
  dragTargetDate,
  dragEvent,
  onEventPopoverClose,
  visibleRowCount,
  visibleRowStart = 0,
  scrollStyle,
  gridRef,
}: MonthViewGridProps) {
  const localRef = useRef<HTMLDivElement>(null);
  const containerRef = gridRef ?? localRef;

  const [cellHeight, setCellHeight] = useState(DEFAULT_CELL_HEIGHT);
  const rowCountForHeight = visibleRowCount ?? weekRows.length;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new ResizeObserver(() => {
      if (rowCountForHeight === 0) return;
      setCellHeight(el.clientHeight / rowCountForHeight);
    });

    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [containerRef, rowCountForHeight]);

  const maxSlots = getMonthSlotCount(cellHeight);

  const cellLayouts = useMemo(
    () => calculateMonthCellLayout(weekRows, events, maxSlots),
    [weekRows, events, maxSlots],
  );

  return (
    <div
      ref={containerRef}
      // Clip, not hide: a hidden box can still be scrolled by script or the
      // browser (e.g. scrollIntoView), shifting the rows. They only move by
      // scrollStyle.
      className="relative h-full overflow-clip"
    >
      <div style={scrollStyle}>
        <div
          className="grid"
          style={{
            gridTemplateRows: `repeat(${weekRows.length}, ${cellHeight || 0}px)`,
          }}
        >
          {weekRows.map((weekRow, rowIndex) => {
            // Rows above and below the screen are scroll buffer: inert, so
            // their events can't be tabbed to or read out
            const isOnScreen =
              rowIndex >= visibleRowStart &&
              rowIndex < visibleRowStart + (visibleRowCount ?? weekRows.length);
            return (
              <div
                key={weekRow.days[0]!.date.toISOString()}
                inert={!isOnScreen}
                className="grid min-h-0"
                style={{ gridTemplateColumns: "repeat(7, minmax(0, 1fr))" }}
              >
                {weekRow.days.map((day) => {
                  const key = startOfDay(day.date).toISOString();
                  const layout = cellLayouts.get(key);

                  return (
                    <MonthViewDayCell
                      key={key}
                      date={day.date}
                      currentMonth={currentMonth}
                      barSlots={layout?.barSlots ?? []}
                      eventSlots={layout?.eventSlots ?? []}
                      totalEvents={layout?.totalEvents ?? 0}
                      onEventClick={onEventClick}
                      onContextMenu={onContextMenu}
                      onMoreClick={onMoreClick}
                      onDayNumberClick={onDayNumberClick}
                      onBackgroundClick={onBackgroundClick}
                      onDragPointerDown={onDragPointerDown}
                      selectedEventId={selectedEventId}
                      dragEventId={dragEventId}
                      dragTargetDate={dragTargetDate}
                      dragEvent={dragEvent}
                      onEventPopoverClose={onEventPopoverClose}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
