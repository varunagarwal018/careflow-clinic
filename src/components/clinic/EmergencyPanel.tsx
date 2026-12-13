import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, CircleDashed, LockOpen, Siren, XCircle } from "lucide-react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { endEmergencyFn, triggerEmergencyFn } from "@/lib/clinic.functions";
import { emergencyQuery, useClinicMutation } from "@/lib/clinic/queries";
import { formatDate, formatTime } from "@/lib/clinic/slots";
import { cn } from "@/lib/utils";

const REASONS = ["Doctor called into an emergency procedure", "Doctor running late", "Doctor unwell"];

const RESPONSE = {
  RESCHEDULED: { label: "Rescheduled", icon: CalendarClock, className: "bg-success-soft text-success" },
  CANCELLED: { label: "Cancelled", icon: XCircle, className: "bg-muted text-muted-foreground" },
  PENDING: { label: "Not yet replied", icon: CircleDashed, className: "bg-warning-soft text-warning" },
} as const;

export function EmergencyPanel() {
  const { data } = useQuery(emergencyQuery());
  const trigger = useClinicMutation(triggerEmergencyFn);
  const end = useClinicMutation(endEmergencyFn);
  const [scope, setScope] = useState<"FULL_DAY" | "SLOTS">("FULL_DAY");
  const [picked, setPicked] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);

  if (!data) {
    return (
      <div className="grid gap-3">
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  const blockable = data.remainingSlots.filter((s) => !s.blocked);
  const targets = scope === "FULL_DAY" ? blockable : blockable.filter((s) => picked.includes(s.start));
  const affected = targets.reduce((sum, s) => sum + s.patients, 0);

  async function fire() {
    setConfirming(false);
    try {
      const result = await trigger.mutateAsync({ scope, slots: targets.map((s) => s.start), reason: reason.trim() });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(
        `${result.blockedSlots} ${result.blockedSlots === 1 ? "slot" : "slots"} blocked · ${result.affected} ${result.affected === 1 ? "patient" : "patients"} alerted on WhatsApp.`,
      );
      setPicked([]);
      setReason("");
    } catch {
      toast.error("The emergency shift could not be started. Please try again.");
    }
  }

  async function reopen(id: string) {
    try {
      await end.mutateAsync({ id });
      toast.success("Slots reopened for new bookings.");
    } catch {
      toast.error("The slots could not be reopened.");
    }
  }

  return (
    <div className="grid gap-4">
      <section className="grid gap-4 rounded-xl border border-destructive/30 bg-card p-4 shadow-soft">
        <div className="flex items-start gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-destructive-soft text-destructive">
            <Siren className="size-4.5" aria-hidden />
          </div>
          <div>
            <h3 className="text-sm font-semibold">Emergency shift for today · {formatDate(data.today)}</h3>
            <p className="text-xs text-muted-foreground">
              Blocks new bookings at once and messages every affected patient with options to move or cancel.
            </p>
          </div>
        </div>

        {blockable.length === 0 ? (
          <p className="rounded-lg bg-muted px-3 py-3 text-sm text-muted-foreground">
            There are no remaining open slots today to block.
          </p>
        ) : (
          <>
            <RadioGroup value={scope} onValueChange={(v) => setScope(v === "SLOTS" ? "SLOTS" : "FULL_DAY")} className="grid gap-2 sm:grid-cols-2">
              <Label
                htmlFor="scope-full"
                className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-2.5 text-sm has-data-[state=checked]:border-destructive has-data-[state=checked]:bg-destructive-soft"
              >
                <RadioGroupItem id="scope-full" value="FULL_DAY" /> Full day (all remaining slots)
              </Label>
              <Label
                htmlFor="scope-slots"
                className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-background px-3 py-2.5 text-sm has-data-[state=checked]:border-destructive has-data-[state=checked]:bg-destructive-soft"
              >
                <RadioGroupItem id="scope-slots" value="SLOTS" /> Specific remaining slots
              </Label>
            </RadioGroup>

            {scope === "SLOTS" && (
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {blockable.map((s) => {
                  const checked = picked.includes(s.start);
                  return (
                    <Label
                      key={s.start}
                      htmlFor={`block-${s.start}`}
                      className={cn(
                        "flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-xs",
                        checked ? "border-destructive bg-destructive-soft" : "border-border bg-background",
                      )}
                    >
                      <Checkbox
                        id={`block-${s.start}`}
                        checked={checked}
                        onCheckedChange={(c) =>
                          setPicked((prev) => (c === true ? [...prev, s.start] : prev.filter((p) => p !== s.start)))
                        }
                      />
                      <span className="font-mono font-medium">{formatTime(s.start)}</span>
                      <span className="ml-auto text-muted-foreground">
                        {s.patients} {s.patients === 1 ? "patient" : "patients"}
                      </span>
                    </Label>
                  );
                })}
              </div>
            )}

            <div className="grid gap-1.5">
              <Label htmlFor="emergency-reason">Reason (optional)</Label>
              <Input
                id="emergency-reason"
                value={reason}
                maxLength={140}
                placeholder="Shown to patients in the alert"
                onChange={(e) => setReason(e.target.value)}
              />
              <div className="flex flex-wrap gap-1.5">
                {REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setReason(r)}
                    className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-ring hover:text-foreground"
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">
                {targets.length} {targets.length === 1 ? "slot" : "slots"} · {affected} {affected === 1 ? "patient" : "patients"} will be alerted
              </p>
              <Button
                variant="destructive"
                disabled={targets.length === 0 || trigger.isPending}
                onClick={() => setConfirming(true)}
              >
                <Siren aria-hidden /> {trigger.isPending ? "Sending alerts…" : "Trigger Emergency Shift"}
              </Button>
            </div>
          </>
        )}
      </section>

      <section className="grid gap-3">
        <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">Live response tracker</h3>
        {data.events.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
            No emergency shift today. Patient replies will appear here as they come in.
          </p>
        ) : (
          data.events.map((event) => (
            <article key={event.id} className="rounded-xl border border-border bg-card shadow-soft" data-testid="emergency-event">
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">
                    {event.scope === "FULL_DAY" ? "Full day" : event.blocked_slots.map(formatTime).join(", ")}
                    {!event.is_active && <span className="ml-2 text-xs font-normal text-muted-foreground">· slots reopened</span>}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{event.reason || "No reason given"}</p>
                </div>
                {event.is_active && (
                  <Button variant="outline" size="sm" disabled={end.isPending} onClick={() => reopen(event.id)}>
                    <LockOpen aria-hidden /> Reopen slots
                  </Button>
                )}
              </header>
              <div className="grid grid-cols-3 divide-x divide-border border-b border-border text-center">
                {(
                  [
                    ["Rescheduled", event.counts.rescheduled, "text-success"],
                    ["Cancelled", event.counts.cancelled, "text-muted-foreground"],
                    ["Not yet replied", event.counts.pending, "text-warning"],
                  ] as const
                ).map(([label, value, tone]) => (
                  <div key={label} className="px-2 py-2.5">
                    <p className={cn("text-xl leading-none font-bold tabular-nums", tone)}>{value}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">{label}</p>
                  </div>
                ))}
              </div>
              {event.patients.length === 0 ? (
                <p className="px-4 py-4 text-sm text-muted-foreground">No patients were booked in these slots.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {event.patients.map((p) => {
                    const meta = RESPONSE[p.response];
                    return (
                      <li key={p.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">
                            {p.patient_name} <span className="font-mono text-[11px] text-muted-foreground">{p.token_code}</span>
                          </p>
                          <p className="truncate text-xs text-muted-foreground">
                            {p.response === "RESCHEDULED"
                              ? `Now ${formatDate(p.date)}, ${formatTime(p.slot_start_time)}`
                              : `Was ${formatTime(p.slot_start_time)} today`}{" "}
                            · {p.patient_phone}
                          </p>
                        </div>
                        <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium", meta.className)}>
                          <meta.icon className="size-3" aria-hidden /> {meta.label}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </article>
          ))
        )}
      </section>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Trigger the emergency shift?</AlertDialogTitle>
            <AlertDialogDescription>
              {targets.length} {targets.length === 1 ? "slot" : "slots"} will stop taking bookings and {affected}{" "}
              {affected === 1 ? "patient" : "patients"} will get a WhatsApp alert right away.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back</AlertDialogCancel>
            <AlertDialogAction onClick={fire} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Yes, alert patients
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
