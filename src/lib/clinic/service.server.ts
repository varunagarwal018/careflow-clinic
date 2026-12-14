// Booking service layer: every read and write the chat assistant and the dashboard share.
// Capacity is enforced inside the database (clinic_book / clinic_move / clinic_set_status take a
// per-day lock), so a walk-in and an AI booking can never both take the last place.
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";

import {
  ACTIVE_STATUSES,
  DAY_NAMES,
  addDays,
  buildDayView,
  formatDate,
  formatTime,
  isSlotOpen,
  isValidDate,
  nowInTimezone,
  TIME_RE,
  toMin,
  type BookingStatus,
  type ClinicSettings,
  type DateOverride,
  type DayView,
  type EmergencyBlock,
  type Shift,
  type SlotView,
  type WeeklyDay,
} from "./slots";

export type Booking = {
  id: string;
  token_code: string;
  patient_name: string;
  patient_phone: string;
  date: string;
  slot_start_time: string;
  slot_end_time: string;
  source: "AI_WHATSAPP" | "WALK_IN";
  status: BookingStatus;
  emergency_event_id: string | null;
  emergency_response: "PENDING" | "RESCHEDULED" | "CANCELLED" | null;
  created_at: string;
};

export type ChatMessage = {
  id: string;
  patient_phone: string;
  sender: "PATIENT" | "AI" | "SYSTEM_EMERGENCY";
  text: string;
  metadata: Record<string, Json | undefined>;
  created_at: string;
};

export type SlotOption = { date: string; start_time: string; end_time: string; spots_left: number };

type ServiceError = { ok: false; error: string; message: string; overflow_slots?: SlotOption[] };
export type BookingResult = { ok: true; booking: Booking } | ServiceError;

const DEFAULT_SHIFTS: Shift[] = [
  { label: "Morning", start: "10:00", end: "13:00", enabled: true },
  { label: "Evening", start: "17:00", end: "20:00", enabled: true },
];

function fail(error: string, message: string, extra: Partial<ServiceError> = {}): ServiceError {
  return { ok: false, error, message, ...extra };
}

function dbError(context: string, error: { message: string } | null): never {
  console.error(`[clinic] ${context}:`, error?.message);
  throw new Error("The clinic database could not be reached.");
}

function parseShifts(value: Json | null | undefined): Shift[] {
  if (!Array.isArray(value)) return [];
  const shifts: Shift[] = [];
  for (const item of value) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const { label, start, end, enabled } = item;
      if (typeof start === "string" && typeof end === "string") {
        shifts.push({
          label: typeof label === "string" ? label : "Shift",
          start,
          end,
          enabled: enabled !== false,
        });
      }
    }
  }
  return shifts;
}

function parseStringArray(value: Json | null | undefined): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function asObject(value: Json | null | undefined): Record<string, Json | undefined> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

// ---------- context ----------

export type ClinicContext = {
  clinicId: string;
  slug: string;
  settings: ClinicSettings;
  weekly: WeeklyDay[];
  today: string;
  nowTime: string;
};

/** The signed-in doctor's clinic, created on first use from the names given at sign-up. */
export async function clinicForOwner(userId: string, metadata: unknown): Promise<string> {
  const meta = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>) : {};
  const text = (key: string) => (typeof meta[key] === "string" ? (meta[key] as string).slice(0, 80) : "");
  const { data, error } = await supabaseAdmin.rpc("clinic_ensure", {
    p_owner: userId,
    p_name: text("clinic_name"),
    p_doctor: text("doctor_name"),
  });
  if (error || !data) dbError("ensure clinic", error);
  return (data as unknown as { clinic_id: string }).clinic_id;
}

/** The clinic behind a public chat link, or null when the link is unknown. */
export async function clinicBySlug(slug: string): Promise<{ id: string; owner_id: string | null } | null> {
  const { data, error } = await supabaseAdmin.from("clinics").select("id, owner_id").eq("slug", slug).maybeSingle();
  if (error) dbError("find clinic", error);
  return data;
}

export async function loadContext(clinicId: string): Promise<ClinicContext> {
  const [settingsRes, weeklyRes] = await Promise.all([
    supabaseAdmin.from("clinics").select("*").eq("id", clinicId).maybeSingle(),
    supabaseAdmin.from("weekly_schedules").select("*").eq("clinic_id", clinicId).order("day_of_week"),
  ]);
  if (settingsRes.error || !settingsRes.data) dbError("load settings", settingsRes.error);
  if (weeklyRes.error) dbError("load weekly schedule", weeklyRes.error);
  const s = settingsRes.data;
  const settings: ClinicSettings = {
    name: s.name,
    doctor_name: s.doctor_name,
    slot_duration_mins: s.slot_duration_mins,
    max_patients_per_slot: s.max_patients_per_slot,
    booking_window_days: s.booking_window_days,
    timezone: s.timezone,
  };
  const weekly: WeeklyDay[] = (weeklyRes.data ?? []).map((w) => ({
    day_of_week: w.day_of_week,
    is_open: w.is_open,
    shifts: parseShifts(w.shifts_json),
  }));
  const now = nowInTimezone(settings.timezone);
  return { clinicId, slug: s.slug, settings, weekly, today: now.date, nowTime: now.time };
}

