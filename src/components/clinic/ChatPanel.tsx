import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarClock,
  CalendarPlus,
  CalendarX,
  CheckCheck,
  Clock,
  Plus,
  RotateCcw,
  SendHorizontal,
  Stethoscope,
  UserRound,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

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
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { createPatientFn, respondEmergencyFn, sendChatFn } from "@/lib/clinic.functions";
import { aiStatusQuery, chatQuery, useClinicMutation } from "@/lib/clinic/queries";
import { cn } from "@/lib/utils";

type Patient = { phone: string; name: string | null };

const QUICK_REPLIES = [
  { label: "Book Appointment", text: "I'd like to book an appointment", icon: CalendarPlus },
  { label: "Check Timings", text: "What are the clinic timings?", icon: Clock },
  { label: "Reschedule", text: "I want to reschedule my appointment", icon: CalendarClock },
  { label: "Cancel", text: "I want to cancel my appointment", icon: CalendarX },
] as const;

const NEW_PATIENT = "__new__";
const PHONE_RE = /^\+?[0-9][0-9\- ]{5,19}$/;

function timeLabel(iso: string, timezone: string) {
  return new Intl.DateTimeFormat("en-IN", { timeZone: timezone, hour: "numeric", minute: "2-digit", hour12: true })
    .format(new Date(iso))
    .toUpperCase();
}

/** WhatsApp-style *bold* and line breaks; an unpaired asterisk is dropped rather than shown. */
function RichText({ text }: { text: string }) {
  const parts = text.split(/(\*[^*\n]+\*)/g);
  return (
    <span className="whitespace-pre-wrap break-words">
      {parts.map((part, i) =>
        part.length > 2 && part.startsWith("*") && part.endsWith("*") ? (
          <strong key={i} className="font-semibold">
            {part.slice(1, -1)}
          </strong>
        ) : (
          <span key={i}>{part.replaceAll("*", "")}</span>
        ),
      )}
    </span>
  );
}

function Bubble({
  side,
  time,
  children,
  tone = "plain",
  pending = false,
}: {
  side: "in" | "out";
  time: string;
  children: ReactNode;
  tone?: "plain" | "alert";
  pending?: boolean;
}) {
  return (
    <div className={cn("flex", side === "out" ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "relative max-w-[85%] rounded-lg px-2.5 pt-1.5 pb-1 text-[13.5px] leading-snug text-wa-ink shadow-xs",
          side === "out" ? "rounded-tr-none bg-wa-out" : "rounded-tl-none bg-wa-in",
          tone === "alert" && "border-l-4 border-destructive",
          pending && "opacity-70",
        )}
      >
        {children}
        <div className="mt-0.5 flex items-center justify-end gap-1 text-[10.5px] text-wa-meta">
          <span>{time}</span>
          {side === "out" && <CheckCheck className={cn("size-3.5", pending ? "text-wa-meta" : "text-wa-tick")} aria-hidden />}
        </div>
      </div>
    </div>
  );
}

