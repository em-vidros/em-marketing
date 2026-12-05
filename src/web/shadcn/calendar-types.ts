import type React from "react";
import type { Locale } from "date-fns";

/**
 * Calendar view mode: "day" shows a single column, "week" shows 7 columns
 * and "month" a month grid
 */
export type ViewType = "day" | "week" | "month";

/** Views drawn by the hourly time grid: "day" (one column) and "week" (seven) */
export type TimeGridView = Extract<ViewType, "day" | "week">;

/**
 * Day a week starts on, using the date-fns convention (0 = Sunday ... 6 = Saturday)
 */
export type WeekStartsOn = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * Represents a single day in the week view
 */
export interface WeekDay {
  /** The full Date object for this day */
  date: Date;
  /** Short day name (e.g., "Sun", "Mon") */
  dayName: string;
  /** Day of month (1-31) */
  dayNumber: number;
  /** Whether this day is today */
  isToday: boolean;
}

/**
 * Represents a single hour slot in the time axis
 */
export interface HourSlot {
  /** Hour in 24-hour format (0-23) */
  hour: number;
  /** Formatted label (e.g., "12 AM", "1 PM") */
  label: string;
}

/**
 * The fields the calendar needs to place and draw an event. Extend it with
 * your own fields and pass that type to `CalendarProvider<TEvent>` and
 * `useCalendar<TEvent>()` to get it back, fully typed, in every callback.
 */
export interface CalendarEvent {
  /** Unique identifier for the event */
  id: string;
  /** Event title */
  title: string;
  /** Start date and time */
  start: Date;
  /** End date and time */
  end: Date;
  /** Whether this is an all-day event */
  isAllDay?: boolean;
  /** The event's color. Defaults to blue */
  color?: EventColor;
  /** Whether drag and Alt+Arrow can move it. Defaults to true */
  draggable?: boolean;
}

/**
 * Predefined event colors
 */
export type EventColor =
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "gray";

/**
 * Represents a positioned event for rendering in the grid
 */
export interface PositionedEvent {
  /** The original event */
  event: CalendarEvent;
  /** Top position as percentage from the day start */
  top: number;
  /** Height as percentage of the day */
  height: number;
  /** Left position as percentage (for overlap handling) */
  left: number;
  /** Width as percentage (for overlap handling) */
  width: number;
  /** Column index when events overlap */
  column: number;
  /** Total columns when events overlap */
  totalColumns: number;
  /** Segment position for multi-day timed events (controls corner rounding) */
  segmentPosition?: "start" | "middle" | "end" | "full";
}

/**
 * Drag variant for rendering events in different visual states during drag
 */
export type EventDragVariant = "default" | "ghost" | "dragging" | "placeholder";

/**
 * State of an in-progress event drag operation
 */
export interface EventDragState {
  /** ID of the event being dragged */
  eventId: string;
  /** The original event being dragged (preserved across week navigations) */
  event: CalendarEvent;
  /** Original start time before drag */
  originalStart: Date;
  /** Original end time before drag */
  originalEnd: Date;
  /** Current snapped start time during drag */
  currentStart: Date;
  /** Current snapped end time during drag */
  currentEnd: Date;
  /** Target day for the placeholder (decoupled from currentStart for cross-column drag) */
  currentDate: Date;
  /** Whether the drag threshold has been met */
  isDragging: boolean;
  /** Raw cursor Y position in px (unsnapped, for smooth dragging copy) */
  cursorY: number;
  /** Raw cursor X position in px relative to grid container */
  cursorX: number;
  /** Viewport clientX for fixed-position dragging copy */
  clientX: number;
  /** Viewport clientY for fixed-position dragging copy */
  clientY: number;
}

/**
 * State of an in-progress all-day event drag
 */