type RangeData = { days: Map<string, DayView>; bookings: Booking[] };

/** Day views for every date from..to (inclusive), built from three queries. */
async function loadRange(ctx: ClinicContext, from: string, to: string): Promise<RangeData> {
  const [overridesRes, emergenciesRes, bookingsRes] = await Promise.all([
    supabaseAdmin.from("date_overrides").select("*").eq("clinic_id", ctx.clinicId).gte("date", from).lte("date", to),
    supabaseAdmin.from("emergency_events").select("*").eq("clinic_id", ctx.clinicId).gte("date", from).lte("date", to).eq("is_active", true),
    supabaseAdmin
      .from("bookings")
      .select("*").eq("clinic_id", ctx.clinicId)
      .gte("date", from)
      .lte("date", to)
      .order("slot_start_time")
      .order("created_at")
      .limit(5000),
  ]);
  if (overridesRes.error) dbError("load overrides", overridesRes.error);
  if (emergenciesRes.error) dbError("load emergencies", emergenciesRes.error);
  if (bookingsRes.error) dbError("load bookings", bookingsRes.error);

  const overrides = (overridesRes.data ?? []).map(toOverride);
  const emergencies = (emergenciesRes.data ?? []).map(toEmergency);
  const bookings = (bookingsRes.data ?? []) as Booking[];

  const days = new Map<string, DayView>();
  for (let date = from; date <= to; date = addDays(date, 1)) {
    days.set(
      date,
      buildDayView({
        date,
        today: ctx.today,
        nowTime: ctx.nowTime,
        settings: ctx.settings,
        weekly: ctx.weekly,
        overrides,
        emergencies,
        bookings: bookings.filter((b) => b.date === date),
      }),
    );
  }
  return { days, bookings };
}

function toOverride(row: {
  id: string;
  date: string;
  is_closed: boolean;
  custom_shifts_json: Json | null;
  note: string;
}): DateOverride {
  return {
    id: row.id,
    date: row.date,
    is_closed: row.is_closed,
    custom_shifts: row.custom_shifts_json ? parseShifts(row.custom_shifts_json) : null,
    note: row.note,
  };
}

function toEmergency(row: {
  id: string;
  date: string;
  scope: string;
  blocked_slots: Json;
  blocked_ranges: Json;
  reason: string;
  is_active: boolean;
}): EmergencyBlock {
  return {
    id: row.id,
    date: row.date,
    scope: row.scope === "FULL_DAY" ? "FULL_DAY" : "SLOTS",
    blocked_slots: parseStringArray(row.blocked_slots),
    blocked_ranges: parseShifts(row.blocked_ranges).map((r) => ({ start: r.start, end: r.end })),
    reason: row.reason,
    is_active: row.is_active,
  };
}

function toOption(date: string, slot: SlotView): SlotOption {
  return { date, start_time: slot.start, end_time: slot.end, spots_left: slot.remaining };
}

// ---------- availability ----------

export async function getClinicInfo(clinicId: string) {
  const ctx = await loadContext(clinicId);
  const { settings, weekly } = ctx;
  return {
    clinic_name: settings.name,
    doctor_name: settings.doctor_name,
    today: ctx.today,
    current_time: ctx.nowTime,
    timezone: settings.timezone,
    working_hours: weekly.map((day) => {
      const shifts = day.is_open ? day.shifts.filter((s) => s.enabled) : [];
      return {
        day: DAY_NAMES[day.day_of_week] ?? String(day.day_of_week),
        is_open: shifts.length > 0,
        shifts: shifts.map((s) => ({ name: s.label, start: s.start, end: s.end })),
      };
    }),
    slot_duration_minutes: settings.slot_duration_mins,
    max_patients_per_slot: settings.max_patients_per_slot,
    booking_window:
      settings.booking_window_days === 0
        ? "Same-day bookings only"
        : `Bookings are accepted from today up to ${settings.booking_window_days} days ahead`,
    latest_bookable_date: addDays(ctx.today, settings.booking_window_days),
    note: "Specific dates may be closed or have different hours. Always call get_available_slots for a date.",
  };
}

export async function getAvailableSlots(clinicId: string, date: string) {
  if (!isValidDate(date)) {
    return { error: "INVALID_DATE", message: "Date must be a real calendar date in YYYY-MM-DD format." };
  }
  const ctx = await loadContext(clinicId);
  const latest = addDays(ctx.today, ctx.settings.booking_window_days);
  if (date < ctx.today) {
    return { error: "DATE_IN_PAST", message: `That date has passed. Today is ${ctx.today}.` };
  }
  if (date > latest) {
    return {
      error: "OUTSIDE_BOOKING_WINDOW",
      message:
        ctx.settings.booking_window_days === 0
          ? "The clinic only accepts same-day bookings."
          : `Bookings open only up to ${ctx.settings.booking_window_days} days ahead.`,
      earliest_bookable_date: ctx.today,
      latest_bookable_date: latest,
    };
  }
  const { days } = await loadRange(ctx, date, date);
  const day = days.get(date);
  if (!day || !day.isOpen) {
    return {
      date,
      day: DAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()],
      is_open: false,
      reason: day?.closedReason ?? "Clinic closed",
      available_slots: [],
    };
  }
  const open = day.slots.filter(isSlotOpen);
  const emergencyBlocked = day.slots.some((s) => s.blocked && !s.past);
  return {
    date,
    day: DAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()],
    is_open: true,
    available_slots: open.map((s) => ({ start_time: s.start, end_time: s.end, spots_left: s.remaining })),
    ...(open.length === 0 ? { reason: "No open slots are left on this date." } : {}),
    ...(emergencyBlocked ? { notice: "Some slots are unavailable because the doctor is away on an emergency." } : {}),
  };
}

