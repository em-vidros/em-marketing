"use client";

import * as React from "react";
import { addDays, addMonths, startOfDay } from "date-fns";

import { useToday } from "@/shadcn/hooks/use-now";
import {
  DAYS_PER_WEEK,
  describeEventChange,
  describeEventCreated,
  getCalendarHeaderInfo,
  getPeriodStart,
  getVisibleDays,
  getVisibleRange,
} from "@/shadcn/lib/event-utils";
import type {
  CalendarConfig,
  CalendarContextValue,
  CalendarEvent,
  CalendarProviderProps,
  CalendarRenderSlots,
  EventContentProps,
  ViewType,
  VisibleRange,
} from "./calendar-types";

/** How long `showDay` highlights the day it opens, in ms */
const HIGHLIGHT_DURATION_MS = 2000;

/** Minutes a drag or keyboard move snaps to */
const SNAP_MINUTES = 15;

/**
 * Setters the views use to report what they currently show. Kept out of
 * `useCalendar()` because only the views write these values.
 */
interface CalendarViewSyncValue {
  /** Day/week view: the days on screen, updated live while scrolling */
  reportVisibleDays: (days: Date[]) => void;
  /** Month view: the month on screen, updated while scrolling */
  reportDisplayMonth: (month: Date) => void;
  /**
   * Closes an event's details popover: clears the selection only while
   * that event is still selected. A press on another event selects it
   * before the popover's outside-press dismissal runs, and that new
   * selection must survive it.
   */
  closeEventPopover: (eventId: string) => void;
}

/** Props for the internal EventContentSlot */
interface EventContentSlotProps extends EventContentProps {
  /**
   * Classes for the box around the app's content: positions it above the
   * event's background layers and insets it like the default text
   */
  className: string;
}

/** A message for the live region; `id` changes so a repeated text is read again */
interface Announcement {
  id: number;
  text: string;
}

const CalendarContext = React.createContext<CalendarContextValue | null>(null);

const CalendarViewSyncContext =
  React.createContext<CalendarViewSyncValue | null>(null);

const CalendarRenderSlotsContext =
  React.createContext<CalendarRenderSlots | null>(null);

const CalendarConfigContext = React.createContext<CalendarConfig | null>(null);

/** Moves `date` by `amount` periods of the given view: days, weeks or months */
function shiftPeriod(date: Date, view: ViewType, amount: number): Date {
  if (view === "day") return addDays(date, amount);
  if (view === "month") return addMonths(date, amount);
  return addDays(date, amount * DAYS_PER_WEEK);
}

/**
 * Owns calendar state (date, selection, the days on screen) and navigation,
 * and shares them with the views through `useCalendar()`. The app owns the
 * events and the view: it passes them in and hears every change.
 *
 * The calendar starts on today's period. Week and day views name the month
 * after the LAST visible day, so a week crossing into the next month is
 * labelled with the later month; month view labels its own month.
 */
export function CalendarProvider<TEvent extends CalendarEvent = CalendarEvent>(
  props: CalendarProviderProps<TEvent>,
) {
  // `null` on the server and during hydration
  const today = useToday();
  if (!today) return null;

  // The state below works with base `CalendarEvent`s, because the context
  // holding it can't be generic. It only stores, moves and hands back the
  // app's own event objects, so every event it passes to these callbacks is
  // a `TEvent`; `useCalendar<TEvent>()` restores the type on the way out.
  const baseProps = props as unknown as CalendarProviderProps;

  return (
    <CalendarStateProvider
      {...baseProps}
      initialDate={getPeriodStart(today, props.view, props.weekStartsOn)}
    />
  );
}

