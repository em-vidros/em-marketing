"use client";

import {
  useRef,
  useMemo,
  useCallback,
  useState,
  useEffect,
} from "react";
import { createPortal } from "react-dom";
import { addDays, addWeeks, startOfDay, startOfMonth } from "date-fns";

import { useMonthEventDrag } from "@/shadcn/hooks/use-month-event-drag";
import { useVerticalScroll } from "@/shadcn/hooks/use-vertical-scroll";
import { useEventKeyboard } from "@/shadcn/hooks/use-event-keyboard";
import {
  MONTH_VIEW_ROWS,
  generateConsecutiveWeeks,
  generateWeekRow,
  isMultiDayEvent,
} from "@/shadcn/lib/event-utils";
import { MonthViewGrid } from "./month-view-grid";
import { MonthViewEventBar } from "./month-view-event-bar";
import { MonthViewEventItem } from "./month-view-event-item";
import { EventContextMenu } from "./event-context-menu";
import {
  CalendarPopoverBoundaryProvider,
  isEventInsideCalendarPopover,
} from "./calendar-popover-context";
import {
  useCalendar,
  useCalendarConfig,
  useCalendarViewSync,
} from "./calendar-provider";
import type { CalendarEvent } from "./calendar-types";
import type { MonthWeekRow } from "@/shadcn/lib/event-utils";

/** Base buffer rows on each side (extends dynamically with scroll distance) */
const BUFFER_ROWS = 2;

interface ContextMenuState {
  x: number;
  y: number;
  event: CalendarEvent;
}

/**
 * Month grid calendar. Date, events and selection come from the surrounding
 * CalendarProvider.
 */