export function ChatPanel({
  phone,
  patients,
  onPhoneChange,
  clinicName,
  doctorName,
  timezone,
  className,
}: {
  phone: string;
  patients: Patient[];
  onPhoneChange: (phone: string) => void;
  clinicName: string;
  doctorName: string;
  timezone: string;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const { data: messages = [], isPending: loadingMessages } = useQuery(chatQuery(phone));
  const { data: aiStatus } = useQuery(aiStatusQuery());
  const send = useClinicMutation(sendChatFn);
  const respond = useClinicMutation(respondEmergencyFn);
  const createPatient = useClinicMutation(createPatientFn);

  const [draft, setDraft] = useState("");
  const [typingFor, setTypingFor] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ phone: string; text: string; message: string; stored: boolean } | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("+91-");
  const scrollRef = useRef<HTMLDivElement>(null);

  const patient = patients.find((p) => p.phone === phone);
  const isTyping = typingFor === phone;
  const visibleFailure = failure?.phone === phone ? failure : null;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, isTyping, phone, visibleFailure]);

  const key = useMemo(() => chatQuery(phone).queryKey, [phone]);

  async function sendMessage(text: string, retry = false) {
    const trimmed = text.trim();
    if (!trimmed || typingFor) return;
    const target = phone;
    setFailure(null);
    setDraft("");
    setTypingFor(target);
    if (!retry) {
      queryClient.setQueryData(key, (old) => [
        ...(old ?? []),
        {
          id: `pending-${Date.now()}`,
          patient_phone: target,
          sender: "PATIENT" as const,
          text: trimmed,
          metadata: { pending: true },
          created_at: new Date().toISOString(),
        },
      ]);
    }
    try {
      const result = await send.mutateAsync({ phone: target, text: trimmed, retry });
      if (!result.ok) {
        setFailure({ phone: target, text: trimmed, message: result.message, stored: result.error !== "NO_KEY" });
      }
    } catch {
      setFailure({ phone: target, text: trimmed, message: "The message could not be sent. Check your connection.", stored: false });
    } finally {
      setTypingFor(null);
    }
  }

  async function respondToAlert(bookingId: string, action: "MOVE" | "CANCEL") {
    try {
      const result = await respond.mutateAsync({ booking_id: bookingId, phone, action });
      if (!result.ok) toast.error(result.message);
    } catch {
      toast.error("That did not go through. Please try again.");
    }
  }

  async function addPatient() {
    const cleaned = newPhone.trim();
    if (!PHONE_RE.test(cleaned)) {
      toast.error("Enter a valid phone number, e.g. +91-9812345678.");
      return;
    }
    try {
      const result = await createPatient.mutateAsync({ phone: cleaned, name: newName.trim() || null });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      onPhoneChange(result.phone);
      setNewOpen(false);
      setNewName("");
      setNewPhone("+91-");
    } catch {
      toast.error("The patient could not be added. Please try again.");
    }
  }

  return (
    <section className={cn("flex h-full min-h-0 flex-col bg-wa-wallpaper", className)} aria-label="Patient WhatsApp chat">
      {/* Demo control: which patient's phone are we holding? */}
      <div className="flex items-center gap-2 border-b border-border bg-card px-3 py-2">
        <UserRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <Label htmlFor="active-patient" className="shrink-0 text-xs font-medium text-muted-foreground">
          Active patient
        </Label>
        <Select
          value={phone}
          onValueChange={(value) => (value === NEW_PATIENT ? setNewOpen(true) : onPhoneChange(value))}
        >
          <SelectTrigger id="active-patient" className="h-8 min-w-0 flex-1 text-xs">
            <SelectValue placeholder="Choose a patient" />
          </SelectTrigger>
          <SelectContent>
            {patients.map((p) => (
              <SelectItem key={p.phone} value={p.phone}>
                {p.name ?? "New patient"} · {p.phone}
              </SelectItem>
            ))}
            <SelectSeparator />
            <SelectItem value={NEW_PATIENT}>
              <span className="inline-flex items-center gap-1.5 font-medium text-primary">
                <Plus className="size-3.5" aria-hidden /> New Patient
              </span>
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* WhatsApp header */}
      <header className="flex items-center gap-3 bg-wa-header px-3 py-2.5 text-wa-header-foreground">
        <div className="grid size-10 shrink-0 place-items-center rounded-full bg-wa-header-foreground/15">
          <Stethoscope className="size-5" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] leading-tight font-semibold">{clinicName}</h2>
          <p className="flex items-center gap-1.5 text-xs text-wa-header-foreground/80">
            <span className="size-2 rounded-full bg-wa-accent" aria-hidden />
            {isTyping ? "typing…" : "Online"}
            <span className="truncate">· {doctorName}</span>
          </p>
        </div>
      </header>

      {/* Messages */}
      <div ref={scrollRef} className="wa-wallpaper min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-3" data-testid="chat-messages">
        <div className="flex justify-center pb-1">
          <span className="rounded-md bg-wa-in/90 px-2.5 py-1 text-[11px] font-medium text-wa-meta shadow-xs">
            Chatting as {patient?.name ?? "New patient"} · {phone}
          </span>
        </div>

        {aiStatus && !aiStatus.configured && (
          <div className="mx-auto max-w-sm rounded-lg bg-warning-soft px-3 py-2 text-center text-xs text-foreground">
            The AI assistant is not connected yet. Add the <span className="font-mono">GEMINI_API_KEY</span> secret to turn on replies.
          </div>
        )}

        <Bubble side="in" time="">
          <RichText
            text={`Hello${patient?.name ? ` ${patient.name.split(" ")[0]}` : ""}! 👋 Welcome to *${clinicName}*.\nI can book, reschedule or cancel your appointment with ${doctorName}. How can I help?`}
          />
        </Bubble>

        {loadingMessages && <p className="py-2 text-center text-xs text-wa-meta">Loading messages…</p>}

        {messages.map((m) => {
          const time = timeLabel(m.created_at, timezone);
          if (m.sender === "SYSTEM_EMERGENCY") {
            const bookingId = typeof m.metadata["booking_id"] === "string" ? m.metadata["booking_id"] : null;
            const resolution = typeof m.metadata["resolution"] === "string" ? m.metadata["resolution"] : null;
            const detail = typeof m.metadata["resolution_detail"] === "string" ? m.metadata["resolution_detail"] : "";
            return (
              <Bubble key={m.id} side="in" time={time} tone="alert">
                <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-destructive uppercase">
                  <AlertTriangle className="size-3.5" aria-hidden /> Clinic alert
                </p>
                <RichText text={m.text} />
                {resolution ? (
                  <p
                    className={cn(
                      "mt-2 flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium",
                      resolution === "RESCHEDULED" ? "bg-success-soft text-success" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {resolution === "RESCHEDULED" ? (
                      <>
                        <CalendarClock className="size-3.5" aria-hidden /> Moved to {detail}
                      </>
                    ) : (
                      <>
                        <XCircle className="size-3.5" aria-hidden /> Appointment cancelled
                      </>
                    )}
                  </p>
                ) : (
                  bookingId && (
                    <div className="mt-2 grid gap-1.5 border-t border-border pt-2">
                      <Button
                        size="sm"
                        className="h-8 w-full"
                        disabled={respond.isPending}
                        onClick={() => respondToAlert(bookingId, "MOVE")}
                      >
                        <CalendarClock aria-hidden /> Move to Next Available Day
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 w-full text-destructive hover:text-destructive"
                        disabled={respond.isPending}
                        onClick={() => respondToAlert(bookingId, "CANCEL")}
                      >
                        <XCircle aria-hidden /> Cancel Appointment
                      </Button>
                    </div>
                  )
                )}
              </Bubble>
            );
          }
          return (
            <Bubble key={m.id} side={m.sender === "PATIENT" ? "out" : "in"} time={time} pending={m.metadata["pending"] === true}>
              <RichText text={m.text} />
            </Bubble>
          );
        })}

        {isTyping && (
          <div className="flex justify-start" role="status" aria-label="Clinic assistant is typing">
            <div className="flex items-center gap-1 rounded-lg rounded-tl-none bg-wa-in px-3 py-2.5 shadow-xs">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="typing-dot size-1.5 rounded-full bg-wa-meta"
                  style={{ animationDelay: `${i * 0.15}s` }}
                />
              ))}
            </div>
          </div>
        )}

        {visibleFailure && (
          <div className="mx-auto flex max-w-sm flex-col items-center gap-2 rounded-lg bg-destructive-soft px-3 py-2 text-center text-xs text-foreground" role="alert">
            <span>{visibleFailure.message}</span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => sendMessage(visibleFailure.text, visibleFailure.stored)}
            >
              <RotateCcw aria-hidden /> Try again
            </Button>
          </div>
        )}
      </div>

      {/* Quick replies + composer */}
      <div className="border-t border-border bg-card px-2.5 pt-2 pb-2.5">
        <div className="flex flex-wrap gap-1.5 pb-2">
          {QUICK_REPLIES.map((chip) => (
            <button
              key={chip.label}
              type="button"
              disabled={!!typingFor}
              onClick={() => sendMessage(chip.text)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-wa-accent/50 bg-card px-2.5 py-1.5 text-xs font-medium text-wa-header transition-colors hover:bg-primary-soft disabled:opacity-50"
            >
              <chip.icon className="size-3.5" aria-hidden />
              {chip.label}
            </button>
          ))}
        </div>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage(draft);
          }}
        >
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Type a message"
            aria-label="Type a message"
            maxLength={1000}
            className="h-10 rounded-full bg-background px-4"
          />
          <Button
            type="submit"
            size="icon"
            aria-label="Send message"
            disabled={!draft.trim() || !!typingFor}
            className="size-10 shrink-0 rounded-full bg-wa-accent text-wa-header-foreground hover:bg-wa-accent/90"
          >
            <SendHorizontal aria-hidden />
          </Button>
        </form>
      </div>

      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>New patient</DialogTitle>
            <DialogDescription>
              Start a fresh WhatsApp thread. Leave the name empty to show the assistant asking for it.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="new-patient-phone">Phone number</Label>
              <Input id="new-patient-phone" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} inputMode="tel" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="new-patient-name">Name (optional)</Label>
              <Input id="new-patient-name" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>
              Close
            </Button>
            <Button onClick={addPatient} disabled={createPatient.isPending}>
              Start chat
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
