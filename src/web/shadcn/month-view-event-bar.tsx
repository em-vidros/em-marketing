"use client";

import { cn } from "@/shadcn/lib/utils";
import { useIsPast } from "@/shadcn/hooks/use-now";
import { isPrimaryPress } from "@/shadcn/hooks/use-pointer-gesture";
import { EventContentSlot, useCalendarConfig } from "./calendar-provider";
import { EVENT_FOCUS_RING_CLASS } from "./calendar-event-item";
import { getEventLabel, resolveEventColor } from "@/shadcn/lib/event-utils";
import type { CalendarEvent, EventColor } from "./calendar-types";
import type { EventDetailsTriggerProps } from "./week-view-types";

/**
 * Box for custom `renderEventContent` output: above the background layers,
 * filling the bar (side insets match the default title's)
 */
const MONTH_BAR_SLOT_CLASS =
  "relative flex h-full min-w-0 flex-1 items-center overflow-hidden";

interface MonthViewEventBarProps {
  event: CalendarEvent;
  colSpan: number;
  roundedLeft: boolean;
  roundedRight: boolean;
  isSelected?: boolean;
  isGhost?: boolean;
  /** Whether this is the copy following the pointer during a drag */
  isDragging?: boolean;
  /** ARIA for opening the event's details in a popover */
  detailsTriggerProps?: EventDetailsTriggerProps;
  onClick?: (event: CalendarEvent) => void;
  onContextMenu?: (e: React.MouseEvent, event: CalendarEvent) => void;
  onDragPointerDown?: (
    e: React.PointerEvent<HTMLElement>,
    event: CalendarEvent,
  ) => void;
}

const barColorStyles: Record<
  EventColor,
  { bg: string; bgHover: string; border: string; text: string }
> = {
  red: {
    bg: "bg-event-red-bg",
    bgHover: "hover:bg-event-red-bg/70",
    border: "bg-event-red-border",
    text: "text-event-red",
  },
  orange: {
    bg: "bg-event-orange-bg",
    bgHover: "hover:bg-event-orange-bg/70",
    border: "bg-event-orange-border",
    text: "text-event-orange",
  },
  yellow: {
    bg: "bg-event-yellow-bg",
    bgHover: "hover:bg-event-yellow-bg/70",
    border: "bg-event-yellow-border",
    text: "text-event-yellow",
  },
  green: {
    bg: "bg-event-green-bg",
    bgHover: "hover:bg-event-green-bg/70",
    border: "bg-event-green-border",
    text: "text-event-green",
  },
  blue: {
    bg: "bg-event-blue-bg",
    bgHover: "hover:bg-event-blue-bg/70",
    border: "bg-event-blue-border",
    text: "text-event-blue",
  },
  purple: {
    bg: "bg-event-purple-bg",
    bgHover: "hover:bg-event-purple-bg/70",
    border: "bg-event-purple-border",
    text: "text-event-purple",
  },
  gray: {
    bg: "bg-event-gray-bg",
    bgHover: "hover:bg-event-gray-bg/70",
    border: "bg-event-gray-border",
    text: "text-event-gray",
  },
};

export function MonthViewEventBar({
  event,
  roundedLeft,
  roundedRight,
  isSelected = false,
  isGhost,
  detailsTriggerProps,
  isDragging = false,
  onClick,
  onContextMenu,
  onDragPointerDown,
}: MonthViewEventBarProps) {
  const { locale } = useCalendarConfig();
  const styles = barColorStyles[resolveEventColor(event)];
  // `false` on the server and during hydration, so the markup matches
  const eventIsPast = useIsPast(event.end);

  function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    onClick?.(event);
  }

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    onContextMenu?.(e, event);
  }

  function handlePointerDown(e: React.PointerEvent<HTMLElement>) {
    if (!isPrimaryPress(e)) return;
    e.stopPropagation();
    if (event.draggable !== false) onDragPointerDown?.(e, event);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    onClick?.(event);
  }

  return (
    <div
      role="button"
      // Ghosts and the copy following the pointer are drag visuals, not events
      tabIndex={isGhost || isDragging ? -1 : 0}
      aria-hidden={isGhost || isDragging || undefined}
      aria-label={getEventLabel(event, locale)}
      aria-pressed={isSelected}
      {...(!isGhost && !isDragging && detailsTriggerProps)}
      data-event-id={isGhost || isDragging ? undefined : event.id}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
      onPointerDown={handlePointerDown}
      onKeyDown={handleKeyDown}
      className={cn(
        "relative h-5 flex items-center overflow-hidden",
        "cursor-default select-none",
        "focus:outline-none",
        EVENT_FOCUS_RING_CLASS,
        roundedLeft && "rounded-l-sm",
        roundedRight && "rounded-r-sm",
        isSelected && "z-20",
        eventIsPast && !isGhost && "opacity-50",
        isGhost && "opacity-30 pointer-events-none",
      )}
    >
      {/* Solid background layer to prevent transparency bleed-through */}
      <div
        className={cn(
          "absolute inset-0 bg-white dark:bg-[#191919]",
          roundedLeft && "rounded-l-sm",
          roundedRight && "rounded-r-sm",
        )}
      />

      {/* Colored background layer - uses border color when selected */}
      <div
        className={cn(
          "absolute inset-0",
          roundedLeft && "rounded-l-sm",
          roundedRight && "rounded-r-sm",
          isSelected ? styles.border : cn(styles.bg, styles.bgHover),
        )}
      />

      {/* Left border accent - only when roundedLeft and not selected */}
      {roundedLeft && !isSelected && (
        <div
          className={cn(
            "absolute left-0 top-0 bottom-0 w-[3px] dark:bg-white dark:mix-blend-overlay",
            "rounded-l-sm",
            styles.border,
          )}
        />
      )}

      {/* Event title */}
      <EventContentSlot
        event={event}
        view="month"
        placement="month-bar"
        isSelected={isSelected}
        isPast={eventIsPast}
        isDragging={isDragging}
        isCompact
        timeLabel=""
        className={cn(
          MONTH_BAR_SLOT_CLASS,
          roundedLeft ? "pl-1.5" : "pl-1",
          roundedRight ? "pr-1" : "pr-0",
        )}
      />
    </div>
  );
}
