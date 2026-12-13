# CareFlow Clinic

Build a full-stack showcase MVP for an AI-Automated Clinic Appointment Booking System.

### 1. Purpose & Demo Layout
This is a live demo app to pitch to clinic doctors. Create a responsive web application with three view modes selectable from a top navigation bar:
1. **Split-Screen Demo Mode (Default on Desktop):** Left panel (40% width) shows a realistic **WhatsApp-style Patient Chat UI**; Right panel (60% width) shows the **Doctor & Receptionist Dashboard**. Changes in the chat must update the dashboard in real time (and vice versa) without page reloads.
2. **Patient Mobile View:** Full-screen WhatsApp chat view.
3. **Doctor Mobile View:** Mobile-optimized view of Today's Queue + the Emergency Shift button.

### 2. Tech Stack & Setup
- **Frontend:** Next.js (App Router) or React + Vite, Tailwind CSS, Lucide icons.
- **Backend:** Next.js API routes or Node.js/Express with a lightweight SQLite database (using Prisma or better-sqlite3) so data persists locally with zero external DB setup.
- **AI Integration:** Official Google GenAI SDK (`@google/genai`) using Gemini API with Function Calling (Tools).
- **Environment Variables (`.env.local`):**
  - `GEMINI_API_KEY=`
  - `GEMINI_MODEL=` (default to a configurable string so I can plug in my free-tier Gemini Flash model ID from Google AI Studio).
- **Seed Data:** Pre-populate the database on first run with a realistic clinic ("City Care Clinic - Dr. Sharma"), active Morning (10:00–13:00) and Evening (17:00–20:00) schedules, 30-minute slots, max 3 patients per slot, and 4 sample bookings for today so the dashboard looks populated immediately.

### 3. Patient Chat Interface (WhatsApp Simulator)
- Style it cleanly like WhatsApp (clinic header with "Online" badge, green outgoing bubbles, white incoming bubbles, timestamps, typing indicator).
- Include a small "Active Patient Switcher" dropdown at the top of the chat panel (e.g., Patient A: Rahul +91-9876543210, Patient B: Priya +91-9876500001, or "+ New Patient") so I can simulate multiple patients during a demo.
- Support both **Quick-Reply Action Chips** ("Book Appointment", "Check Timings", "Reschedule", "Cancel") and **Free-Text Natural Language**.
- **Strict AI Behavior via Gemini Function Calling:**
  Define and wire these exact backend tools for Gemini:
  1. `get_clinic_info()`: Returns clinic name, doctor name, working hours, and booking window rules.
  2. `get_available_slots(date)`: Computes open slots for a given date considering weekly schedule, single-day overrides, vacation blocks, slot duration, booking window limits, and remaining capacity (`max_capacity - booked_count`).
  3. `book_appointment(patient_name, patient_phone, date, slot_start_time)`: Atomically checks if `booked_count < max_capacity`. If full, returns an error plus the next 2 available overflow slots. If open, creates the booking and returns a booking confirmation ID.
  4. `get_patient_bookings(patient_phone)`: Lists upcoming active bookings for that phone number.
  5. `reschedule_appointment(booking_id, new_date, new_slot_start_time)`: Validates capacity on the new slot, moves the booking, and frees the old slot.
  6. `cancel_appointment(booking_id)`: Marks the booking as cancelled and frees the slot.
- **System Prompt Rule:** Instruct Gemini to be polite, concise (WhatsApp-length messages), never invent or assume slot availability without calling `get_available_slots`, always collect Patient Name if unknown before booking, and automatically suggest overflow slots if a requested slot is full.

### 4. Doctor & Receptionist Dashboard
Organize the dashboard into 4 clean tabs:

**Tab 1: Today's Queue (Default)**
- Date picker (defaults to Today) + summary KPI cards (Total Booked, Checked In, Open Spots Left).
- Slot-by-slot accordion/card list showing each time slot, a visual capacity indicator (e.g., `2 / 3 Booked` with a progress bar), and the patients inside that slot.
- **"+ Add Walk-In" Button:** Opens a quick modal (Name, Phone, Slot) that books directly into the database using the same capacity check so walk-ins and AI bookings stay in sync.
- **Status Toggles** on each patient row: `Confirmed`, `Checked In`, `Completed`, `No-Show`, `Cancelled`.

**Tab 2: Schedule & Rules**
- Weekly schedule editor (toggle days Mon–Sun on/off, set Morning/Evening start and end times).
- Slot duration selector: `30 min`, `60 min`, or `90 min`.
- Max patients per slot (numeric input, e.g., 1 to 10).
- Booking window selector: `Same-day only`, `Up to 3 days ahead`, `Up to 7 days ahead`, or `Up to 14 days ahead`.
- Saving updates immediately changes what `get_available_slots` returns to the AI.

**Tab 3: Overrides & Vacation**
- **Single-Day Override:** Pick a specific date and either mark it "Closed / Vacation" or set custom start/end hours for just that date.
- Display a list of active overrides with a delete button.

**Tab 4: Emergency Shift (Red Accent Button in Header too)**
- Allows the doctor to trigger an emergency delay/leave for Today (either full day or specific remaining slots) with an optional short reason (e.g., "Doctor called into an emergency procedure").
- When triggered:
  1. Immediately blocks new bookings for those slots.
  2. Marks affected bookings as `PENDING_RESCHEDULE`.
  3. Pushes an automated alert message directly into the affected patients' WhatsApp chat threads with two interactive buttons: **"Move to Next Available Day"** (calls backend to auto-reschedule to the same time slot on the next working day) and **"Cancel Appointment"**.
  4. Shows a live tracker in the dashboard of which patients have rescheduled vs. cancelled vs. not yet replied.

### 5. Database Schema Requirements
Include clean tables/models for:
- `ClinicSettings` (name, doctor_name, slot_duration_mins, max_patients_per_slot, booking_window_days)
- `WeeklySchedule` (day_of_week, is_open, shifts_json)
- `DateOverride` (date, is_closed, custom_shifts_json, note)
- `Booking` (id, token_code, patient_name, patient_phone, date, slot_start_time, slot_end_time, source ['AI_WHATSAPP' | 'WALK_IN'], status ['CONFIRMED' | 'CHECKED_IN' | 'COMPLETED' | 'NO_SHOW' | 'CANCELLED' | 'PENDING_RESCHEDULE'], created_at)
- `ChatMessage` (id, patient_phone, sender ['PATIENT' | 'AI' | 'SYSTEM_EMERGENCY'], text, metadata_json, created_at)

### 6. Execution Steps
1. Scaffold the project, database schema, and seed script first.
2. Build the core slot-calculation and atomic booking service layer with proper concurrency checks.
3. Wire up the Gemini API route with tool/function calling.
4. Build the Split-Screen UI, Doctor Dashboard tabs, and WhatsApp Simulator with live polling or Server-Sent Events (SSE) so both sides stay synchronized.
5. Verify that booking via chat, adding a walk-in, hitting a slot cap (overflow), and triggering an Emergency Shift all work end-to-end.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/e065f586-fe47-5a06-aa49-10ca8c91a17c).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
