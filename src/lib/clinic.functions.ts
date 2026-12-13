import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { BOOKING_STATUSES, DATE_RE, TIME_RE, toMin } from "./clinic/slots";
import { aiConfig, runAssistant } from "./clinic/ai.server";
import * as service from "./clinic/service.server";

const date = z.string().regex(DATE_RE);
const time = z.string().regex(TIME_RE);
const phone = z.string().trim().min(6).max(20).regex(/^\+?[0-9][0-9\- ]+$/);
const shift = z
  .object({ label: z.string().min(1).max(20), start: time, end: time, enabled: z.boolean() })
  .refine((s) => !s.enabled || toMin(s.end) > toMin(s.start), "A shift must end after it starts.");

export const getDashboardFn = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({ date: date.nullable() }).parse(d))
  .handler(({ data }) => service.getDashboard(data.date));

export const getScheduleFn = createServerFn({ method: "GET" }).handler(() => service.getSchedule());

export const saveScheduleFn = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z
      .object({
        slot_duration_mins: z.union([z.literal(30), z.literal(60), z.literal(90)]),
        max_patients_per_slot: z.number().int().min(1).max(10),
        booking_window_days: z.union([z.literal(0), z.literal(3), z.literal(7), z.literal(14)]),
        weekly: z
          .array(z.object({ day_of_week: z.number().int().min(0).max(6), is_open: z.boolean(), shifts: z.array(shift).max(2) }))
          .length(7),
      })
      .parse(d),
  )
  .handler(({ data }) => service.saveSchedule(data));

export const listOverridesFn = createServerFn({ method: "GET" }).handler(() => service.listOverrides());

export const saveOverrideFn = createServerFn({ method: "POST" })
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
  .handler(({ data }) => service.saveOverride(data));

export const deleteOverrideFn = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(({ data }) => service.deleteOverride(data.id));

export const addWalkInFn = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z.object({ patient_name: z.string().trim().min(2).max(60), patient_phone: phone, date, slot_start_time: time }).parse(d),
  )
  .handler(({ data }) => service.bookAppointment({ ...data, source: "WALK_IN" }));

export const setStatusFn = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ booking_id: z.string().uuid(), status: z.enum(BOOKING_STATUSES) }).parse(d))
  .handler(({ data }) => service.setBookingStatus(data));

export const getEmergencyFn = createServerFn({ method: "GET" }).handler(() => service.getEmergencyOverview());

export const triggerEmergencyFn = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z.object({ scope: z.enum(["FULL_DAY", "SLOTS"]), slots: z.array(time).max(48), reason: z.string().max(140) }).parse(d),
  )
  .handler(({ data }) => service.triggerEmergency(data));

export const endEmergencyFn = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(({ data }) => service.endEmergency(data.id));

export const respondEmergencyFn = createServerFn({ method: "POST" })
  .inputValidator((d) =>
    z.object({ booking_id: z.string().uuid(), phone, action: z.enum(["MOVE", "CANCEL"]) }).parse(d),
  )
  .handler(({ data }) => service.respondToEmergency(data));

export const listPatientsFn = createServerFn({ method: "GET" }).handler(() => service.listPatients());

export const createPatientFn = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ phone, name: z.string().trim().max(60).nullable() }).parse(d))
  .handler(({ data }) => service.createPatient(data));

export const getChatFn = createServerFn({ method: "GET" })
  .inputValidator((d) => z.object({ phone }).parse(d))
  .handler(({ data }) => service.listMessages(data.phone));

export const getAiStatusFn = createServerFn({ method: "GET" }).handler(() => {
  const { configured, model } = aiConfig();
  return { configured, model };
});

/** Stores the patient's message, runs the Gemini tool loop and stores the reply. */
export const sendChatFn = createServerFn({ method: "POST" })
  .inputValidator((d) => z.object({ phone, text: z.string().trim().min(1).max(1000), retry: z.boolean() }).parse(d))
  .handler(async ({ data }) => {
    if (!aiConfig().configured) {
      return { ok: false as const, error: "NO_KEY" as const, message: "The Gemini API key has not been added yet." };
    }
    if (!data.retry) await service.addMessage(data.phone, "PATIENT", data.text);
    const reply = await runAssistant(data.phone);
    if (reply.ok) await service.addMessage(data.phone, "AI", reply.text);
    return reply;
  });

export const resetDemoFn = createServerFn({ method: "POST" }).handler(() => service.resetDemo());
