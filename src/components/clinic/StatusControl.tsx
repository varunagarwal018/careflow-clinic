import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BookingStatus } from "@/lib/clinic/slots";
import { cn } from "@/lib/utils";

export const STATUS_OPTIONS: { value: BookingStatus; label: string; active: string }[] = [
  { value: "CONFIRMED", label: "Confirmed", active: "bg-primary text-primary-foreground border-primary" },
  { value: "CHECKED_IN", label: "Checked In", active: "bg-info text-info-foreground border-info" },
  { value: "COMPLETED", label: "Completed", active: "bg-success text-success-foreground border-success" },
  { value: "NO_SHOW", label: "No-Show", active: "bg-warning text-warning-foreground border-warning" },
  { value: "CANCELLED", label: "Cancelled", active: "bg-destructive text-destructive-foreground border-destructive" },
];

/** The five status toggles on a patient row; a dropdown in the narrow doctor view. */
export function StatusControl({
  status,
  onChange,
  disabled,
  compact,
  patientName,
}: {
  status: BookingStatus;
  onChange: (status: BookingStatus) => void;
  disabled?: boolean;
  compact?: boolean;
  patientName: string;
}) {
  if (compact) {
    return (
      <Select
        value={status === "PENDING_RESCHEDULE" ? "" : status}
        onValueChange={(v) => onChange(v as BookingStatus)}
        disabled={disabled ?? false}
      >
        <SelectTrigger className="h-8 w-[9.5rem] text-xs" aria-label={`Status for ${patientName}`}>
          <SelectValue placeholder="Awaiting reply" />
        </SelectTrigger>
        <SelectContent>
          {STATUS_OPTIONS.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label={`Status for ${patientName}`}>
      {STATUS_OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={status === o.value}
          disabled={disabled}
          onClick={() => status !== o.value && onChange(o.value)}
          className={cn(
            "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50",
            status === o.value
              ? o.active
              : "border-border bg-card text-muted-foreground hover:border-ring hover:text-foreground",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
