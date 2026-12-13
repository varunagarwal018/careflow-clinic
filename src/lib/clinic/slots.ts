// Pure slot maths shared by the server (availability, booking) and the UI (labels).
// Dates are "YYYY-MM-DD" and times "HH:MM" in the clinic's own timezone.

export type Shift = { label: string; start: string; end: string; enabled: boolean };

export type ClinicSettings = {
  name: string;
  doctor_name: string;
  slot_duration_mins: number;
  max_patients_per_slot: number;
  booking_window_days: number;
  timezone: string;
};

export type WeeklyDay = { day_of_week: number; is_open: boolean; shifts: Shift[] };

export type DateOverride = {
  id: string;
  date: string;
  is_closed: boolean;
  custom_shifts: Shift[] | null;
  note: string;
};

export type EmergencyBlock = {
  id: string;
  date: string;
  scope: "FULL_DAY" | "SLOTS";
  blocked_slots: string[];
  /** The exact time ranges blocked, so a block survives a change of slot length. */
  blocked_ranges: { start: string; end: string }[];
  reason: string;
  is_active: boolean;
};

export const BOOKING_STATUSES = [
  "CONFIRMED",
  "CHECKED_IN",
  "COMPLETED",
  "NO_SHOW",
  "CANCELLED",
  "PENDING_RESCHEDULE",
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Statuses that occupy a place in a slot. */
export const ACTIVE_STATUSES: readonly BookingStatus[] = [
  "CONFIRMED",
  "CHECKED_IN",
  "COMPLETED",
  "NO_SHOW",
];

export type SlotBooking = { slot_start_time: string; slot_end_time: string; status: string };

export type SlotView = {
  start: string;
  end: string;
  shift: string;
  capacity: number;
  bookedCount: number;
  remaining: number;
  /** Blocked by an active emergency. */
  blocked: boolean;
  /** The slot has already ended. */
  past: boolean;
};

export type DayView = {
  date: string;
  isOpen: boolean;
  closedReason: string | null;
  overrideNote: string | null;
  withinWindow: boolean;
  slots: SlotView[];
};

export const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function toMin(time: string): number {
  const [h, m] = time.split(":");
  return Number(h ?? 0) * 60 + Number(m ?? 0);
}

export function fromMin(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function isValidDate(date: string): boolean {
  if (!DATE_RE.test(date)) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

export function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function diffDays(from: string, to: string): number {
  const a = new Date(`${from}T00:00:00Z`).getTime();
  const b = new Date(`${to}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86_400_000);
}

/** Today's date and the current time in the clinic's timezone. */
export function nowInTimezone(timezone: string, now: Date = new Date()): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
  };
}

/** "10:30" -> "10:30 AM" */
export function formatTime(time: string): string {
  const mins = toMin(time);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-13" -> "Sun, 13 Dec" */
export function formatDate(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const day = DAY_NAMES[d.getUTCDay()] ?? "";
  return `${day.slice(0, 3)}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()] ?? ""}`;
}

export function isWithinBookingWindow(date: string, today: string, windowDays: number): boolean {
  const diff = diffDays(today, date);
  return diff >= 0 && diff <= windowDays;
}

function validShifts(shifts: Shift[]): Shift[] {
  return shifts
    .filter((s) => s.enabled && TIME_RE.test(s.start) && TIME_RE.test(s.end) && toMin(s.end) > toMin(s.start))
    .sort((a, b) => toMin(a.start) - toMin(b.start));
}

/** Working hours for one date: a single-day override wins over the weekly schedule. */
export function resolveShifts(
  date: string,
  weekly: WeeklyDay[],
  overrides: DateOverride[],
): { shifts: Shift[]; closedReason: string | null; overrideNote: string | null } {
  const override = overrides.find((o) => o.date === date);
  if (override) {
    const note = override.note.trim() || null;
    if (override.is_closed) {
      return { shifts: [], closedReason: note ?? "Clinic closed", overrideNote: note };
    }
    const shifts = validShifts(override.custom_shifts ?? []);
    return {
      shifts,
      closedReason: shifts.length === 0 ? (note ?? "Clinic closed") : null,
      overrideNote: note,
    };
  }
  const day = weekly.find((w) => w.day_of_week === dayOfWeek(date));
  if (!day || !day.is_open) {
    return { shifts: [], closedReason: `Closed on ${DAY_NAMES[dayOfWeek(date)] ?? "this day"}s`, overrideNote: null };
  }
  const shifts = validShifts(day.shifts);
  return {
    shifts,
    closedReason: shifts.length === 0 ? `Closed on ${DAY_NAMES[dayOfWeek(date)] ?? "this day"}s` : null,
    overrideNote: null,
  };
}

/** Cuts each shift into slots; a slot that would run past the shift end is dropped. */
export function generateSlots(shifts: Shift[], durationMins: number): { start: string; end: string; shift: string }[] {
  const slots: { start: string; end: string; shift: string }[] = [];
  let lastEnd = -1;
  for (const shift of shifts) {
    const end = toMin(shift.end);
    for (let t = Math.max(toMin(shift.start), lastEnd); t + durationMins <= end; t += durationMins) {
      slots.push({ start: fromMin(t), end: fromMin(t + durationMins), shift: shift.label });
      lastEnd = t + durationMins;
    }
  }
  return slots;
}

export function countOverlapping(bookings: SlotBooking[], start: string, end: string): number {
  return bookings.filter(
    (b) =>
      (ACTIVE_STATUSES as readonly string[]).includes(b.status) &&
      b.slot_start_time < end &&
      b.slot_end_time > start,
  ).length;
}

export function buildDayView(input: {
  date: string;
  today: string;
  nowTime: string;
  settings: Pick<ClinicSettings, "slot_duration_mins" | "max_patients_per_slot" | "booking_window_days">;
  weekly: WeeklyDay[];
  overrides: DateOverride[];
  emergencies: EmergencyBlock[];
  bookings: SlotBooking[];
}): DayView {
  const { date, today, nowTime, settings } = input;
  const { shifts, closedReason, overrideNote } = resolveShifts(date, input.weekly, input.overrides);
  const blocks = input.emergencies.filter((e) => e.is_active && e.date === date);
  const fullDayBlocked = blocks.some((e) => e.scope === "FULL_DAY");
  const blockedRanges = blocks.flatMap((e) => e.blocked_ranges);

  const slots: SlotView[] = generateSlots(shifts, settings.slot_duration_mins).map((s) => {
    const bookedCount = countOverlapping(input.bookings, s.start, s.end);
    return {
      ...s,
      capacity: settings.max_patients_per_slot,
      bookedCount,
      remaining: Math.max(0, settings.max_patients_per_slot - bookedCount),
      blocked: fullDayBlocked || blockedRanges.some((r) => r.start < s.end && r.end > s.start),
      past: date < today || (date === today && s.end <= nowTime),
    };
  });

  return {
    date,
    isOpen: slots.length > 0,
    closedReason,
    overrideNote,
    withinWindow: isWithinBookingWindow(date, today, settings.booking_window_days),
    slots,
  };
}

/** A slot someone can still be booked into. */
export function isSlotOpen(slot: SlotView): boolean {
  return !slot.past && !slot.blocked && slot.remaining > 0;
}
