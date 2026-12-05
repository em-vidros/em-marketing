"use client";

import type React from "react";
import { createPortal } from "react-dom";
import { cn } from "@/shadcn/lib/utils";
import { isSameDay } from "date-fns";
import { useCallback } from "react";
import { calculateAllDayEventRows } from "@/shadcn/lib/event-utils";
import { AllDayEventItem } from "./calendar-event-item";
import { useCalendarPopoverBoundary } from "./calendar-popover-context";
import type {
  EventItemPopoverProps,
  WeekViewAllDayRowProps,
} from "./week-view-types";
import type {
  CalendarEvent,
} from "./calendar-types";

const ALL_DAY_EVENT_HEIGHT = 24;
const ALL_DAY_ROW_GAP = 2;

/**
 * All-day row for displaying all-day events
 * Shows "All-day" label on the left with day columns
 */
export function WeekViewAllDayRow({
  days,
  allDayEvents = [],
  onEventClick,
  selectedEventId,
  scrollStyle,
  allDayDragState,
  onAllDayDragPointerDown,
  allDayScrollContentRef,
  onContextMenuOpenChange,
  onEventPopoverClose,
  visibleStartIndex,
  visibleCount,
  dayColumnWidth,
  highlightedDate,
  className,
}: WeekViewAllDayRowProps) {
  const allEventRows = calculateAllDayEventRows(allDayEvents, days);

  // Filter out events entirely within buffer columns so they don't peek
  // through due to sub-pixel rendering at the scroll boundary.
  const visibleEnd =
    visibleStartIndex != null && visibleCount != null
      ? visibleStartIndex + visibleCount - 1
      : days.length - 1;
  const eventRows =
    visibleStartIndex != null
      ? allEventRows.filter(
          ({ startColumn, endColumn }) =>
            endColumn >= visibleStartIndex && startColumn <= visibleEnd,
        )
      : allEventRows;
  const maxRow =
    eventRows.length > 0 ? Math.max(...eventRows.map((r) => r.row)) + 1 : 0;
  const contentHeight =
    maxRow > 0 ? maxRow * (ALL_DAY_EVENT_HEIGHT + ALL_DAY_ROW_GAP) + 8 : 32;

  const isMoveDrag = allDayDragState?.isDragging;

  return (
    <div
      className={cn(
        "border-border flex border-t border-b bg-background",
        className,
      )}
    >
      {/* All-day label, as wide as the time axis below it */}
      <div className="border-border text-muted-foreground flex w-16 flex-shrink-0 items-start justify-end border-r px-2 py-2 text-right text-xxs">
        Dia inteiro
      </div>

      {/* Day columns for all-day events - wrapped for scroll sync */}
      <div className="min-w-0 flex-1 overflow-clip">
        <div ref={allDayScrollContentRef} style={scrollStyle}>
          <div className="relative" style={{ minHeight: `${contentHeight}px` }}>
            {/* Background grid */}
            <div
              aria-hidden
              className="absolute inset-0 grid"
              style={{ gridTemplateColumns: `repeat(${days.length}, 1fr)` }}
            >
              {days.map((day) => {
                const isWeekend =
                  day.date.getDay() === 0 || day.date.getDay() === 6;
                return (
                  <div
                    key={day.date.toISOString()}
                    className={cn(
                      "border-border border-l first:border-l-0 h-full",
                      isWeekend && "bg-calendar-weekend",
                      highlightedDate &&
                        isSameDay(day.date, highlightedDate) &&
                        "column-highlight",
                    )}
                  />
                );
              })}
            </div>

            {/* Events */}
            <div className="relative py-1 px-0.5">
              {eventRows.map(({ event, startColumn, endColumn, row }) => {
                // The ghost stays at the original columns while the event moves
                const isBeingMoved =
                  allDayDragState?.eventId === event.id &&
                  allDayDragState.isDragging;

                return (
                  <AllDayEventRow
                    key={event.id}
                    event={event}
                    startColumn={startColumn}
                    endColumn={endColumn}
                    row={row}
                    totalColumns={days.length}
                    days={days}
                    onEventClick={onEventClick}
                    isSelected={event.id === selectedEventId}
                    onAllDayDragPointerDown={onAllDayDragPointerDown}
                    isBeingMoved={isBeingMoved}
                    onContextMenuOpenChange={onContextMenuOpenChange}
                    onEventPopoverClose={onEventPopoverClose}
                    visibleStartIndex={visibleStartIndex}
                  />
                );
              })}

              {/* Placeholder at target position during move */}
              {isMoveDrag &&
                (() => {
                  const movedRow = eventRows.find(
                    (r) => r.event.id === allDayDragState.eventId,
                  );
                  if (!movedRow) return null;
                  return (
                    <AllDayPlaceholderRow
                      event={movedRow.event}
                      startColumn={allDayDragState.currentStartColumn}
                      endColumn={allDayDragState.currentEndColumn}
                      row={movedRow.row}
                      totalColumns={days.length}
                    />
                  );
                })()}
            </div>
          </div>
        </div>
      </div>

      {/* Floating drag copy via portal */}
      {isMoveDrag &&
        allDayDragState.clientX != null &&
        allDayDragState.clientY != null &&
        (() => {
          const movedRow = eventRows.find(
            (r) => r.event.id === allDayDragState.eventId,
          );
          if (!movedRow) return null;
          const span = movedRow.endColumn - movedRow.startColumn + 1;
          const colWidthPx = dayColumnWidth ?? 100;
          const floatingWidth = span * colWidthPx;
          const offsetX = allDayDragState.cursorOffsetX ?? 0;

          return createPortal(
            <div
              aria-hidden
              className="pointer-events-none"
              style={{
                position: "fixed",
                top: 0,
                left: 0,
                width: "100vw",
                height: "100vh",
                zIndex: 9999,
              }}
            >
              <div
                style={{
                  position: "fixed",
                  left: `${allDayDragState.clientX - offsetX}px`,
                  top: `${allDayDragState.clientY}px`,
                  width: `${floatingWidth}px`,
                }}
              >
                <AllDayEventItem
                  event={movedRow.event}
                  spanStart
                  spanEnd
                  dragVariant="dragging"
                />
              </div>
            </div>,
            document.body,
          );
        })()}
    </div>
  );
}