function CalendarStateProvider({
  initialDate,
  events,
  view,
  onViewChange,
  weekStartsOn,
  locale,
  createEvent,
  onEventUpdate,
  onVisibleRangeChange,
  renderEventContent,
  renderEventDetails,
  renderEventContextMenu,
  children,
}: CalendarProviderProps & { initialDate: Date }) {
  const [currentDate, setCurrentDate] = React.useState(initialDate);
  const [selectedEventId, setSelectedEventId] = React.useState<string | null>(
    null,
  );
  const [highlightedDate, setHighlightedDate] = React.useState<Date | null>(
    null,
  );
  /** Month the month view shows; kept after leaving it until it reports again */
  const [displayMonth, setDisplayMonth] = React.useState<Date | null>(null);
  const [visibleDays, setVisibleDays] = React.useState<Date[]>(() =>
    view === "month" ? [] : getVisibleDays(currentDate, view),
  );
  /** Latest change, read out by the live region */
  const [announcement, setAnnouncement] = React.useState<Announcement | null>(
    null,
  );
  /** Latest events, so `updateEvent` can compare without depending on them */
  const eventsRef = React.useRef(events);
  /** Latest `onVisibleRangeChange`, so a new callback alone doesn't report */
  const onVisibleRangeChangeRef = React.useRef(onVisibleRangeChange);
  /** Start and end times last passed to `onVisibleRangeChange` */
  const reportedRangeKeyRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    eventsRef.current = events;
  }, [events]);

  React.useEffect(() => {
    onVisibleRangeChangeRef.current = onVisibleRangeChange;
  }, [onVisibleRangeChange]);

  // The highlight from `showDay` is a brief flash, not a lasting state
  React.useEffect(() => {
    if (!highlightedDate) return;
    const timer = setTimeout(
      () => setHighlightedDate(null),
      HIGHLIGHT_DURATION_MS,
    );
    return () => clearTimeout(timer);
  }, [highlightedDate]);

  // Month view shows no day range; the header syncs to `displayMonth` instead
  React.useEffect(() => {
    if (view !== "month") return;
    setVisibleDays([]);
  }, [view]);

  const selectedEvent = React.useMemo(() => {
    if (selectedEventId === null) return null;
    return events.find((event) => event.id === selectedEventId) ?? null;
  }, [events, selectedEventId]);

  const selectEvent = React.useCallback((eventId: string) => {
    setSelectedEventId(eventId);
  }, []);

  const clearSelection = React.useCallback(() => {
    setSelectedEventId(null);
  }, []);

  const announce = React.useCallback((text: string) => {
    setAnnouncement((prev) => ({ id: (prev?.id ?? 0) + 1, text }));
  }, []);

  const updateEvent = React.useCallback(
    (updatedEvent: CalendarEvent) => {
      const previous = eventsRef.current.find((e) => e.id === updatedEvent.id);
      onEventUpdate(updatedEvent);

      // Moves (drag or keyboard) are announced; edits that keep the time are not
      if (!previous) return;
      const message = describeEventChange(
        previous,
        updatedEvent,
        locale,
      );
      if (message) announce(message);
    },
    [onEventUpdate, locale, announce],
  );

  const addEventFromRange = React.useCallback(
    (range: Parameters<typeof createEvent>[0]) => {
      const newEvent = createEvent(range);
      if (!newEvent) return;
      selectEvent(newEvent.id);
      announce(describeEventCreated(newEvent, locale));
    },
    [createEvent, selectEvent, locale, announce],
  );

  const goToToday = React.useCallback(() => {
    setCurrentDate(getPeriodStart(new Date(), view, weekStartsOn));
  }, [view, weekStartsOn]);

  const goToPrev = React.useCallback(() => {
    setCurrentDate((prev) => shiftPeriod(prev, view, -1));
  }, [view]);

  const goToNext = React.useCallback(() => {
    setCurrentDate((prev) => shiftPeriod(prev, view, 1));
  }, [view]);

  const switchView = React.useCallback(
    (newView: ViewType) => {
      if (newView === view) return;
      onViewChange(newView);
      if (newView === "day") {
        setCurrentDate(startOfDay(new Date()));
        return;
      }
      setCurrentDate((prev) => getPeriodStart(prev, newView, weekStartsOn));
    },
    [view, weekStartsOn, onViewChange],
  );

  const showDay = React.useCallback(
    (date: Date) => {
      if (view !== "week") onViewChange("week");
      setCurrentDate(getPeriodStart(date, "week", weekStartsOn));
      setHighlightedDate(date);
    },
    [view, weekStartsOn, onViewChange],
  );

  const headerDate =
    view === "month"
      ? (displayMonth ?? currentDate)
      : (visibleDays[0] ?? currentDate);
  const headerRangeEnd =
    view === "month" ? undefined : visibleDays[visibleDays.length - 1];
  const { monthName, year } = getCalendarHeaderInfo(
    headerDate,
    locale,
    headerRangeEnd,
  );

  // Derived from the provider's own period, not the live `visibleDays`, so a
  // horizontal scroll moves it once it snaps instead of at every day it passes
  const range = getVisibleRange(currentDate, view, weekStartsOn);
  const rangeStartTime = range.start.getTime();
  const rangeEndTime = range.end.getTime();
  const visibleRange = React.useMemo<VisibleRange>(
    () => ({ start: new Date(rangeStartTime), end: new Date(rangeEndTime) }),
    [rangeStartTime, rangeEndTime],
  );

  // Report each new range once
  React.useEffect(() => {
    const key = `${visibleRange.start.getTime()}-${visibleRange.end.getTime()}`;
    if (reportedRangeKeyRef.current === key) return;
    reportedRangeKeyRef.current = key;
    onVisibleRangeChangeRef.current(visibleRange);
  }, [visibleRange]);

  const value = React.useMemo<CalendarContextValue>(
    () => ({
      events,
      view,
      currentDate,
      weekStartsOn,
      visibleRange,
      selectedEventId,
      selectedEvent,
      highlightedDate,
      monthName,
      year,
      goToToday,
      goToPrev,
      goToNext,
      goToDate: setCurrentDate,
      switchView,
      selectEvent,
      clearSelection,
      addEventFromRange,
      updateEvent,
      showDay,
    }),
    [
      events,
      view,
      currentDate,
      weekStartsOn,
      visibleRange,
      selectedEventId,
      selectedEvent,
      highlightedDate,
      monthName,
      year,
      goToToday,
      goToPrev,
      goToNext,
      switchView,
      selectEvent,
      clearSelection,
      addEventFromRange,
      updateEvent,
      showDay,
    ],
  );

  const closeEventPopover = React.useCallback((eventId: string) => {
    setSelectedEventId((prev) => (prev === eventId ? null : prev));
  }, []);

  const viewSync = React.useMemo<CalendarViewSyncValue>(
    () => ({
      reportVisibleDays: setVisibleDays,
      reportDisplayMonth: setDisplayMonth,
      closeEventPopover,
    }),
    [closeEventPopover],
  );

  const renderSlots = React.useMemo<CalendarRenderSlots>(
    () => ({ renderEventContent, renderEventDetails, renderEventContextMenu }),
    [renderEventContent, renderEventDetails, renderEventContextMenu],
  );

  const config = React.useMemo<CalendarConfig>(
    () => ({
      snapMinutes: SNAP_MINUTES,
      dayStartHour: 0,
      dayEndHour: 24,
      locale,
      weekStartsOn,
    }),
    [locale, weekStartsOn],
  );

  return (
    <CalendarContext.Provider value={value}>
      <CalendarViewSyncContext.Provider value={viewSync}>
        <CalendarRenderSlotsContext.Provider value={renderSlots}>
          <CalendarConfigContext.Provider value={config}>
            {children}
            {/* Announces moves and new events to screen readers */}
            <div role="status" aria-live="polite" className="sr-only">
              {announcement && (
                <span key={announcement.id}>{announcement.text}</span>
              )}
            </div>
          </CalendarConfigContext.Provider>
        </CalendarRenderSlotsContext.Provider>
      </CalendarViewSyncContext.Provider>
    </CalendarContext.Provider>
  );
}

