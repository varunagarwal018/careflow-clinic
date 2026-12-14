import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { saveScheduleFn } from "@/lib/clinic.functions";
import { scheduleQuery, useClinicMutation } from "@/lib/clinic/queries";
import { DAY_NAMES, toMin, type Shift, type WeeklyDay } from "@/lib/clinic/slots";
import { cn } from "@/lib/utils";

type Duration = 30 | 60 | 90;
type Window = 0 | 3 | 7 | 14;
type Form = { name: string; doctorName: string; duration: Duration; max: number; window: Window; weekly: WeeklyDay[] };

const DURATIONS: Duration[] = [30, 60, 90];
const WINDOWS: { value: Window; label: string }[] = [
  { value: 0, label: "Same-day only" },
  { value: 3, label: "Up to 3 days ahead" },
  { value: 7, label: "Up to 7 days ahead" },
  { value: 14, label: "Up to 14 days ahead" },
];
// Monday first, as a clinic week reads.
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export function withBothShifts(shifts: Shift[]): Shift[] {
  const find = (label: string, start: string, end: string): Shift =>
    shifts.find((s) => s.label === label) ?? { label, start, end, enabled: false };
  return [find("Morning", "10:00", "13:00"), find("Evening", "17:00", "20:00")];
}

function validate(form: Form): string | null {
  if (form.name.trim().length < 2) return "Enter the clinic name.";
  if (form.doctorName.trim().length < 2) return "Enter the doctor's name.";
  if (!Number.isInteger(form.max) || form.max < 1 || form.max > 10) return "Max patients per slot must be between 1 and 10.";
  for (const day of form.weekly) {
    if (!day.is_open) continue;
    const name = DAY_NAMES[day.day_of_week] ?? "A day";
    const active = day.shifts.filter((s) => s.enabled);
    if (active.length === 0) return `${name} is open but has no shift switched on.`;
    for (const s of active) {
      if (!s.start || !s.end || toMin(s.end) <= toMin(s.start)) return `${name}: the ${s.label.toLowerCase()} shift must end after it starts.`;
      if (toMin(s.end) - toMin(s.start) < form.duration) return `${name}: the ${s.label.toLowerCase()} shift is shorter than one ${form.duration}-minute slot.`;
    }
    const [morning, evening] = day.shifts;
    if (morning?.enabled && evening?.enabled && toMin(evening.start) < toMin(morning.end)) {
      return `${name}: the evening shift starts before the morning shift ends.`;
    }
  }
  return null;
}

