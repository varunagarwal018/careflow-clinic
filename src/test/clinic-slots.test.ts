import { describe, expect, it } from "vitest";

import {
  buildDayView,
  generateSlots,
  isSlotOpen,
  isWithinBookingWindow,
  resolveShifts,
  type DateOverride,
  type EmergencyBlock,
  type Shift,
  type SlotBooking,
  type WeeklyDay,
} from "@/lib/clinic/slots";

const morning: Shift = { label: "Morning", start: "10:00", end: "13:00", enabled: true };
const evening: Shift = { label: "Evening", start: "17:00", end: "20:00", enabled: true };
const weekly: WeeklyDay[] = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
  day_of_week: d,
  is_open: d !== 0,
  shifts: [morning, evening],
}));
const settings = { slot_duration_mins: 30, max_patients_per_slot: 3, booking_window_days: 7 };
const MONDAY = "2026-12-14";
const SUNDAY = "2026-12-13";

function view(over: {
  date?: string;
  nowTime?: string;
  overrides?: DateOverride[];
  emergencies?: EmergencyBlock[];
  bookings?: SlotBooking[];
  duration?: number;
}) {
  return buildDayView({
    date: over.date ?? MONDAY,
    today: MONDAY,
    nowTime: over.nowTime ?? "08:00",
    settings: { ...settings, slot_duration_mins: over.duration ?? 30 },
    weekly,
    overrides: over.overrides ?? [],
    emergencies: over.emergencies ?? [],
    bookings: over.bookings ?? [],
  });
}

describe("slot generation", () => {
  it("makes 30-minute slots for 10:00-13:00 and 17:00-20:00", () => {
    const slots = generateSlots([morning, evening], 30);
    expect(slots).toHaveLength(12);
    expect(slots[0]).toEqual({ start: "10:00", end: "10:30", shift: "Morning" });
    expect(slots[6]).toEqual({ start: "17:00", end: "17:30", shift: "Evening" });
  });

  it("drops a 90-minute slot that would run past the shift end", () => {
    expect(generateSlots([{ ...morning, end: "12:30" }], 90).map((s) => s.start)).toEqual(["10:00"]);
    expect(generateSlots([morning, evening], 60)).toHaveLength(6);
  });
});

describe("working hours", () => {
  it("is closed on a weekday switched off", () => {
    expect(resolveShifts(SUNDAY, weekly, []).shifts).toEqual([]);
    expect(view({ date: SUNDAY }).isOpen).toBe(false);
  });

  it("lets a single-day override close an open day", () => {
    const closed: DateOverride = { id: "1", date: MONDAY, is_closed: true, custom_shifts: null, note: "Vacation" };
    const day = view({ overrides: [closed] });
    expect(day.isOpen).toBe(false);
    expect(day.closedReason).toBe("Vacation");
  });

  it("lets a single-day override set custom hours, even on a closed weekday", () => {
    const custom: DateOverride = {
      id: "2",
      date: SUNDAY,
      is_closed: false,
      custom_shifts: [{ label: "Morning", start: "09:00", end: "10:00", enabled: true }],
      note: "",
    };
    expect(view({ date: SUNDAY, overrides: [custom] }).slots.map((s) => s.start)).toEqual(["09:00", "09:30"]);
  });
});

describe("capacity", () => {
  it("counts remaining places as max capacity minus active bookings", () => {
    const bookings: SlotBooking[] = [
      { slot_start_time: "10:00", slot_end_time: "10:30", status: "CONFIRMED" },
      { slot_start_time: "10:00", slot_end_time: "10:30", status: "CHECKED_IN" },
      { slot_start_time: "10:00", slot_end_time: "10:30", status: "CANCELLED" },
      { slot_start_time: "10:00", slot_end_time: "10:30", status: "PENDING_RESCHEDULE" },
    ];
    const slot = view({ bookings }).slots[0];
    expect(slot?.bookedCount).toBe(2);
    expect(slot?.remaining).toBe(1);
  });

  it("closes a slot once it holds the maximum number of patients", () => {
    const bookings: SlotBooking[] = Array.from({ length: 3 }, () => ({
      slot_start_time: "10:00",
      slot_end_time: "10:30",
      status: "CONFIRMED",
    }));
    const [first, second] = view({ bookings }).slots;
    expect(first && isSlotOpen(first)).toBe(false);
    expect(second && isSlotOpen(second)).toBe(true);
  });
});

describe("blocking", () => {
  it("closes slots that have already ended today", () => {
    const day = view({ nowTime: "11:10" });
    expect(day.slots.filter((s) => s.past).map((s) => s.start)).toEqual(["10:00", "10:30"]);
  });

  it("blocks only the chosen slots for a partial emergency", () => {
    const e: EmergencyBlock = { id: "e", date: MONDAY, scope: "SLOTS", blocked_slots: ["17:30"], blocked_ranges: [{ start: "17:30", end: "18:00" }], reason: "", is_active: true };
    const blocked = view({ emergencies: [e] }).slots.filter((s) => s.blocked);
    expect(blocked.map((s) => s.start)).toEqual(["17:30"]);
  });

  it("keeps a blocked period blocked after the slot length changes", () => {
    const e: EmergencyBlock = { id: "e", date: MONDAY, scope: "SLOTS", blocked_slots: ["17:30"], blocked_ranges: [{ start: "17:30", end: "18:00" }], reason: "", is_active: true };
    const blocked = view({ emergencies: [e], duration: 60 }).slots.filter((s) => s.blocked);
    expect(blocked.map((s) => s.start)).toEqual(["17:00"]);
  });

  it("blocks every slot for a full-day emergency, and none once it is lifted", () => {
    const e: EmergencyBlock = { id: "e", date: MONDAY, scope: "FULL_DAY", blocked_slots: [], blocked_ranges: [], reason: "", is_active: true };
    expect(view({ emergencies: [e] }).slots.every((s) => s.blocked)).toBe(true);
    expect(view({ emergencies: [{ ...e, is_active: false }] }).slots.some((s) => s.blocked)).toBe(false);
  });
});

describe("booking window", () => {
  it("allows only today for same-day booking", () => {
    expect(isWithinBookingWindow(MONDAY, MONDAY, 0)).toBe(true);
    expect(isWithinBookingWindow("2026-12-15", MONDAY, 0)).toBe(false);
  });

  it("allows up to N days ahead and never the past", () => {
    expect(isWithinBookingWindow("2026-12-17", MONDAY, 3)).toBe(true);
    expect(isWithinBookingWindow("2026-12-18", MONDAY, 3)).toBe(false);
    expect(isWithinBookingWindow(SUNDAY, MONDAY, 7)).toBe(false);
  });
});