interface AllDayEventRowProps extends EventItemPopoverProps {
  event: CalendarEvent;
  startColumn: number;
  endColumn: number;
  row: number;
  totalColumns: number;
  days: WeekViewAllDayRowProps["days"];
  onEventClick?: (event: CalendarEvent) => void;
  isSelected?: boolean;
  onAllDayDragPointerDown?: WeekViewAllDayRowProps["onAllDayDragPointerDown"];
  isBeingMoved?: boolean;
  /** Callback when context menu open state changes */
  onContextMenuOpenChange?: (open: boolean) => void;
  /** Index of the first visible column (for sticky-title offset) */
  visibleStartIndex?: number;
}

function AllDayEventRow({
  event,
  startColumn,
  endColumn,
  row,
  totalColumns,
  days,
  onEventClick,
  isSelected,
  onAllDayDragPointerDown,
  isBeingMoved,
  onContextMenuOpenChange,
  onEventPopoverClose,
  visibleStartIndex,
}: AllDayEventRowProps) {
  const { view } = useCalendarPopoverBoundary();
  const isDayView = view === "day";

  const left = (startColumn / totalColumns) * 100;
  // Day view uses a smaller right gap than week view so events nearly fill
  // the column but still show a sliver of the grid \u2014 matching Notion Calendar.
  const columnWidth = 100 / totalColumns;
  const rightGap = isDayView ? columnWidth * 0.02 : columnWidth * 0.08;
  const width = ((endColumn - startColumn + 1) / totalColumns) * 100 - rightGap;
  const top = row * (ALL_DAY_EVENT_HEIGHT + ALL_DAY_ROW_GAP);

  // While moving, both edges are always visible so force rounding on both sides
  const spanStart =
    isBeingMoved || isSameDay(event.start, days[startColumn]!.date);
  const spanEnd = isBeingMoved || isSameDay(event.end, days[endColumn]!.date);

  /**
   * In day view with buffer days (3 columns: buffer | visible | buffer),
   * the visible column is index 1. Multi-day events that start in the left
   * buffer (column 0) have their title off-screen. Calculate the percentage
   * offset needed to push the title into the visible area.
   *
   * CSS `padding-left` percentages are relative to the **containing block's
   * width** (the wrapper div), not the grid container. We must convert from
   * container-relative coordinates to wrapper-relative coordinates:
   *   offset = (visibleStart% - left%) \u00D7 (100 / width%)
   */
  const visibleColumnIndex = visibleStartIndex ?? 1;
  const visibleStartPercent = (visibleColumnIndex / totalColumns) * 100;
  const hiddenContainerPercent = isDayView
    ? Math.max(0, visibleStartPercent - left)
    : 0;
  /** Small extra nudge (in container %) so the title doesn't sit flush
   *  against the visible column edge \u2014 gives it a bit of breathing room. */
  const TITLE_NUDGE_PERCENT = 0.1;
  const titleOffsetPercent =
    hiddenContainerPercent > 0 && width > 0
      ? ((hiddenContainerPercent + TITLE_NUDGE_PERCENT) / width) * 100
      : 0;

  const handleMovePointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>, ev: CalendarEvent) => {
      onAllDayDragPointerDown?.(e, ev, startColumn, endColumn);
    },
    [onAllDayDragPointerDown, startColumn, endColumn],
  );

  return (
    <div
      className="absolute"
      style={{
        left: `${left}%`,
        width: `${width}%`,
        top: `${top}px`,
        paddingLeft: "2px",
        paddingRight: "2px",
      }}
    >
      <AllDayEventItem
        event={event}
        isSelected={isBeingMoved ? false : isSelected}
        onClick={onEventClick}
        spanStart={spanStart}
        spanEnd={spanEnd}
        onMovePointerDown={handleMovePointerDown}
        onContextMenuOpenChange={onContextMenuOpenChange}
        onEventPopoverClose={onEventPopoverClose}
        titleOffsetPercent={titleOffsetPercent}
        dragVariant={isBeingMoved ? "ghost" : undefined}
      />
    </div>
  );
}

/** Placeholder border-only outline rendered at the target position during move */
function AllDayPlaceholderRow({
  event,
  startColumn,
  endColumn,
  row,
  totalColumns,
}: {
  event: CalendarEvent;
  startColumn: number;
  endColumn: number;
  row: number;
  totalColumns: number;
}) {
  const columnWidth = 100 / totalColumns;
  const left = (startColumn / totalColumns) * 100;
  const rightGap = columnWidth * 0.08;
  const width = ((endColumn - startColumn + 1) / totalColumns) * 100 - rightGap;
  const top = row * (ALL_DAY_EVENT_HEIGHT + ALL_DAY_ROW_GAP);

  return (
    <div
      aria-hidden
      className="absolute pointer-events-none"
      style={{
        left: `${left}%`,
        width: `${width}%`,
        top: `${top}px`,
        paddingLeft: "2px",
        paddingRight: "2px",
        zIndex: 25,
      }}
    >
      <AllDayEventItem
        event={event}
        spanStart
        spanEnd
        dragVariant="placeholder"
      />
    </div>
  );
}