export interface AllDayDragState {
  /** ID of the event being dragged */
  eventId: string;
  /** The original event being dragged */
  event: CalendarEvent;
  /** Current start column index in the buffered days array */
  currentStartColumn: number;
  /** Current end column index in the buffered days array */
  currentEndColumn: number;
  /** Whether the drag threshold has been met */
  isDragging: boolean;
  /** Viewport-relative cursor X (for the floating copy) */
  clientX?: number;
  /** Viewport-relative cursor Y (for the floating copy) */
  clientY?: number;
  /** Offset from cursor to event left edge at pointerdown (px) */
  cursorOffsetX?: number;
}

/**
 * Where a press-to-drag gesture started: the pointerdown for mouse and pen,
 * the point where the long press completed for touch
 */
export interface PointerGestureStart {
  /** Viewport X of the pointer when the gesture started */
  clientX: number;
  /** Viewport Y of the pointer when the gesture started */
  clientY: number;
  /** Pointer that drives the gesture; events from other pointers are ignored */
  pointerId: number;
  /** "mouse", "pen" or "touch" */
  pointerType: string;
  /** Element the press began on (the pointerdown's `currentTarget`) */
  element: HTMLElement;
}

/**
 * Start and end of a new event created by clicking an empty time slot
 */
export interface NewEventRange {
  /** Start of the clicked `snapMinutes` slot */
  start: Date;
  /**
   * End time (start + NEW_EVENT_DURATION_MINUTES, kept inside the visible
   * hours and the clicked day)
   */
  end: Date;
}

/**
 * Dates a view draws, passed to `onVisibleRangeChange` and returned as
 * `visibleRange` by `useCalendar()`. Both are local midnights and `end` is
 * exclusive, so an event is in range when `event.start < end` and
 * `event.end > start`.
 */
export interface VisibleRange {
  /** Midnight that starts the first visible day */
  start: Date;
  /** Midnight after the last visible day (exclusive) */
  end: Date;
}

/** Display and interaction settings the views read from the provider */
export interface CalendarConfig {
  /** Minute step that timed-event drag and keyboard moves snap to */
  snapMinutes: number;
  /** First hour (0-23) the time grid shows */
  dayStartHour: number;
  /** Hour (1-24) the time grid ends at; the last row is `dayEndHour - 1` */
  dayEndHour: number;
  /** date-fns locale for day names, month names and dates */
  locale: Locale;
  /** Day the week starts on */
  weekStartsOn: WeekStartsOn;
}

/**
 * Where an event's content is drawn. Each placement gives it a different
 * amount of room:
 * - "time-grid": a timed block in the day/week hour grid, as tall as the event
 * - "all-day": a 24px bar in the day/week all-day row
 * - "month-item": a 20px line for a timed event in a month cell
 * - "month-bar": a 20px bar for an all-day or multi-day event in month view
 */
type EventContentPlacement =
  | "time-grid"
  | "all-day"
  | "month-item"
  | "month-bar";

/**
 * Props passed to `renderEventContent`. The calendar keeps drawing the
 * event's box (position, color, selection, drag handles); the returned
 * content fills its inside.
 */
export interface EventContentProps<
  TEvent extends CalendarEvent = CalendarEvent,
> {
  /** The event, with its in-progress start and end while dragged */
  event: TEvent;
  /** View the event is drawn in */
  view: ViewType;
  /** Where the content is drawn, which sets how much room it has */
  placement: EventContentPlacement;
  /** Whether the event is selected */
  isSelected: boolean;
  /** Whether the event has already ended */
  isPast: boolean;
  /** Whether this is the copy that follows the pointer while the event is dragged */
  isDragging: boolean;
  /**
   * Whether there is room for one line only: true for time-grid blocks
   * under 40px tall, and always true for the single-line all-day and month
   * placements
   */
  isCompact: boolean;
  /**
   * Time the event shows: the range in the time grid ("10–11"), the start
   * in month cells and for all-day events that have one ("9"). Empty where
   * no time is shown.
   */
  timeLabel: string;
}

/** Props passed to `renderEventDetails` */
interface EventDetailsRenderProps<
  TEvent extends CalendarEvent = CalendarEvent,
