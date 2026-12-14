// Two families of server functions:
// - dashboard functions require a signed-in doctor and always act on that doctor's own clinic;
// - chat functions are public and act on the clinic named by the chat link.
import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { BOOKING_STATUSES, DATE_RE, TIME_RE, toMin } from "./clinic/slots";
import { aiConfig, runAssistant } from "./clinic/ai.server";
import { optionalUserId } from "./clinic/auth.server";
import * as service from "./clinic/service.server";

const date = z.string().regex(DATE_RE);
const time = z.string().regex(TIME_RE);
const phone = z.string().trim().min(6).max(20).regex(/^\+?[0-9][0-9\- ]+$/);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/);
const shift = z
  .object({ label: z.string().min(1).max(20), start: time, end: time, enabled: z.boolean() })
  .refine((s) => !s.enabled || toMin(s.end) > toMin(s.start), "A shift must end after it starts.");

type AuthContext = { userId: string; claims: Record<string, unknown> };

/** The signed-in doctor's clinic. Never takes a clinic id from the browser. */
function ownClinic(context: AuthContext) {
  return service.clinicForOwner(context.userId, context.claims["user_metadata"]);
}

async function linkedClinic(value: string) {
  const clinic = await service.clinicBySlug(value);
  if (!clinic) throw notFound();
  return clinic;
}

// ---------- dashboard (signed-in doctor) ----------

export const getDashboardFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ date: date.nullable() }).parse(d))
  .handler(async ({ data, context }) => service.getDashboard(await ownClinic(context), data.date));

export const getScheduleFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => service.getSchedule(await ownClinic(context)));

export const saveScheduleFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        name: z.string().trim().min(2).max(80),
        doctor_name: z.string().trim().min(2).max(80),
        slot_duration_mins: z.union([z.literal(30), z.literal(60), z.literal(90)]),
        max_patients_per_slot: z.number().int().min(1).max(10),
        booking_window_days: z.union([z.literal(0), z.literal(3), z.literal(7), z.literal(14)]),
        weekly: z
          .array(z.object({ day_of_week: z.number().int().min(0).max(6), is_open: z.boolean(), shifts: z.array(shift).max(2) }))
          .length(7),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => service.saveSchedule(await ownClinic(context), data));

export const listOverridesFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => service.listOverrides(await ownClinic(context)));

export const saveOverrideFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z
      .object({
        date,
        is_closed: z.boolean(),
        custom_shifts: z.array(shift).max(2).nullable(),
        note: z.string().max(120),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => service.saveOverride(await ownClinic(context), data));

export const deleteOverrideFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => service.deleteOverride(await ownClinic(context), data.id));

export const addWalkInFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ patient_name: z.string().trim().min(2).max(60), patient_phone: phone, date, slot_start_time: time }).parse(d),
  )
  .handler(async ({ data, context }) =>
    service.bookAppointment(await ownClinic(context), { ...data, source: "WALK_IN" }),
  );

export const setStatusFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ booking_id: z.string().uuid(), status: z.enum(BOOKING_STATUSES) }).parse(d))
  .handler(async ({ data, context }) => service.setBookingStatus(await ownClinic(context), data));

export const getEmergencyFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => service.getEmergencyOverview(await ownClinic(context)));

export const triggerEmergencyFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ scope: z.enum(["FULL_DAY", "SLOTS"]), slots: z.array(time).max(48), reason: z.string().max(140) }).parse(d),
  )
  .handler(async ({ data, context }) => service.triggerEmergency(await ownClinic(context), data));

export const endEmergencyFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => service.endEmergency(await ownClinic(context), data.id));

export const resetDemoFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => service.resetDemo(await ownClinic(context)));

// ---------- patient chat (public, by clinic link) ----------

export const getClinicPublicFn = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({ slug }).parse(d))
  .handler(async ({ data }) => {
    const clinic = await linkedClinic(data.slug);
    const { settings } = await service.loadContext(clinic.id);
    return { slug: data.slug, name: settings.name, doctor_name: settings.doctor_name, timezone: settings.timezone };
  });

/** The clinic's doctor sees every patient (for demos); anyone else only the numbers they entered. */
export const listPatientsFn = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ slug, phones: z.array(phone).max(20) }).parse(d))
  .handler(async ({ data }) => {
    const clinic = await linkedClinic(data.slug);
    const userId = await optionalUserId();
    const isOwner = userId !== null && clinic.owner_id === userId;
    const patients = await service.listPatients(clinic.id, isOwner ? undefined : data.phones);
    return { isOwner, patients };
  });

export const createPatientFn = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ slug, phone, name: z.string().trim().max(60).nullable() }).parse(d))
  .handler(async ({ data }) => {
    const clinic = await linkedClinic(data.slug);
    return service.createPatient(clinic.id, { phone: data.phone, name: data.name });
  });

export const getChatFn = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({ slug, phone }).parse(d))
  .handler(async ({ data }) => {
    const clinic = await linkedClinic(data.slug);
    return service.listMessages(clinic.id, data.phone);
  });

export const respondEmergencyFn = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z.object({ slug, booking_id: z.string().uuid(), phone, action: z.enum(["MOVE", "CANCEL"]) }).parse(d),
  )
  .handler(async ({ data }) => {
    const clinic = await linkedClinic(data.slug);
    return service.respondToEmergency(clinic.id, { booking_id: data.booking_id, phone: data.phone, action: data.action });
  });

export const getAiStatusFn = createServerFn({ method: "GET" }).handler(() => {
  const { configured, model } = aiConfig();
  return { configured, model };
});

/** Stores the patient's message, runs the Gemini tool loop and stores the reply. */
export const sendChatFn = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z.object({ slug, phone, text: z.string().trim().min(1).max(1000), retry: z.boolean() }).parse(d),
  )
  .handler(async ({ data }) => {
    if (!aiConfig().configured) {
      return { ok: false as const, error: "NO_KEY" as const, message: "The Gemini API key has not been added yet." };
    }
    const clinic = await linkedClinic(data.slug);
    if (!data.retry) await service.addMessage(clinic.id, data.phone, "PATIENT", data.text);
    const reply = await runAssistant(clinic.id, data.phone);
    if (reply.ok) await service.addMessage(clinic.id, data.phone, "AI", reply.text);
    return reply;
  });
