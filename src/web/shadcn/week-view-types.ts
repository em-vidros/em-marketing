import type React from "react";

import type {
  AllDayDragState,
  CalendarEvent,
  EventDragState,
  EventDragVariant,
  HourSlot,
  NewEventRange,
  PositionedEvent,
  TimeGridView,
  WeekDay,
} from "./calendar-types";

/** A rectangle in viewport pixels that a popover is placed beside */
export interface PopoverAnchorRect {
  getBoundingClientRect: () => DOMRect;
}

/**
 * Where an event's details popover is placed: beside an element (by its
 * ref), or beside a fixed rectangle in viewport pixels
 */
export type EventPopoverAnchor =
  | React.RefObject<Element | null>
  | PopoverAnchorRect;

/** ARIA of an event element that opens the event's details in a popover */
export interface EventDetailsTriggerProps {
  "aria-haspopup"?: "dialog";
  "aria-expanded"?: boolean;
  "aria-controls"?: string;
}

/**
 * Props for the TimeGrid component, the hourly grid behind the day and week
 * views. Date, events and selection come from the surrounding
 * CalendarProvider.
 */
export interface TimeGridProps {
  /** "day" shows one column, "week" seven */
  view: TimeGridView;
  /**
   * Hour the grid scrolls to when it mounts, so the first rows on screen
   * are the ones with events (e.g. `8` for 8 AM, `8.5` for 8:30). Applied
   * once. Unset starts at the top.
   */
  scrollToHour?: number;
}

/** Event popover props passed from a view down to its event items */
export interface EventItemPopoverProps {
  /**
   * Callback to close the popover of the given event. Clears the selection
   * only while that event is still the selected one.
   */
  onEventPopoverClose?: (eventId: string) => void;
}

/**
 * Props for the WeekViewDayColumns component
 */
export interface WeekViewDayColumnsProps {
  /** Array of days to display */
  days: WeekDay[];
  /** When true, renders without the grid wrapper (used in scroll container) */
  standalone?: boolean;
  /** Date to highlight with a temporary background animation */
  highlightedDate?: Date | null;
  /** Optional className */
  className?: string;
}

/**
 * Props for the WeekViewTimeAxis component
 */
export interface WeekViewTimeAxisProps {
  /** Array of hour slots to display */
  hours: HourSlot[];
  /** Height of each hour row in pixels */
  hourHeight: number;
  /** Optional className */
  className?: string;
}

/**
 * Props for the WeekViewGrid component
 */
export interface WeekViewGridProps extends EventItemPopoverProps {
  /** Array of days for columns */
  days: WeekDay[];
  /** Array of hour slots for rows */
  hours: HourSlot[];
  /** Height of each hour row in pixels */
  hourHeight: number;
  /** Events to display on the grid */
  events?: CalendarEvent[];
  /** Optional click handler for events */
  onEventClick?: (event: CalendarEvent) => void;
  /** ID of the currently selected event */
  selectedEventId?: string;
  /** Callback when an empty slot is clicked while no event is selected */
  onEventCreate?: (range: NewEventRange) => void;
  /** Current drag state if an event is being dragged */
  dragState?: EventDragState;
  /** Pointerdown handler to initiate event drag */
  onEventDragPointerDown?: (
    e: React.PointerEvent<HTMLElement>,
    event: CalendarEvent,
  ) => void;
  /** Callback when context menu open state changes */
  onContextMenuOpenChange?: (open: boolean) => void;
  /** Date to highlight with a temporary background animation (for "+N more" navigation) */
  highlightedDate?: Date | null;
  /**
   * Index in `days` of the first on-screen column. Columns outside the
   * on-screen range are scroll buffer: inert and hidden from assistive tech.
   */
  visibleStartIndex?: number;
  /** Number of on-screen columns (defaults to all of `days`) */
  visibleCount?: number;
  /** Optional className */
  className?: string;
}

/**
 * Props for the WeekViewTimeIndicator component
 */
export interface WeekViewTimeIndicatorProps {
  /** Array of days in the current week view */
  days: WeekDay[];
  /** Height of each hour row in pixels */
  hourHeight: number;
  /** Buffered days array for scroll-synchronized line rendering */
  scrollDays?: WeekDay[];
  /** Scroll transform style to apply to the lines */
  scrollStyle?: React.CSSProperties;
  /** Whether to render behind selected events */
  behindSelection?: boolean;
  /** Optional className */
  className?: string;
}

/**
 * Props for the WeekViewAllDayRow component
 */
export interface WeekViewAllDayRowProps extends EventItemPopoverProps {
  /** Array of days to display */
  days: WeekDay[];
  /** All-day events to display */
  allDayEvents?: CalendarEvent[];
  /** Optional click handler for events */
  onEventClick?: (event: CalendarEvent) => void;
  /** ID of the currently selected event */
  selectedEventId?: string;
  /** Optional scroll transform style for horizontal scroll sync */
  scrollStyle?: React.CSSProperties;
  /** Current all-day drag state */
  allDayDragState?: AllDayDragState;
  /** Pointerdown handler to initiate an all-day event drag */
  onAllDayDragPointerDown?: (
    e: React.PointerEvent<HTMLElement>,
    event: CalendarEvent,
    startColumn: number,
    endColumn: number,
  ) => void;
  /** Callback when context menu open state changes */
  onContextMenuOpenChange?: (open: boolean) => void;
  /** Ref to attach to the scroll content div for column measurements */
  allDayScrollContentRef?: React.RefObject<HTMLDivElement | null>;
  /** Index of the first visible column (used to skip buffer-only events in day view) */
  visibleStartIndex?: number;
  /** Number of visible columns (defaults to days.length when omitted) */
  visibleCount?: number;
  /** Width of a single day column in pixels (for floating drag copy sizing) */
  dayColumnWidth?: number;
  /** Date to highlight with a temporary background animation */
  highlightedDate?: Date | null;
  /** Optional className */
  className?: string;
}

/**
 * Props for the CalendarEventItem component
 */
export interface CalendarEventItemProps extends EventItemPopoverProps {
  /** The positioned event to render */
  positionedEvent: PositionedEvent;
  /** Height of each hour in pixels */
  hourHeight: number;
  /**
   * Overrides whether the event renders as past. Defaults to comparing
   * `event.end` with the shared clock (`useIsPast`), which is `false` during
   * server rendering and hydration.
   */
  isPast?: boolean;
  /** Whether the event is currently selected */
  isSelected?: boolean;
  /** Optional click handler */
  onClick?: (event: CalendarEvent) => void;
  /** Drag variant for visual state during drag */
  dragVariant?: EventDragVariant;
  /** Override start time (for dragging/placeholder positioning) */
  overrideStart?: Date;
  /** Override end time (for dragging/placeholder positioning) */
  overrideEnd?: Date;
  /** Pointerdown handler to initiate drag */
  onDragPointerDown?: (
    e: React.PointerEvent<HTMLElement>,
    event: CalendarEvent,
  ) => void;
  /** Raw cursor Y position for smooth dragging copy */
  cursorY?: number;
  /** Raw cursor X position for smooth dragging copy */
  cursorX?: number;
  /** Fixed width in px (for free-floating dragging copy) */
  fixedWidth?: number;
  /** Fixed height in px (for free-floating dragging copy) */
  fixedHeight?: number;
  /** Callback when context menu open state changes */
  onContextMenuOpenChange?: (open: boolean) => void;
  /** Optional className */
  className?: string;
}