> {
  /** The selected event */
  event: TEvent;
  /** Closes the popover (clears the selection) */
  close: () => void;
}

/** The app's renderers for an event's inside, details popover and right-click menu */
export interface CalendarRenderSlots<
  TEvent extends CalendarEvent = CalendarEvent,
> {
  /** Renders the inside of an event in the time grid, the all-day row and month view */
  renderEventContent: (props: EventContentProps<TEvent>) => React.ReactNode;
  /** Renders the body of the event details popover */
  renderEventDetails: (
    props: EventDetailsRenderProps<TEvent>,
  ) => React.ReactNode;
  /** Renders the items of an event's right-click menu */
  renderEventContextMenu: (props: {
    event: TEvent;
    close: () => void;
  }) => React.ReactNode;
}

/**
 * Props for CalendarProvider. The app owns the events and the view: it
 * passes them in and hears every change. `TEvent` is the app's event type
 * (`CalendarEvent` plus its own fields); callbacks receive it as-is.
 */
export interface CalendarProviderProps<
  TEvent extends CalendarEvent = CalendarEvent,
> extends CalendarRenderSlots<TEvent> {
  /** The events to draw */
  events: TEvent[];
  /** Active view */
  view: ViewType;
  /** Called when a control or a day-number click switches the view */
  onViewChange: (view: ViewType) => void;
  /** Day the week starts on */
  weekStartsOn: WeekStartsOn;
  /** date-fns locale for day names, month names and dates */
  locale: Locale;
  /**
   * Builds the event for a clicked empty slot, or returns `null` to create
   * none. The new event is selected, so the app must add it to `events`.
   */
  createEvent: (range: NewEventRange) => TEvent | null;
  /** Called with the event's new start and end after a drag or keyboard move */
  onEventUpdate: (event: TEvent) => void;
  /** Called with the dates the view draws, once per new range */
  onVisibleRangeChange: (range: VisibleRange) => void;
  children?: React.ReactNode;
}

/** Calendar state and actions returned by `useCalendar<TEvent>()` */
export interface CalendarContextValue<
  TEvent extends CalendarEvent = CalendarEvent,
> {
  /** The events to draw */
  events: TEvent[];
  /** Active view */
  view: ViewType;
  /** First day of the displayed period */
  currentDate: Date;
  /** Day the week starts on */
  weekStartsOn: WeekStartsOn;
  /**
   * Dates the view draws (end exclusive): the visible days in day and week
   * view, the whole six-week grid in month view. Follows settled
   * navigation, so a horizontal scroll moves it once it snaps.
   */
  visibleRange: VisibleRange;
  /** ID of the selected event, or `null` */
  selectedEventId: string | null;
  /** The selected event, or `null` when nothing (or a missing event) is selected */
  selectedEvent: TEvent | null;
  /** Day briefly highlighted after `showDay`, or `null` */
  highlightedDate: Date | null;
  /** Month name for the header (e.g. "outubro") */
  monthName: string;
  /** Four-digit year for the header (e.g. "2026") */
  year: string;
  /** Goes to the period that contains today */
  goToToday: () => void;
  /** Goes back one period (day, week or month, by view) */
  goToPrev: () => void;
  /** Goes forward one period (day, week or month, by view) */
  goToNext: () => void;
  /** Sets the first displayed day as given (no snapping to a week start) */
  goToDate: (date: Date) => void;
  /** Switches the view, snapping the date to the new view's period */
  switchView: (view: ViewType) => void;
  /** Selects an event */
  selectEvent: (eventId: string) => void;
  /** Clears the selection (closes the event popover) */
  clearSelection: () => void;
  /** Creates an event for a clicked slot via `createEvent` and selects it */
  addEventFromRange: (range: NewEventRange) => void;
  /** Reports the event's new times through `onEventUpdate` */
  updateEvent: (event: TEvent) => void;
  /** Opens the week containing `date` and briefly highlights that day */
  showDay: (date: Date) => void;
}
