<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- Clinic logic lives in `src/lib/clinic/`: `slots.ts` is pure slot maths (client-safe, unit-tested in `src/test/clinic-slots.test.ts`); `service.server.ts` is the only module that reads or writes clinic tables. Why: the AI tools and the dashboard must share one booking path.
- Capacity and emergency blocks are enforced only in the database functions `clinic_book`, `clinic_move`, `clinic_set_status` and `clinic_trigger_emergency` (per-day advisory lock; they read the max per slot and blocked ranges themselves). Never insert, move or block with a plain table write. Why: walk-ins, AI bookings and an emergency can land at the same instant.
- Emergency blocks are stored as time ranges (`emergency_events.blocked_ranges`) and matched by overlap. Why: a block must survive a change of slot length.
- A schedule or rule change never removes existing bookings; `saveSchedule` reports how many slots are over the new limit. Why: the clinic decides what to do with booked patients.
- Clinic tables have RLS on with no policies; all access is through server functions using the admin client. There is no sign-in: this is an open pitch demo. Why: nothing should be readable straight from the browser.
- The assistant calls Gemini through `@google/genai/web` (fetch build, `apiVersion: "v1beta"`) with the `GEMINI_API_KEY` and optional `GEMINI_MODEL` secrets, not the Lovable AI Gateway. Why: the user chose their own Google AI Studio key; the `/web` entry is the one that runs on the hosting runtime.
- Gemini tools are declared and executed in `src/lib/clinic/tools.server.ts`; the patient phone always comes from the chat session, never from model arguments. Why: a patient must not touch another patient's bookings.
- The chat and dashboard stay in sync by polling queries under the `["clinic"]` key (`src/lib/clinic/queries.ts`); every write goes through `useClinicMutation`, which invalidates that key. Why: no realtime channel is exposed to the browser.
- Dates are `YYYY-MM-DD` and times `HH:MM` strings in the clinic timezone (`clinic_settings.timezone`); "today" is always computed on the server. Why: the demo may be viewed from another timezone.