export function MonthView() {
  const {
    currentDate,
    events,
    weekStartsOn,
    selectedEvent,
    selectEvent,
    clearSelection,
    updateEvent,
    goToDate,
    showDay,
  } = useCalendar();
  const { locale } = useCalendarConfig();
  const { reportDisplayMonth, closeEventPopover } = useCalendarViewSync();
  const boundaryRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const selectedEventId = selectedEvent?.id;

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const weekRows = useMemo(
    () =>
      generateConsecutiveWeeks(
        currentDate,
        MONTH_VIEW_ROWS,
        weekStartsOn,
        locale,
      ),
    [currentDate, weekStartsOn, locale],
  );

  // Derive the display month from the center of the visible rows.
  // This determines the header title and adjacent-month dimming.
  const displayMonth = useMemo(() => {
    const middleRow = weekRows[Math.floor(weekRows.length / 2)];
    if (!middleRow) return startOfMonth(currentDate);
    // Use the Thursday of the middle row (ISO convention for determining the week's month)
    const midDate = middleRow.days[Math.min(4, middleRow.days.length - 1)]!.date;
    return startOfMonth(midDate);
  }, [weekRows, currentDate]);

  // Report the display month to the provider (header sync)
  useEffect(() => {
    reportDisplayMonth(displayMonth);
  }, [displayMonth, reportDisplayMonth]);

  // Weekday columns in display order, starting on `weekStartsOn`, named in
  // the calendar's locale ("Sun", "Mon") like the rows' days
  const dayNames = useMemo(
    () => (weekRows[0]?.days ?? []).map((day) => day.dayName),
    [weekRows],
  );

  const gridTemplateColumns = `repeat(${dayNames.length}, minmax(0, 1fr))`;

  const handleEventClick = useCallback(
    (event: CalendarEvent) => selectEvent(event.id),
    [selectEvent],
  );

  const { dragState, handleDragPointerDown } = useMonthEventDrag({
    gridRef,
    events,
    onEventChange: updateEvent,
    onEventClick: handleEventClick,
  });

  const isDragging = dragState?.isDragging ?? false;
  const dragEventId = isDragging ? dragState?.eventId : undefined;

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const visibleRowCount = weekRows.length;

  const [rowHeight, setRowHeight] = useState(0);

  // Measure row height from container
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || visibleRowCount === 0) return;
    const observer = new ResizeObserver(() => {
      setRowHeight(el.clientHeight / visibleRowCount);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [visibleRowCount]);

  const scrollNavigatedRef = useRef(false);

  const handleScrollNavigate = useCallback(
    (rowsDelta: number) => {
      scrollNavigatedRef.current = true;
      const newDate = addWeeks(currentDate, rowsDelta);
      goToDate(newDate);
    },
    [currentDate, goToDate],
  );

  const { scrollOffset, slideOffset, isAnimating, triggerSlideAnimation } =
    useVerticalScroll({
      containerRef: scrollContainerRef,
      rowHeight,
      onNavigate: handleScrollNavigate,
      disabled: isDragging,
    });

  // Detect external currentDate changes (button/keyboard nav) and trigger slide animation
  const prevDateRef = useRef(currentDate);
  useEffect(() => {
    if (scrollNavigatedRef.current) {
      scrollNavigatedRef.current = false;
      prevDateRef.current = currentDate;
      return;
    }

    const prevDate = prevDateRef.current;
    prevDateRef.current = currentDate;

    if (prevDate.getTime() === currentDate.getTime()) return;

    // Calculate how many weeks changed
    const weeksDelta = Math.round(
      (currentDate.getTime() - prevDate.getTime()) / (7 * 24 * 60 * 60 * 1000),
    );

    if (weeksDelta !== 0) {
      triggerSlideAnimation(weeksDelta);
    }
  }, [currentDate, triggerSlideAnimation]);

  /** Whether a day is in one of the on-screen week rows */
  const isDayVisible = useCallback(
    (date: Date) => {
      const firstRow = weekRows[0];
      const lastRow = weekRows[weekRows.length - 1];
      if (!firstRow || !lastRow) return false;
      const first = startOfDay(firstRow.days[0]!.date);
      const afterLast = addDays(
        startOfDay(lastRow.days[lastRow.days.length - 1]!.date),
        1,
      );
      return date >= first && date < afterLast;
    },
    [weekRows],
  );

  /** Scrolls a row toward a day just off screen (keyboard moves go a week at most) */
  const revealDay = useCallback(
    (date: Date) => {
      const firstDay = weekRows[0]?.days[0]?.date ?? currentDate;
      goToDate(addWeeks(currentDate, date < firstDay ? -1 : 1));
    },
    [weekRows, currentDate, goToDate],
  );

  const handleEventKeyDown = useEventKeyboard({
    containerRef: boundaryRef,
    isDayVisible,
    revealDay,
  });

  // Symmetric buffer: extends in both directions (mirrors week view's dynamicBuffer)
  const extraScrollRows =
    rowHeight > 0 ? Math.ceil(Math.abs(scrollOffset) / rowHeight) : 0;
  const dynamicBuffer = BUFFER_ROWS + extraScrollRows;

  // Build buffered week rows: dynamicBuffer above + MONTH_VIEW_ROWS + dynamicBuffer below
  const bufferedWeekRows = useMemo(() => {
    if (weekRows.length === 0) return weekRows;
    const rows: MonthWeekRow[] = [];
    const firstDate = weekRows[0]!.days[0]!.date;
    for (let i = dynamicBuffer; i > 0; i--) {
      rows.push(generateWeekRow(addWeeks(firstDate, -i), weekStartsOn, locale));
    }
    rows.push(...weekRows);
    const lastDate = weekRows[weekRows.length - 1]!.days[0]!.date;
    for (let i = 1; i <= dynamicBuffer; i++) {
      rows.push(generateWeekRow(addWeeks(lastDate, i), weekStartsOn, locale));
    }
    return rows;
  }, [weekRows, dynamicBuffer, weekStartsOn, locale]);

  // Base offset hides the top buffer; scrollOffset + slideOffset shift within
  const baseTranslateY = -(dynamicBuffer * rowHeight);
  const transformY = baseTranslateY + scrollOffset + slideOffset;
  const scrollStyle: React.CSSProperties = {
    transform: `translateY(${transformY}px)`,
    transition: isAnimating ? "transform 200ms ease-out" : undefined,
  };

  const handleContextMenu = useCallback(
    (e: React.MouseEvent, event: CalendarEvent) => {
      e.preventDefault();
      setContextMenu({ x: e.clientX, y: e.clientY, event });
    },
    [],
  );

  const handleRootClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (
        isEventInsideCalendarPopover(e) ||
        target.closest("button") ||
        target.closest("[role='button']")
      ) {
        return;
      }
      clearSelection();
    },
    [clearSelection],
  );

  return (
    <CalendarPopoverBoundaryProvider
      boundaryRef={boundaryRef}
      headerRef={headerRef}
      view="month"
    >
      <div
        ref={boundaryRef}
        className="flex h-full flex-col overflow-hidden"
        onClick={handleRootClick}
        onKeyDown={handleEventKeyDown}
      >
        {/* Day-of-week header — right-aligned to match day number positions */}
        <div
          ref={headerRef}
          className="relative border-b border-border bg-background"
          style={{ display: "grid", gridTemplateColumns }}
        >
          {dayNames.map((name) => (
            <div
              key={name}
              className="py-2 text-center text-[13px] text-muted-foreground"
            >
              {name}
            </div>
          ))}
        </div>

        {/* Month grid — fills remaining space */}
        <div ref={scrollContainerRef} className="flex-1 overflow-hidden">
          <MonthViewGrid
            weekRows={bufferedWeekRows}
            events={events}
            currentMonth={displayMonth}
            onEventClick={handleEventClick}
            onContextMenu={handleContextMenu}
            onMoreClick={showDay}
            onDayNumberClick={showDay}
            onBackgroundClick={clearSelection}
            onDragPointerDown={handleDragPointerDown}
            selectedEventId={selectedEventId}
            dragEventId={dragEventId}
            dragTargetDate={isDragging ? dragState?.targetDate : undefined}
            dragEvent={isDragging ? dragState?.event : undefined}
            onEventPopoverClose={closeEventPopover}
            visibleRowCount={visibleRowCount}
            visibleRowStart={dynamicBuffer}
            scrollStyle={scrollStyle}
            gridRef={gridRef}
          />
        </div>

        {/* Context menu */}
        {contextMenu && (
          <EventContextMenu
            event={contextMenu.event}
            position={{ x: contextMenu.x, y: contextMenu.y }}
            onClose={() => setContextMenu(null)}
          />
        )}

        {/* Floating drag copy — portaled to body, follows cursor */}
        {isDragging &&
          dragState &&
          createPortal(
            <div
              aria-hidden
              className="pointer-events-none fixed z-[9999] w-48 opacity-80 shadow-lg"
              style={{
                left: dragState.clientX - 96,
                top: dragState.clientY - 10,
              }}
            >
              {dragState.event.isAllDay || isMultiDayEvent(dragState.event) ? (
                <MonthViewEventBar
                  event={dragState.event}
                  colSpan={1}
                  roundedLeft
                  roundedRight
                  isDragging
                />
              ) : (
                <MonthViewEventItem event={dragState.event} isDragging />
              )}
            </div>,
            document.body,
          )}
      </div>
    </CalendarPopoverBoundaryProvider>
  );
}