/** Reads a provider context, throwing when used outside a CalendarProvider */
function useRequiredContext<T>(context: React.Context<T | null>, name: string) {
  const value = React.useContext(context);
  if (!value) {
    throw new Error(`${name} must be used within a CalendarProvider.`);
  }
  return value;
}

/**
 * Returns calendar state and actions from the nearest CalendarProvider.
 * Pass the event type given to the provider to get events and callbacks
 * typed with it. Throws when used outside a provider.
 */
export function useCalendar<
  TEvent extends CalendarEvent = CalendarEvent,
>(): CalendarContextValue<TEvent> {
  const context = useRequiredContext(CalendarContext, "useCalendar");
  // React context can't be generic, so the provider stores its value with
  // base `CalendarEvent` types. The events in it are the app's own objects,
  // so this restores the `TEvent` the caller gave the provider. `TEvent` is
  // both read (events) and written (updateEvent), so TypeScript sees the two
  // types as unrelated and the cast goes through `unknown`.
  return context as unknown as CalendarContextValue<TEvent>;
}

/** Returns the display and interaction settings of the nearest CalendarProvider */
export function useCalendarConfig(): CalendarConfig {
  return useRequiredContext(CalendarConfigContext, "useCalendarConfig");
}

/** Internal: the app's renderers, for the event items and popovers that draw them */
export function useCalendarRenderSlots(): CalendarRenderSlots {
  return useRequiredContext(CalendarRenderSlotsContext, "useCalendarRenderSlots");
}

/** Internal: lets the views report what they show back to the provider */
export function useCalendarViewSync(): CalendarViewSyncValue {
  return useRequiredContext(CalendarViewSyncContext, "useCalendarViewSync");
}

/**
 * Internal: draws an event item's content area with the app's
 * `renderEventContent`, inside a positioned box. As its own component,
 * hooks called by the renderer stay isolated from the event item's.
 */
export function EventContentSlot({
  className,
  ...contentProps
}: EventContentSlotProps) {
  const { renderEventContent } = useCalendarRenderSlots();
  return <div className={className}>{renderEventContent(contentProps)}</div>;
}