export function ScheduleTab() {
  const { data } = useQuery(scheduleQuery());
  const save = useClinicMutation(saveScheduleFn);
  const [form, setForm] = useState<Form | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!data || dirty) return;
    setForm({
      name: data.settings.name,
      doctorName: data.settings.doctor_name,
      duration: (DURATIONS.find((d) => d === data.settings.slot_duration_mins) ?? 30) as Duration,
      max: data.settings.max_patients_per_slot,
      window: (WINDOWS.find((w) => w.value === data.settings.booking_window_days)?.value ?? 7) as Window,
      weekly: DAY_ORDER.map((d) => {
        const day = data.weekly.find((w) => w.day_of_week === d);
        return { day_of_week: d, is_open: day?.is_open ?? false, shifts: withBothShifts(day?.shifts ?? []) };
      }),
    });
  }, [data, dirty]);

  if (!form) {
    return (
      <div className="grid gap-3">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  const update = (patch: Partial<Form>) => {
    setDirty(true);
    setForm((prev) => (prev ? { ...prev, ...patch } : prev));
  };
  const updateDay = (dow: number, patch: Partial<WeeklyDay>) =>
    update({ weekly: form.weekly.map((d) => (d.day_of_week === dow ? { ...d, ...patch } : d)) });
  const updateShift = (dow: number, index: number, patch: Partial<Shift>) =>
    update({
      weekly: form.weekly.map((d) =>
        d.day_of_week === dow ? { ...d, shifts: d.shifts.map((s, i) => (i === index ? { ...s, ...patch } : s)) } : d,
      ),
    });

  async function submit() {
    if (!form) return;
    const problem = validate(form);
    if (problem) {
      toast.error(problem);
      return;
    }
    try {
      const result = await save.mutateAsync({
        name: form.name.trim(),
        doctor_name: form.doctorName.trim(),
        slot_duration_mins: form.duration,
        max_patients_per_slot: form.max,
        booking_window_days: form.window,
        weekly: form.weekly,
      });
      setDirty(false);
      if (result.overfullSlots > 0) {
        toast.warning(
          `Schedule saved. ${result.overfullSlots} upcoming ${result.overfullSlots === 1 ? "slot holds" : "slots hold"} more patients than the new limit — those bookings stay, and the slots take no new ones.`,
        );
      } else {
        toast.success("Schedule saved. The assistant now offers slots from these rules.");
      }
    } catch {
      toast.error("The schedule could not be saved. Check the times and try again.");
    }
  }

  return (
    <div className="grid gap-4">
      <section className="grid gap-4 rounded-xl border border-border bg-card p-4 shadow-soft sm:grid-cols-2">
        <div className="grid content-start gap-1.5">
          <Label htmlFor="clinic-name">Clinic name</Label>
          <Input id="clinic-name" value={form.name} maxLength={80} onChange={(e) => update({ name: e.target.value })} />
        </div>
        <div className="grid content-start gap-1.5">
          <Label htmlFor="doctor-name">Doctor name</Label>
          <Input
            id="doctor-name"
            value={form.doctorName}
            maxLength={80}
            onChange={(e) => update({ doctorName: e.target.value })}
          />
        </div>
      </section>
      <section className="grid gap-4 rounded-xl border border-border bg-card p-4 shadow-soft sm:grid-cols-3">
        <div className="grid content-start gap-1.5">
          <Label id="duration-label">Slot duration</Label>
          <div className="flex gap-1.5" role="group" aria-labelledby="duration-label">
            {DURATIONS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={form.duration === d}
                onClick={() => update({ duration: d })}
                className={cn(
                  "flex-1 rounded-md border px-2 py-2 text-sm font-medium transition-colors",
                  form.duration === d
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:border-ring",
                )}
              >
                {d} min
              </button>
            ))}
          </div>
        </div>
        <div className="grid content-start gap-1.5">
          <Label htmlFor="max-patients">Max patients per slot</Label>
          <Input
            id="max-patients"
            type="number"
            min={1}
            max={10}
            value={Number.isNaN(form.max) ? "" : form.max}
            onChange={(e) => update({ max: e.target.value === "" ? Number.NaN : Number(e.target.value) })}
          />
        </div>
        <div className="grid content-start gap-1.5">
          <Label htmlFor="booking-window">Booking window</Label>
          <Select value={String(form.window)} onValueChange={(v) => update({ window: Number(v) as Window })}>
            <SelectTrigger id="booking-window">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WINDOWS.map((w) => (
                <SelectItem key={w.value} value={String(w.value)}>
                  {w.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card shadow-soft">
        <div className="border-b border-border px-4 py-3">
          <h3 className="text-sm font-semibold">Weekly schedule</h3>
          <p className="text-xs text-muted-foreground">Switch days on or off and set the morning and evening hours.</p>
        </div>
        <ul className="divide-y divide-border">
          {form.weekly.map((day) => {
            const name = DAY_NAMES[day.day_of_week] ?? "";
            return (
              <li key={day.day_of_week} className="grid gap-3 px-4 py-3 md:grid-cols-[9rem_minmax(0,1fr)] md:items-center">
                <div className="flex items-center gap-2.5">
                  <Switch
                    id={`day-${day.day_of_week}`}
                    checked={day.is_open}
                    onCheckedChange={(checked) => updateDay(day.day_of_week, { is_open: checked })}
                  />
                  <Label htmlFor={`day-${day.day_of_week}`} className="text-sm font-medium">
                    {name}
                  </Label>
                </div>
                {day.is_open ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {day.shifts.map((shift, i) => (
                      <div key={shift.label} className="flex items-center gap-2">
                        <Checkbox
                          id={`shift-${day.day_of_week}-${i}`}
                          checked={shift.enabled}
                          onCheckedChange={(c) => updateShift(day.day_of_week, i, { enabled: c === true })}
                          aria-label={`${name} ${shift.label.toLowerCase()} shift`}
                        />
                        <span className="w-14 shrink-0 text-xs font-medium text-muted-foreground">{shift.label}</span>
                        <Input
                          type="time"
                          step={900}
                          aria-label={`${name} ${shift.label.toLowerCase()} start`}
                          value={shift.start}
                          disabled={!shift.enabled}
                          onChange={(e) => updateShift(day.day_of_week, i, { start: e.target.value })}
                          className="h-8 min-w-0 px-2 text-xs"
                        />
                        <span className="text-xs text-muted-foreground">to</span>
                        <Input
                          type="time"
                          step={900}
                          aria-label={`${name} ${shift.label.toLowerCase()} end`}
                          value={shift.end}
                          disabled={!shift.enabled}
                          onChange={(e) => updateShift(day.day_of_week, i, { end: e.target.value })}
                          className="h-8 min-w-0 px-2 text-xs"
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Closed</p>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <div className="flex items-center justify-end gap-3">
        {dirty && <p className="text-xs text-muted-foreground">You have unsaved changes.</p>}
        <Button onClick={submit} disabled={save.isPending || !dirty}>
          <Save aria-hidden /> {save.isPending ? "Saving…" : "Save schedule"}
        </Button>
      </div>
    </div>
  );
}
