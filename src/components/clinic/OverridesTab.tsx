import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarOff, Clock, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { deleteOverrideFn, saveOverrideFn } from "@/lib/clinic.functions";
import { dashboardQuery, overridesQuery, useClinicMutation } from "@/lib/clinic/queries";
import { formatDate, formatTime, toMin, type Shift } from "@/lib/clinic/slots";

const DEFAULT_SHIFTS: Shift[] = [
  { label: "Morning", start: "10:00", end: "13:00", enabled: true },
  { label: "Evening", start: "17:00", end: "20:00", enabled: false },
];

export function OverridesTab() {
  const { data: overrides } = useQuery(overridesQuery());
  const { data: dashboard } = useQuery(dashboardQuery(null));
  const save = useClinicMutation(saveOverrideFn);
  const remove = useClinicMutation(deleteOverrideFn);

  const [date, setDate] = useState("");
  const [mode, setMode] = useState<"closed" | "custom">("closed");
  const [shifts, setShifts] = useState<Shift[]>(DEFAULT_SHIFTS);
  const [note, setNote] = useState("");

  const updateShift = (index: number, patch: Partial<Shift>) =>
    setShifts((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));

  async function submit() {
    if (!date) return void toast.error("Pick a date first.");
    if (dashboard && date < dashboard.today) return void toast.error("Pick today or a future date.");
    if (mode === "custom") {
      const active = shifts.filter((s) => s.enabled);
      if (active.length === 0) return void toast.error("Switch on at least one shift, or mark the day closed.");
      if (active.some((s) => !s.start || !s.end || toMin(s.end) <= toMin(s.start))) {
        return void toast.error("Each shift must end after it starts.");
      }
      const [morning, evening] = shifts;
      if (morning?.enabled && evening?.enabled && toMin(evening.start) < toMin(morning.end)) {
        return void toast.error("The evening shift starts before the morning shift ends.");
      }
    }
    try {
      const result = await save.mutateAsync({
        date,
        is_closed: mode === "closed",
        custom_shifts: mode === "custom" ? shifts : null,
        note,
      });
      if (!result.ok) return void toast.error(result.message);
      toast.success(
        result.existingBookings > 0
          ? `Saved. ${result.existingBookings} existing ${result.existingBookings === 1 ? "booking stays" : "bookings stay"} on ${formatDate(date)} — review them in the queue.`
          : `Override saved for ${formatDate(date)}.`,
      );
      setDate("");
      setNote("");
    } catch {
      toast.error("The override could not be saved. Please try again.");
    }
  }

  async function onDelete(id: string) {
    try {
      await remove.mutateAsync({ id });
      toast.success("Override removed. The weekly schedule applies again.");
    } catch {
      toast.error("The override could not be removed.");
    }
  }

  return (
    <div className="grid gap-4">
      <section className="grid gap-4 rounded-xl border border-border bg-card p-4 shadow-soft">
        <div>
          <h3 className="text-sm font-semibold">Single-day override</h3>
          <p className="text-xs text-muted-foreground">Close the clinic on one date, or give that date its own hours.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid content-start gap-1.5">
            <Label htmlFor="override-date">Date</Label>
            <Input
              id="override-date"
              type="date"
              value={date}
              min={dashboard?.today}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="grid content-start gap-1.5">
            <Label htmlFor="override-note">Note (optional)</Label>
            <Input
              id="override-note"
              value={note}
              maxLength={120}
              placeholder="e.g. Doctor on vacation"
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        </div>
        <RadioGroup value={mode} onValueChange={(v) => setMode(v === "custom" ? "custom" : "closed")} className="grid gap-2 sm:grid-cols-2">
          <Label
            htmlFor="override-closed"
            className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-2.5 text-sm has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary-soft"
          >
            <RadioGroupItem id="override-closed" value="closed" />
            <CalendarOff className="size-4 text-muted-foreground" aria-hidden /> Closed / Vacation
          </Label>
          <Label
            htmlFor="override-custom"
            className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-2.5 text-sm has-data-[state=checked]:border-primary has-data-[state=checked]:bg-primary-soft"
          >
            <RadioGroupItem id="override-custom" value="custom" />
            <Clock className="size-4 text-muted-foreground" aria-hidden /> Custom hours
          </Label>
        </RadioGroup>
        {mode === "custom" && (
          <div className="grid gap-2 sm:grid-cols-2">
            {shifts.map((shift, i) => (
              <div key={shift.label} className="flex items-center gap-2">
                <Checkbox
                  checked={shift.enabled}
                  onCheckedChange={(c) => updateShift(i, { enabled: c === true })}
                  aria-label={`Override ${shift.label.toLowerCase()} shift`}
                />
                <span className="w-14 shrink-0 text-xs font-medium text-muted-foreground">{shift.label}</span>
                <Input
                  type="time"
                  step={900}
                  aria-label={`Override ${shift.label.toLowerCase()} start`}
                  value={shift.start}
                  disabled={!shift.enabled}
                  onChange={(e) => updateShift(i, { start: e.target.value })}
                  className="h-8 min-w-0 px-2 text-xs"
                />
                <span className="text-xs text-muted-foreground">to</span>
                <Input
                  type="time"
                  step={900}
                  aria-label={`Override ${shift.label.toLowerCase()} end`}
                  value={shift.end}
                  disabled={!shift.enabled}
                  onChange={(e) => updateShift(i, { end: e.target.value })}
                  className="h-8 min-w-0 px-2 text-xs"
                />
              </div>
            ))}
          </div>
        )}
        <div className="flex justify-end">
          <Button onClick={submit} disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save override"}
          </Button>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card shadow-soft">
        <div className="border-b border-border px-4 py-3">
          <h3 className="text-sm font-semibold">Active overrides</h3>
        </div>
        {!overrides ? (
          <div className="p-4">
            <Skeleton className="h-12 w-full" />
          </div>
        ) : overrides.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            No overrides yet. Every date follows the weekly schedule.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {overrides.map((o) => (
              <li key={o.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{formatDate(o.date)}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {o.is_closed
                      ? "Closed"
                      : (o.custom_shifts ?? [])
                          .filter((s) => s.enabled)
                          .map((s) => `${formatTime(s.start)} – ${formatTime(s.end)}`)
                          .join(", ")}
                    {o.note ? ` · ${o.note}` : ""}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Delete override for ${formatDate(o.date)}`}
                  disabled={remove.isPending}
                  onClick={() => onDelete(o.id)}
                  className="text-muted-foreground hover:text-destructive"
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
