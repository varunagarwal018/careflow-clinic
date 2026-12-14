// The six tools Gemini may call, and the one place they are executed.
// The patient's phone always comes from the chat session, never from the model.
import type { FunctionDeclaration } from "@google/genai/web";

import {
  bookAppointment,
  cancelAppointment,
  getAvailableSlots,
  getClinicInfo,
  getPatientBookings,
  rescheduleAppointment,
} from "./service.server";

export const toolDeclarations: FunctionDeclaration[] = [
  {
    name: "get_clinic_info",
    description:
      "Returns the clinic name, doctor name, weekly working hours, slot length and the booking window rules.",
    parametersJsonSchema: { type: "object", properties: {} },
  },
  {
    name: "get_available_slots",
    description:
      "Returns the open appointment slots for one date, with the places left in each. This is the only source of truth for availability: it already accounts for the weekly schedule, single-day closures and custom hours, emergency blocks, the booking window and how full each slot is.",
    parametersJsonSchema: {
      type: "object",
      properties: { date: { type: "string", description: "The date to check, in YYYY-MM-DD format." } },
      required: ["date"],
    },
  },
  {
    name: "book_appointment",
    description:
      "Books a patient into a slot. If the slot is full it returns an error with the next 2 available overflow slots to offer instead. On success it returns the booking confirmation ID.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        patient_name: { type: "string", description: "The patient's full name." },
        patient_phone: { type: "string", description: "The patient's WhatsApp phone number." },
        date: { type: "string", description: "Appointment date in YYYY-MM-DD format." },
        slot_start_time: { type: "string", description: "Slot start time in 24-hour HH:MM format, e.g. 17:30." },
      },
      required: ["patient_name", "patient_phone", "date", "slot_start_time"],
    },
  },
  {
    name: "get_patient_bookings",
    description:
      "Lists the upcoming active bookings for a phone number, including any that are waiting to be rescheduled after an emergency.",
    parametersJsonSchema: {
      type: "object",
      properties: { patient_phone: { type: "string", description: "The patient's WhatsApp phone number." } },
      required: ["patient_phone"],
    },
  },
  {
    name: "reschedule_appointment",
    description:
      "Moves an existing booking to a new date and slot after checking the new slot has room, and frees the old slot. If the new slot is full it returns the next 2 available overflow slots.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        booking_id: { type: "string", description: "The booking ID, e.g. CC-1042." },
        new_date: { type: "string", description: "New date in YYYY-MM-DD format." },
        new_slot_start_time: { type: "string", description: "New slot start time in 24-hour HH:MM format." },
      },
      required: ["booking_id", "new_date", "new_slot_start_time"],
    },
  },
  {
    name: "cancel_appointment",
    description: "Cancels a booking and frees its slot.",
    parametersJsonSchema: {
      type: "object",
      properties: { booking_id: { type: "string", description: "The booking ID, e.g. CC-1042." } },
      required: ["booking_id"],
    },
  },
];

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  session: { clinicId: string; phone: string },
): Promise<Record<string, unknown>> {
  switch (name) {
    case "get_clinic_info":
      return getClinicInfo(session.clinicId);
    case "get_available_slots":
      return getAvailableSlots(session.clinicId, str(args["date"]));
    case "book_appointment": {
      const result = await bookAppointment(session.clinicId, {
        patient_name: str(args["patient_name"]),
        patient_phone: session.phone,
        date: str(args["date"]),
        slot_start_time: str(args["slot_start_time"]),
        source: "AI_WHATSAPP",
      });
      if (!result.ok) return { success: false, ...result };
      const b = result.booking;
      return {
        success: true,
        booking_id: b.token_code,
        patient_name: b.patient_name,
        date: b.date,
        slot_start_time: b.slot_start_time,
        slot_end_time: b.slot_end_time,
        status: b.status,
      };
    }
    case "get_patient_bookings": {
      const bookings = await getPatientBookings(session.clinicId, session.phone);
      return {
        patient_phone: session.phone,
        bookings: bookings.map((b) => ({
          booking_id: b.token_code,
          patient_name: b.patient_name,
          date: b.date,
          slot_start_time: b.slot_start_time,
          slot_end_time: b.slot_end_time,
          status: b.status,
          ...(b.status === "PENDING_RESCHEDULE"
            ? { note: "The doctor is unavailable for this slot. It must be rescheduled or cancelled." }
            : {}),
        })),
      };
    }
    case "reschedule_appointment": {
      const result = await rescheduleAppointment(session.clinicId, {
        booking_id: str(args["booking_id"]),
        new_date: str(args["new_date"]),
        new_slot_start_time: str(args["new_slot_start_time"]),
        phone: session.phone,
      });
      if (!result.ok) return { success: false, ...result };
      const b = result.booking;
      return {
        success: true,
        booking_id: b.token_code,
        date: b.date,
        slot_start_time: b.slot_start_time,
        slot_end_time: b.slot_end_time,
        status: b.status,
      };
    }
    case "cancel_appointment": {
      const result = await cancelAppointment(session.clinicId, { booking_id: str(args["booking_id"]), phone: session.phone });
      if (!result.ok) return { success: false, ...result };
      return { success: true, booking_id: result.booking.token_code, status: "CANCELLED" };
    }
    default:
      return { error: "UNKNOWN_TOOL", message: `No tool named ${name}.` };
  }
}