/** The next open slots after a full one: later the same day first, then the following days. */
async function findOverflow(
  ctx: ClinicContext,
  date: string,
  afterStart: string,
  count: number,
  horizonDays: number,
): Promise<SlotOption[]> {
  const to = addDays(ctx.today, horizonDays);
  if (date > to) return [];
  const { days } = await loadRange(ctx, date, to);
  const found: SlotOption[] = [];
  for (const [d, day] of days) {
    for (const slot of day.slots) {
      if (d === date && slot.start <= afterStart) continue;
      if (isSlotOpen(slot)) found.push(toOption(d, slot));
      if (found.length >= count) return found;
    }
  }
  return found;
}

// ---------- booking ----------

type RpcResult = { ok: boolean; error?: string; booking?: Booking; status?: string };

function rpcResult(data: Json | null): RpcResult {
  return (data ?? { ok: false, error: "UNKNOWN" }) as unknown as RpcResult;
}

async function upsertPatient(clinicId: string, phone: string, name: string | null) {
  const { data } = await supabaseAdmin.from("patients").select("phone, name").eq("clinic_id", clinicId).eq("phone", phone).maybeSingle();
  if (!data) {
    await supabaseAdmin.from("patients").insert({ clinic_id: clinicId, phone, name });
  } else if (!data.name && name) {
    await supabaseAdmin.from("patients").update({ name }).eq("clinic_id", clinicId).eq("phone", phone);
  }
}

