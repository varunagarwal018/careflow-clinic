import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarDays,
  CalendarOff,
  ChevronDown,
  DoorOpen,
  MessageCircle,
  Plus,
  UserCheck,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { addWalkInFn, setStatusFn, type getDashboardFn } from "@/lib/clinic.functions";
import { dashboardQuery, useClinicMutation } from "@/lib/clinic/queries";
import { formatDate, formatTime, isSlotOpen, type BookingStatus } from "@/lib/clinic/slots";
import { cn } from "@/lib/utils";

import { StatusControl } from "./StatusControl";

type DashboardData = Awaited<ReturnType<typeof getDashboardFn>>;
type Slot = DashboardData["slots"][number];
type Booking = Slot["bookings"][number];

const PHONE_RE = /^\+?[0-9][0-9\- ]{5,19}$/;

function Kpi({
  label,
  value,
  icon: Icon,
  tone,
  compact,
}: {
  label: string;
  value: number;
  icon: typeof Users;
  tone: string;
  compact: boolean;
}) {
  if (compact) {
    return (
      <div className="rounded-xl border border-border bg-card p-2.5 shadow-soft">
        <div className="flex items-center justify-between gap-2">
          <p className="text-2xl leading-none font-bold tabular-nums">{value}</p>
          <div className={cn("grid size-7 shrink-0 place-items-center rounded-md", tone)}>
            <Icon className="size-3.5" aria-hidden />
          </div>
        </div>
        <p className="mt-1.5 text-[11px] leading-tight text-muted-foreground">{label}</p>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-soft">
      <div className={cn("grid size-9 shrink-0 place-items-center rounded-lg", tone)}>
        <Icon className="size-4.5" aria-hidden />
      </div>
      <div className="min-w-0">
        <p className="text-2xl leading-none font-bold tabular-nums">{value}</p>
        <p className="mt-1 truncate text-xs text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

function PatientRow({ booking, compact }: { booking: Booking; compact: boolean }) {
  const setStatus = useClinicMutation(setStatusFn);
  const inactive = booking.status === "CANCELLED";

  async function change(status: BookingStatus) {
    try {
      const result = await setStatus.mutateAsync({ booking_id: booking.id, status });
      if (!result.ok) toast.error(result.message);
    } catch {
      toast.error("The status could not be updated. Please try again.");
    }
  }

  return (
    <li
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-border bg-background/60 px-3 py-2",
        inactive && "opacity-60",
      )}
      data-testid="patient-row"
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
          <span className={cn("truncate", inactive && "line-through")}>{booking.patient_name}</span>
          <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-secondary-foreground">
            {booking.token_code}
          </span>
          {booking.status === "PENDING_RESCHEDULE" && (
            <Badge className="border-transparent bg-warning-soft text-warning hover:bg-warning-soft">Awaiting reschedule</Badge>
          )}
        </div>
        <p className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">{booking.patient_phone}</span>
          <span className="inline-flex items-center gap-1">
            {booking.source === "AI_WHATSAPP" ? (
              <>
                <MessageCircle className="size-3 text-wa-accent" aria-hidden /> WhatsApp AI
              </>
            ) : (
              <>
                <DoorOpen className="size-3" aria-hidden /> Walk-in
              </>
            )}
          </span>
        </p>
      </div>
      <StatusControl
        status={booking.status}
        onChange={change}
        disabled={setStatus.isPending}
        compact={compact}
        patientName={booking.patient_name}
      />
    </li>
  );
}

function SlotCard({ slot, compact, open, onToggle }: { slot: Slot; compact: boolean; open: boolean; onToggle: () => void }) {
  const pct = Math.min(100, Math.round((slot.bookedCount / slot.capacity) * 100));
  const full = slot.remaining === 0;
  return (
    <div
      className={cn(
        "rounded-xl border bg-card shadow-soft",
        slot.blocked ? "border-destructive/40" : "border-border",
        slot.past && "opacity-75",
      )}
      data-testid={`slot-${slot.start}`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-left"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-mono text-sm font-semibold tabular-nums">
            {formatTime(slot.start)} – {formatTime(slot.end)}
          </span>
          {slot.blocked && (
            <Badge className="border-transparent bg-destructive-soft text-destructive hover:bg-destructive-soft">Blocked</Badge>
          )}
          {!slot.blocked && slot.past && <Badge variant="secondary">Ended</Badge>}
          {!slot.blocked && !slot.past && full && (
            <Badge className="border-transparent bg-warning-soft text-warning hover:bg-warning-soft">Full</Badge>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <div className="w-24 sm:w-32">
            <p className="text-right text-xs font-medium tabular-nums">
              {slot.bookedCount} / {slot.capacity} Booked
            </p>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
              <div
                className={cn("h-full rounded-full transition-all", full ? "bg-warning" : "bg-primary")}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
          <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        </div>
      </button>
      {open && (
        <div className="border-t border-border px-3 py-2.5">
          {slot.bookings.length === 0 ? (
            <p className="text-xs text-muted-foreground">No patients in this slot yet.</p>
          ) : (
            <ul className="grid gap-2">
              {slot.bookings.map((b) => (
                <PatientRow key={b.id} booking={b} compact={compact} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function WalkInDialog({ open, onOpenChange, data }: { open: boolean; onOpenChange: (open: boolean) => void; data: DashboardData }) {
  const addWalkIn = useClinicMutation(addWalkInFn);
  const openSlots = useMemo(() => data.slots.filter(isSlotOpen), [data.slots]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("+91-");
  const [slot, setSlot] = useState("");
  const [problem, setProblem] = useState<{ message: string; overflow: { date: string; start_time: string; spots_left: number }[] } | null>(null);

  useEffect(() => {
    if (open) {
      setName("");
      setPhone("+91-");
      setProblem(null);
      setSlot(openSlots[0]?.start ?? "");
    }
    // Reset only when the dialog opens, not on every live refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function submit() {
    setProblem(null);
    if (name.trim().length < 2) return setProblem({ message: "Enter the patient's name.", overflow: [] });
    if (!PHONE_RE.test(phone.trim())) return setProblem({ message: "Enter a valid phone number, e.g. +91-9812345678.", overflow: [] });
    if (!slot) return setProblem({ message: "Choose a slot.", overflow: [] });
    try {
      const result = await addWalkIn.mutateAsync({
        patient_name: name.trim(),
        patient_phone: phone.trim(),
        date: data.date,
        slot_start_time: slot,
      });
      if (result.ok) {
        toast.success(`${result.booking.patient_name} added at ${formatTime(result.booking.slot_start_time)} · ${result.booking.token_code}`);
        onOpenChange(false);
      } else {
        setProblem({ message: result.message, overflow: result.overflow_slots ?? [] });
      }
    } catch {
      setProblem({ message: "The walk-in could not be saved. Please try again.", overflow: [] });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add walk-in</DialogTitle>
          <DialogDescription>
            Books straight into {formatDate(data.date)} with the same capacity check the WhatsApp assistant uses.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="walkin-name">Patient name</Label>
            <Input id="walkin-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="walkin-phone">Phone</Label>
            <Input id="walkin-phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="walkin-slot">Slot</Label>
            {openSlots.length === 0 ? (
              <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">No open slots are left on this date.</p>
            ) : (
              <Select value={slot} onValueChange={setSlot}>
                <SelectTrigger id="walkin-slot">
                  <SelectValue placeholder="Choose a slot" />
                </SelectTrigger>
                <SelectContent>
                  {openSlots.map((s) => (
                    <SelectItem key={s.start} value={s.start}>
                      {formatTime(s.start)} – {formatTime(s.end)} · {s.remaining} {s.remaining === 1 ? "spot" : "spots"} left
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {problem && (
            <div className="rounded-md bg-destructive-soft px-3 py-2 text-sm" role="alert">
              <p className="font-medium text-destructive">{problem.message}</p>
              {problem.overflow.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">Next available:</span>
                  {problem.overflow.map((o) =>
                    o.date === data.date ? (
                      <Button
                        key={`${o.date}-${o.start_time}`}
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => {
                          setSlot(o.start_time);
                          setProblem(null);
                        }}
                      >
                        {formatTime(o.start_time)}
                      </Button>
                    ) : (
                      <span key={`${o.date}-${o.start_time}`} className="rounded-md border border-border bg-card px-2 py-1">
                        {formatDate(o.date)}, {formatTime(o.start_time)}
                      </span>
                    ),
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={submit} disabled={addWalkIn.isPending || openSlots.length === 0}>
            {addWalkIn.isPending ? "Booking…" : "Book walk-in"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function QueueTab({ compact = false }: { compact?: boolean }) {
  const [date, setDate] = useState<string | null>(null);
  const { data, isError } = useQuery({ ...dashboardQuery(date), placeholderData: keepPreviousData });
  const [walkInOpen, setWalkInOpen] = useState(false);
  // Slots the user has opened or closed by hand; the rest open when they hold patients.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});

  if (!data) {
    return isError ? (
      <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
        The queue could not be loaded. It will retry automatically.
      </p>
    ) : (
      <div className="grid gap-3">
        <Skeleton className="h-10 w-full" />
        <div className="grid grid-cols-3 gap-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const shifts = [...new Set(data.slots.map((s) => s.shift))];

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <CalendarDays className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="date"
            aria-label="Queue date"
            value={data.date}
            onChange={(e) => {
              setToggled({});
              setDate(e.target.value && e.target.value !== data.today ? e.target.value : null);
            }}
            className="h-9 w-[11rem] bg-card pl-8 text-sm"
          />
        </div>
        {!data.isToday && (
          <Button variant="outline" size="sm" className="h-9" onClick={() => setDate(null)}>
            Back to today
          </Button>
        )}
        <p className="text-sm font-medium text-muted-foreground">
          {data.isToday ? "Today · " : ""}
          {formatDate(data.date)}
        </p>
        <Button size="sm" className="ml-auto h-9" onClick={() => setWalkInOpen(true)} disabled={!data.isOpen}>
          <Plus aria-hidden /> Add Walk-In
        </Button>
      </div>

      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Kpi compact={compact} label="Total Booked" value={data.kpis.totalBooked} icon={Users} tone="bg-primary-soft text-primary" />
        <Kpi compact={compact} label="Checked In" value={data.kpis.checkedIn} icon={UserCheck} tone="bg-info-soft text-info" />
        <Kpi compact={compact} label="Open Spots Left" value={data.kpis.openSpots} icon={DoorOpen} tone="bg-success-soft text-success" />
      </div>

      {data.emergencyActive && (
        <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive-soft px-3 py-2.5 text-sm" role="status">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <p>
            <span className="font-semibold text-destructive">Emergency shift active.</span> Blocked slots take no new bookings
            {data.kpis.pendingReschedule > 0
              ? ` · ${data.kpis.pendingReschedule} ${data.kpis.pendingReschedule === 1 ? "patient is" : "patients are"} yet to reply.`
              : "."}
          </p>
        </div>
      )}

      {!data.isOpen ? (
        <div className="grid place-items-center gap-2 rounded-xl border border-dashed border-border bg-card px-6 py-12 text-center">
          <CalendarOff className="size-8 text-muted-foreground" aria-hidden />
          <p className="font-semibold">Clinic closed on {formatDate(data.date)}</p>
          <p className="text-sm text-muted-foreground">{data.closedReason ?? "No working hours are set for this date."}</p>
        </div>
      ) : (
        shifts.map((shift) => (
          <section key={shift} className="grid gap-2">
            <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">{shift}</h3>
            {data.slots
              .filter((s) => s.shift === shift)
              .map((slot) => (
                <SlotCard
                  key={slot.start}
                  slot={slot}
                  compact={compact}
                  open={toggled[slot.start] ?? slot.bookings.length > 0}
                  onToggle={() =>
                    setToggled((prev) => ({ ...prev, [slot.start]: !(prev[slot.start] ?? slot.bookings.length > 0) }))
                  }
                />
              ))}
          </section>
        ))
      )}

      {data.unslotted.length > 0 && (
        <section className="grid gap-2">
          <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
            Bookings outside the current hours
          </h3>
          <ul className="grid gap-2 rounded-xl border border-border bg-card p-3 shadow-soft">
            {data.unslotted.map((b) => (
              <div key={b.id} className="grid gap-1">
                <p className="font-mono text-xs text-muted-foreground">
                  {formatTime(b.slot_start_time)} – {formatTime(b.slot_end_time)}
                </p>
                <PatientRow booking={b} compact={compact} />
              </div>
            ))}
          </ul>
        </section>
      )}

      <WalkInDialog open={walkInOpen} onOpenChange={setWalkInOpen} data={data} />
    </div>
  );
}