export async function bookAppointment(clinicId: string, input: {
  patient_name: string;
  patient_phone: string;
  date: string;
  slot_start_time: string;
  source: "AI_WHATSAPP" | "WALK_IN";
}): Promise<BookingResult> {
  const name = input.patient_name.trim();
  const phone = input.patient_phone.trim();
  const { date, slot_start_time: start, source } = input;
  if (name.length < 2) return fail("NAME_REQUIRED", "The patient's name is needed before booking.");
  if (phone.length < 6) return fail("PHONE_REQUIRED", "A valid phone number is needed before booking.");
  if (!isValidDate(date)) return fail("INVALID_DATE", "Date must be in YYYY-MM-DD format.");
  if (!TIME_RE.test(start)) return fail("INVALID_TIME", "Slot start time must be in 24-hour HH:MM format.");

  const ctx = await loadContext(clinicId);
  // Walk-ins are added by the receptionist, so the patient booking window does not limit them.
  const horizon = source === "AI_WHATSAPP" ? ctx.settings.booking_window_days : Math.max(ctx.settings.booking_window_days, 14);
  if (date < ctx.today) return fail("DATE_IN_PAST", "That date has already passed.");
  if (source === "AI_WHATSAPP" && date > addDays(ctx.today, ctx.settings.booking_window_days)) {
    return fail(
      "OUTSIDE_BOOKING_WINDOW",
      ctx.settings.booking_window_days === 0
        ? "The clinic only accepts same-day bookings."
        : `Bookings open only up to ${ctx.settings.booking_window_days} days ahead.`,
    );
  }

  const { days } = await loadRange(ctx, date, date);
  const day = days.get(date);
  const slot = day?.slots.find((s) => s.start === start);
  if (!day || !day.isOpen) {
    return fail("CLINIC_CLOSED", day?.closedReason ?? "The clinic is closed on that date.", {
      overflow_slots: await findOverflow(ctx, date, "99:99", 2, horizon),
    });
  }
  if (!slot) {
    return fail("NO_SUCH_SLOT", `There is no slot starting at ${start} on ${date}.`, {
      overflow_slots: await findOverflow(ctx, date, start, 2, horizon),
    });
  }
  if (slot.past) {
    return fail("SLOT_PASSED", "That slot has already ended.", {
      overflow_slots: await findOverflow(ctx, date, start, 2, horizon),
    });
  }
  if (slot.blocked) {
    return fail("SLOT_BLOCKED", "That slot is unavailable because the doctor is away on an emergency.", {
      overflow_slots: await findOverflow(ctx, date, start, 2, horizon),
    });
  }

  const { data, error } = await supabaseAdmin.rpc("clinic_book", {
    p_clinic: clinicId,
    p_name: name,
    p_phone: phone,
    p_date: date,
    p_start: slot.start,
    p_end: slot.end,
    p_source: source,
  });
  if (error) dbError("book", error);
  const result = rpcResult(data);
  if (result.ok && result.booking) {
    await upsertPatient(clinicId, phone, name);
    return { ok: true, booking: result.booking };
  }
  if (result.error === "DUPLICATE") {
    return fail("DUPLICATE", "This patient already has a booking in that slot.");
  }
  if (result.error === "SLOT_BLOCKED") {
    return fail("SLOT_BLOCKED", "That slot is unavailable because the doctor is away on an emergency.", {
      overflow_slots: await findOverflow(ctx, date, start, 2, horizon),
    });
  }
  return fail("SLOT_FULL", `The ${formatTime(slot.start)} slot on ${formatDate(date)} is full.`, {
    overflow_slots: await findOverflow(ctx, date, start, 2, horizon),
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Accepts the database id or the token code patients see (e.g. CC-1042). */
export async function findBooking(clinicId: string, idOrToken: string): Promise<Booking | null> {
  const value = idOrToken.trim();
  const query = supabaseAdmin.from("bookings").select("*").eq("clinic_id", clinicId);
  const { data, error } = UUID_RE.test(value)
    ? await query.eq("id", value).maybeSingle()
    : await query.eq("token_code", value.toUpperCase()).maybeSingle();
  if (error) dbError("find booking", error);
  return (data as Booking | null) ?? null;
}

export async function getPatientBookings(clinicId: string, phone: string): Promise<Booking[]> {
  const ctx = await loadContext(clinicId);
  const { data, error } = await supabaseAdmin
    .from("bookings")
    .select("*").eq("clinic_id", clinicId)
    .eq("patient_phone", phone.trim())
    .gte("date", ctx.today)
    .in("status", ["CONFIRMED", "CHECKED_IN", "PENDING_RESCHEDULE"])
    .order("date")
    .order("slot_start_time");
  if (error) dbError("patient bookings", error);
  return ((data ?? []) as Booking[]).filter(
    (b) => b.date > ctx.today || b.slot_end_time > ctx.nowTime || b.status === "PENDING_RESCHEDULE",
  );
}

async function resolveEmergencyMessage(clinicId: string, bookingId: string, resolution: "RESCHEDULED" | "CANCELLED", detail: string) {
  const { data } = await supabaseAdmin
    .from("chat_messages")
    .select("id, metadata_json").eq("clinic_id", clinicId)
    .eq("sender", "SYSTEM_EMERGENCY")
    .eq("metadata_json->>booking_id", bookingId);
  for (const row of data ?? []) {
    const meta = asObject(row.metadata_json);
    if (meta["resolution"]) continue;
    await supabaseAdmin
      .from("chat_messages")
      .update({ metadata_json: { ...meta, resolution, resolution_detail: detail } })
      .eq("clinic_id", clinicId)
      .eq("id", row.id);
  }
}

export async function rescheduleAppointment(clinicId: string, input: {
  booking_id: string;
  new_date: string;
  new_slot_start_time: string;
  /** When set, the booking must belong to this phone (the chat patient). */
  phone?: string;
  /** The clinic moving a patient after an emergency is not limited by the booking window. */
  ignoreWindow?: boolean;
}): Promise<BookingResult> {
  const { new_date: date, new_slot_start_time: start } = input;
  if (!isValidDate(date)) return fail("INVALID_DATE", "Date must be in YYYY-MM-DD format.");
  if (!TIME_RE.test(start)) return fail("INVALID_TIME", "Slot start time must be in 24-hour HH:MM format.");
  const booking = await findBooking(clinicId, input.booking_id);
  if (!booking || (input.phone && booking.patient_phone !== input.phone)) {
    return fail("NOT_FOUND", "No booking with that ID was found for this patient.");
  }
  const wasPending = booking.status === "PENDING_RESCHEDULE";
  if (booking.status !== "CONFIRMED" && !wasPending) {
    return fail("NOT_MOVABLE", `This booking is ${booking.status.toLowerCase().replace("_", " ")} and cannot be moved.`);
  }
  const ctx = await loadContext(clinicId);
  const horizon = input.ignoreWindow ? 30 : ctx.settings.booking_window_days;
  if (date < ctx.today) return fail("DATE_IN_PAST", "That date has already passed.");
  if (!input.ignoreWindow && date > addDays(ctx.today, ctx.settings.booking_window_days)) {
    return fail(
      "OUTSIDE_BOOKING_WINDOW",
      ctx.settings.booking_window_days === 0
        ? "The clinic only accepts same-day bookings."
        : `Bookings open only up to ${ctx.settings.booking_window_days} days ahead.`,
    );
  }
  const { days } = await loadRange(ctx, date, date);
  const day = days.get(date);
  const slot = day?.slots.find((s) => s.start === start);
  if (!day || !day.isOpen) {
    return fail("CLINIC_CLOSED", day?.closedReason ?? "The clinic is closed on that date.", {
      overflow_slots: await findOverflow(ctx, date, "99:99", 2, horizon),
    });
  }
  if (!slot || slot.past || slot.blocked) {
    return fail(
      !slot ? "NO_SUCH_SLOT" : slot.past ? "SLOT_PASSED" : "SLOT_BLOCKED",
      !slot
        ? `There is no slot starting at ${start} on ${date}.`
        : slot.past
          ? "That slot has already ended."
          : "That slot is unavailable because the doctor is away on an emergency.",
      { overflow_slots: await findOverflow(ctx, date, start, 2, horizon) },
    );
  }
  const { data, error } = await supabaseAdmin.rpc("clinic_move", {
    p_clinic: clinicId,
    p_id: booking.id,
    p_date: date,
    p_start: slot.start,
    p_end: slot.end,
  });
  if (error) dbError("move", error);
  const result = rpcResult(data);
  if (result.ok && result.booking) {
    if (wasPending) {
      await resolveEmergencyMessage(clinicId, booking.id, "RESCHEDULED", `${formatDate(date)}, ${formatTime(slot.start)}`);
    }
    return { ok: true, booking: result.booking };
  }
  if (result.error === "SAME_SLOT") return fail("SAME_SLOT", "The booking is already in that slot.");
  if (result.error === "SLOT_BLOCKED") {
    return fail("SLOT_BLOCKED", "That slot is unavailable because the doctor is away on an emergency.", {
      overflow_slots: await findOverflow(ctx, date, start, 2, horizon),
    });
  }
  if (result.error === "SLOT_FULL") {
    return fail("SLOT_FULL", `The ${formatTime(slot.start)} slot on ${formatDate(date)} is full.`, {
      overflow_slots: await findOverflow(ctx, date, start, 2, horizon),
    });
  }
  return fail("NOT_MOVABLE", "This booking can no longer be moved.");
}

export async function setBookingStatus(clinicId: string, input: {
  booking_id: string;
  status: BookingStatus;
  phone?: string;
}): Promise<BookingResult> {
  const booking = await findBooking(clinicId, input.booking_id);
  if (!booking || (input.phone && booking.patient_phone !== input.phone)) {
    return fail("NOT_FOUND", "No booking with that ID was found for this patient.");
  }
  if (booking.status === input.status) return { ok: true, booking };
  const { data, error } = await supabaseAdmin.rpc("clinic_set_status", {
    p_clinic: clinicId,
    p_id: booking.id,
    p_status: input.status,
  });
  if (error) dbError("set status", error);
  const result = rpcResult(data);
  if (result.ok && result.booking) {
    if (input.status === "CANCELLED" && booking.status === "PENDING_RESCHEDULE") {
      await resolveEmergencyMessage(clinicId, booking.id, "CANCELLED", "Appointment cancelled");
    }
    return { ok: true, booking: result.booking };
  }
  if (result.error === "SLOT_FULL") {
    return fail("SLOT_FULL", "That slot is already full, so this booking cannot be brought back into it.");
  }
  if (result.error === "SLOT_BLOCKED") {
    return fail("SLOT_BLOCKED", "That slot is blocked by an emergency. Reopen the slots first.");
  }
  return fail("NOT_FOUND", "That booking no longer exists.");
}

export async function cancelAppointment(clinicId: string, input: { booking_id: string; phone?: string }): Promise<BookingResult> {
  const booking = await findBooking(clinicId, input.booking_id);
  if (!booking || (input.phone && booking.patient_phone !== input.phone)) {
    return fail("NOT_FOUND", "No booking with that ID was found for this patient.");
  }
  if (booking.status === "CANCELLED") return fail("ALREADY_CANCELLED", "This booking is already cancelled.");
  if (booking.status === "COMPLETED" || booking.status === "NO_SHOW") {
    return fail("NOT_CANCELLABLE", "This visit is already over and cannot be cancelled.");
  }
  return setBookingStatus(clinicId, { booking_id: booking.id, status: "CANCELLED" });
}

// ---------- dashboard ----------

export async function getDashboard(clinicId: string, dateInput: string | null) {
  const ctx = await loadContext(clinicId);
  const date = dateInput && isValidDate(dateInput) ? dateInput : ctx.today;
  const { days, bookings } = await loadRange(ctx, date, date);
  const day = days.get(date) as DayView;
  const active = bookings.filter((b) => (ACTIVE_STATUSES as readonly string[]).includes(b.status));

  const slotStarts = day.slots.map((s) => s.start);
  const slots = day.slots.map((slot) => ({
    ...slot,
    bookings: bookings.filter((b) => b.slot_start_time >= slot.start && b.slot_start_time < slot.end),
  }));
  // Bookings whose time no longer matches a slot (e.g. after the schedule was changed).
  const unslotted = bookings.filter(
    (b) => !day.slots.some((s) => b.slot_start_time >= s.start && b.slot_start_time < s.end),
  );

  return {
    settings: ctx.settings,
    today: ctx.today,
    nowTime: ctx.nowTime,
    date,
    isToday: date === ctx.today,
    isOpen: day.isOpen,
    closedReason: day.closedReason,
    overrideNote: day.overrideNote,
    slug: ctx.slug,
    emergencyActive: day.slots.some((s) => s.blocked),
    kpis: {
      totalBooked: active.length,
      checkedIn: active.filter((b) => b.status === "CHECKED_IN").length,
      completed: active.filter((b) => b.status === "COMPLETED").length,
      pendingReschedule: bookings.filter((b) => b.status === "PENDING_RESCHEDULE").length,
      openSpots: day.slots.filter(isSlotOpen).reduce((sum, s) => sum + s.remaining, 0),
    },
    slotStarts,
    slots,
    unslotted,
  };
}

// ---------- schedule & overrides ----------

export async function getSchedule(clinicId: string) {
  const ctx = await loadContext(clinicId);
  return { settings: ctx.settings, weekly: ctx.weekly };
}

export async function saveSchedule(
  clinicId: string,
  input: {
    name: string;
    doctor_name: string;
    slot_duration_mins: number;
    max_patients_per_slot: number;
    booking_window_days: number;
    weekly: WeeklyDay[];
  },
) {
  const { error } = await supabaseAdmin
    .from("clinics")
    .update({
      name: input.name,
      doctor_name: input.doctor_name,
      slot_duration_mins: input.slot_duration_mins,
      max_patients_per_slot: input.max_patients_per_slot,
      booking_window_days: input.booking_window_days,
      updated_at: new Date().toISOString(),
    })
    .eq("id", clinicId);
  if (error) dbError("save settings", error);
  const { error: weeklyError } = await supabaseAdmin.from("weekly_schedules").upsert(
    input.weekly.map((day) => ({
      clinic_id: clinicId,
      day_of_week: day.day_of_week,
      is_open: day.is_open,
      shifts_json: day.shifts as unknown as Json[],
    })),
    { onConflict: "clinic_id,day_of_week" },
  );
  if (weeklyError) dbError("save weekly schedule", weeklyError);
  // Existing bookings are never removed by a rule change; say how many slots now exceed the limit.
  const ctx = await loadContext(clinicId);
  const { days } = await loadRange(ctx, ctx.today, addDays(ctx.today, 14));
  let overfullSlots = 0;
  for (const day of days.values()) overfullSlots += day.slots.filter((s) => !s.past && s.bookedCount > s.capacity).length;
  return { ok: true as const, overfullSlots };
}

export async function listOverrides(clinicId: string): Promise<DateOverride[]> {
  const ctx = await loadContext(clinicId);
  const { data, error } = await supabaseAdmin
    .from("date_overrides")
    .select("*").eq("clinic_id", clinicId)
    .gte("date", ctx.today)
    .order("date")
    .limit(200);
  if (error) dbError("list overrides", error);
  return (data ?? []).map(toOverride);
}

export async function saveOverride(clinicId: string, input: {
  date: string;
  is_closed: boolean;
  custom_shifts: Shift[] | null;
  note: string;
}) {
  const ctx = await loadContext(clinicId);
  if (input.date < ctx.today) return fail("DATE_IN_PAST", "Pick today or a future date.");
  const { error } = await supabaseAdmin.from("date_overrides").upsert(
    {
      clinic_id: clinicId,
      date: input.date,
      is_closed: input.is_closed,
      custom_shifts_json: input.is_closed ? null : (input.custom_shifts as unknown as Json),
      note: input.note.trim(),
    },
    { onConflict: "clinic_id,date" },
  );
  if (error) dbError("save override", error);
  // Tell the receptionist how many existing bookings sit on that date.
  const { count } = await supabaseAdmin
    .from("bookings")
    .select("id", { count: "exact", head: true }).eq("clinic_id", clinicId)
    .eq("date", input.date)
    .in("status", ["CONFIRMED", "CHECKED_IN"]);
  return { ok: true as const, existingBookings: count ?? 0 };
}

export async function deleteOverride(clinicId: string, id: string) {
  const { error } = await supabaseAdmin.from("date_overrides").delete().eq("clinic_id", clinicId).eq("id", id);
  if (error) dbError("delete override", error);
  return { ok: true as const };
}

// ---------- chat & patients ----------

/** Every patient of the clinic, or only the given phone numbers when `phones` is set. */
export async function listPatients(clinicId: string, phones?: string[]) {
  if (phones && phones.length === 0) return [];
  let query = supabaseAdmin.from("patients").select("phone, name").eq("clinic_id", clinicId);
  if (phones) query = query.in("phone", phones);
  const { data, error } = await query.order("created_at").limit(200);
  if (error) dbError("list patients", error);
  return data ?? [];
}

/** Opens a chat thread for a phone number; an existing patient is simply reused. */
export async function createPatient(clinicId: string, input: { phone: string; name: string | null }) {
  const phone = input.phone.trim();
  await upsertPatient(clinicId, phone, input.name?.trim() || null);
  return { ok: true as const, phone };
}

export async function getPatient(clinicId: string, phone: string) {
  const { data } = await supabaseAdmin.from("patients").select("phone, name").eq("clinic_id", clinicId).eq("phone", phone).maybeSingle();
  return data;
}

export async function listMessages(clinicId: string, phone: string, limit = 200): Promise<ChatMessage[]> {
  const { data, error } = await supabaseAdmin
    .from("chat_messages")
    .select("*").eq("clinic_id", clinicId)
    .eq("patient_phone", phone)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) dbError("list messages", error);
  return (data ?? [])
    .map((m) => ({
      id: m.id,
      patient_phone: m.patient_phone,
      sender: m.sender as ChatMessage["sender"],
      text: m.text,
      metadata: asObject(m.metadata_json),
      created_at: m.created_at,
    }))
    .reverse();
}

export async function addMessage(clinicId: string, 
  phone: string,
  sender: ChatMessage["sender"],
  text: string,
  metadata: Record<string, Json | undefined> = {},
) {
  const { error } = await supabaseAdmin
    .from("chat_messages")
    .insert({ clinic_id: clinicId, patient_phone: phone, sender, text, metadata_json: metadata });
  if (error) dbError("add message", error);
}

// ---------- emergency shift ----------

export async function triggerEmergency(clinicId: string, input: { scope: "FULL_DAY" | "SLOTS"; slots: string[]; reason: string }) {
  const ctx = await loadContext(clinicId);
  const { days } = await loadRange(ctx, ctx.today, ctx.today);
  const day = days.get(ctx.today) as DayView;
  const remaining = day.slots.filter((s) => !s.past && !s.blocked);
  const targets = input.scope === "FULL_DAY" ? remaining : remaining.filter((s) => input.slots.includes(s.start));
  if (targets.length === 0) {
    return fail("NOTHING_TO_BLOCK", "There are no remaining open slots today to block.");
  }
  const reason = input.reason.trim();
  // One database call blocks the ranges and marks the affected bookings under the day lock,
  // so a booking made at the same moment is either caught here or refused as blocked.
  const { data, error } = await supabaseAdmin.rpc("clinic_trigger_emergency", {
    p_clinic: clinicId,
    p_date: ctx.today,
    p_scope: input.scope,
    p_ranges: targets.map((s) => ({ start: s.start, end: s.end })),
    p_reason: reason,
  });
  if (error || !data) dbError("create emergency", error);
  const payload = data as unknown as { event_id: string; affected: Booking[] };
  const event = { id: payload.event_id };
  const affected = payload.affected;
  if (affected.length > 0) {
    const { error: messageError } = await supabaseAdmin.from("chat_messages").insert(
      affected.map((b) => ({
        clinic_id: clinicId,
        patient_phone: b.patient_phone,
        sender: "SYSTEM_EMERGENCY",
        text:
          `⚠️ *Important update from ${ctx.settings.name}*\n\n` +
          `Dear ${b.patient_name}, ${ctx.settings.doctor_name} is unavailable for your ` +
          `${formatTime(b.slot_start_time)} appointment today (${formatDate(b.date)})` +
          `${reason ? ` — ${reason}` : ""}.\n\n` +
          `We're sorry for the inconvenience. Please choose an option below for booking ${b.token_code}.`,
        metadata_json: {
          booking_id: b.id,
          token_code: b.token_code,
          emergency_event_id: event.id,
          date: b.date,
          slot_start_time: b.slot_start_time,
          resolution: null,
        },
      })),
    );
    if (messageError) dbError("send emergency alerts", messageError);
    for (const phone of new Set(affected.map((b) => b.patient_phone))) {
      const first = affected.find((b) => b.patient_phone === phone);
      await upsertPatient(clinicId, phone, first?.patient_name ?? null);
    }
  }
  return { ok: true as const, blockedSlots: targets.length, affected: affected.length };
}

export async function endEmergency(clinicId: string, id: string) {
  const { error } = await supabaseAdmin.from("emergency_events").update({ is_active: false }).eq("clinic_id", clinicId).eq("id", id);
  if (error) dbError("end emergency", error);
  return { ok: true as const };
}

export async function getEmergencyOverview(clinicId: string) {
  const ctx = await loadContext(clinicId);
  const [range, eventsRes] = await Promise.all([
    loadRange(ctx, ctx.today, ctx.today),
    supabaseAdmin
      .from("emergency_events")
      .select("*").eq("clinic_id", clinicId)
      .eq("date", ctx.today)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  if (eventsRes.error) dbError("list emergencies", eventsRes.error);
  const events = eventsRes.data ?? [];
  const ids = events.map((e) => e.id);
  const affectedRes = ids.length
    ? await supabaseAdmin.from("bookings").select("*").eq("clinic_id", clinicId).in("emergency_event_id", ids).order("slot_start_time")
    : { data: [], error: null };
  if (affectedRes.error) dbError("list affected", affectedRes.error);
  const affected = (affectedRes.data ?? []) as Booking[];
  const day = range.days.get(ctx.today) as DayView;

  return {
    today: ctx.today,
    remainingSlots: day.slots
      .filter((s) => !s.past)
      .map((s) => ({
        start: s.start,
        end: s.end,
        shift: s.shift,
        blocked: s.blocked,
        patients: range.bookings.filter(
          (b) =>
            (b.status === "CONFIRMED" || b.status === "CHECKED_IN") &&
            b.slot_start_time >= s.start &&
            b.slot_start_time < s.end,
        ).length,
      })),
    events: events.map((e) => {
      const patients = affected.filter((b) => b.emergency_event_id === e.id);
      return {
        ...toEmergency(e),
        created_at: e.created_at,
        patients: patients.map((b) => ({
          id: b.id,
          token_code: b.token_code,
          patient_name: b.patient_name,
          patient_phone: b.patient_phone,
          response: b.emergency_response ?? "PENDING",
          date: b.date,
          slot_start_time: b.slot_start_time,
        })),
        counts: {
          rescheduled: patients.filter((b) => b.emergency_response === "RESCHEDULED").length,
          cancelled: patients.filter((b) => b.emergency_response === "CANCELLED").length,
          pending: patients.filter((b) => (b.emergency_response ?? "PENDING") === "PENDING").length,
        },
      };
    }),
  };
}

/** The patient tapped a button on the emergency alert in their chat. */
export async function respondToEmergency(clinicId: string, input: { booking_id: string; phone: string; action: "MOVE" | "CANCEL" }) {
  const booking = await findBooking(clinicId, input.booking_id);
  if (!booking || booking.patient_phone !== input.phone) {
    return fail("NOT_FOUND", "That appointment could not be found.");
  }
  if (booking.status !== "PENDING_RESCHEDULE") {
    return fail("ALREADY_HANDLED", "This appointment has already been updated.");
  }
  const ctx = await loadContext(clinicId);

  if (input.action === "CANCEL") {
    await addMessage(clinicId, input.phone, "PATIENT", "Cancel Appointment");
    const result = await setBookingStatus(clinicId, { booking_id: booking.id, status: "CANCELLED" });
    if (!result.ok) return result;
    await addMessage(clinicId, 
      input.phone,
      "AI",
      `Your appointment ${booking.token_code} has been cancelled. We're sorry again for the trouble — message us anytime to book a new slot. 🙏`,
    );
    return { ok: true as const, action: "CANCELLED" as const };
  }

  const from = addDays(booking.date < ctx.today ? ctx.today : booking.date, 1);
  const { days } = await loadRange(ctx, from, addDays(from, 29));
  // Earliest day first: the same time if it is open that day, otherwise that day's closest open slot.
  const wanted = toMin(booking.slot_start_time);
  const candidates: { date: string; start: string }[] = [];
  for (const [date, day] of days) {
    const open = day.slots
      .filter(isSlotOpen)
      .sort((a, b) => Math.abs(toMin(a.start) - wanted) - Math.abs(toMin(b.start) - wanted));
    for (const slot of open.slice(0, 3)) candidates.push({ date, start: slot.start });
    if (candidates.length >= 9) break;
  }
  for (const candidate of candidates) {
    const result = await rescheduleAppointment(clinicId, {
      booking_id: booking.id,
      new_date: candidate.date,
      new_slot_start_time: candidate.start,
      ignoreWindow: true,
    });
    if (result.ok) {
      await addMessage(clinicId, input.phone, "PATIENT", "Move to Next Available Day");
      await addMessage(clinicId, 
        input.phone,
        "AI",
        `Done ✅ Your appointment ${booking.token_code} is now on *${formatDate(result.booking.date)}* at ` +
          `*${formatTime(result.booking.slot_start_time)}*. Thank you for your patience!`,
      );
      return { ok: true as const, action: "RESCHEDULED" as const };
    }
  }
  return fail("NO_SLOT", "No open slot was found in the next 30 days. Please message us to pick a time.");
}

// ---------- demo reset ----------

export async function resetDemo(clinicId: string) {
  const steps = await Promise.all([
    supabaseAdmin.from("chat_messages").delete().eq("clinic_id", clinicId),
    supabaseAdmin.from("bookings").delete().eq("clinic_id", clinicId),
    supabaseAdmin.from("date_overrides").delete().eq("clinic_id", clinicId),
    supabaseAdmin.from("patients").delete().eq("clinic_id", clinicId),
  ]);
  for (const step of steps) if (step.error) dbError("reset", step.error);
  const eventsRes = await supabaseAdmin.from("emergency_events").delete().eq("clinic_id", clinicId);
  if (eventsRes.error) dbError("reset emergencies", eventsRes.error);

  const settingsRes = await supabaseAdmin
    .from("clinics")
    .update({ slot_duration_mins: 30, max_patients_per_slot: 3, booking_window_days: 7 })
    .eq("id", clinicId);
  if (settingsRes.error) dbError("reset settings", settingsRes.error);
  const weeklyRes = await supabaseAdmin.from("weekly_schedules").upsert(
    [0, 1, 2, 3, 4, 5, 6].map((d) => ({
      clinic_id: clinicId,
      day_of_week: d,
      is_open: true,
      shifts_json: DEFAULT_SHIFTS as unknown as Json[],
    })),
    { onConflict: "clinic_id,day_of_week" },
  );
  if (weeklyRes.error) dbError("reset schedule", weeklyRes.error);
  const { error } = await supabaseAdmin.rpc("clinic_seed_samples", { p_clinic: clinicId });
  if (error) dbError("reseed bookings", error);
  return { ok: true as const };
}
