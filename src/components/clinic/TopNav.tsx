import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Columns2, MessageCircle, Plus, RotateCcw, Stethoscope } from "lucide-react";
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
import { resetDemoFn } from "@/lib/clinic.functions";
import { useClinicMutation } from "@/lib/clinic/queries";
import { cn } from "@/lib/utils";

export type ViewMode = "split" | "patient" | "doctor";

const VIEWS: { value: ViewMode; label: string; short: string; icon: typeof Columns2 }[] = [
  { value: "split", label: "Split-Screen Demo", short: "Split", icon: Columns2 },
  { value: "patient", label: "Patient Mobile View", short: "Patient", icon: MessageCircle },
  { value: "doctor", label: "Doctor Mobile View", short: "Doctor", icon: Stethoscope },
];

export function TopNav({ view, onReset }: { view: ViewMode; onReset: () => void }) {
  const reset = useClinicMutation(resetDemoFn);
  const [confirming, setConfirming] = useState(false);

  async function runReset() {
    try {
      await reset.mutateAsync(undefined);
      onReset();
      toast.success("Demo reset: fresh sample bookings for today, chats cleared.");
    } catch {
      toast.error("The demo could not be reset. Please try again.");
    }
  }

  return (
    <header className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 border-b border-border bg-card px-3 py-2 sm:gap-4 sm:px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
          <Plus className="size-5" strokeWidth={3.5} aria-hidden />
        </div>
        <div className="hidden min-w-0 md:block">
          <h1 className="truncate text-sm leading-tight font-bold">City Care Clinic</h1>
          <p className="truncate text-[11px] text-muted-foreground">AI appointment booking · live demo</p>
        </div>
      </div>

      <nav className="flex justify-center" aria-label="View mode">
        <div className="inline-flex rounded-lg bg-secondary p-1">
          {VIEWS.map((v) => (
            <Link
              key={v.value}
              to="/"
              search={{ view: v.value }}
              aria-current={view === v.value ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium sm:px-3",
                view === v.value ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <v.icon className="size-3.5" aria-hidden />
              <span className="lg:hidden">{v.short}</span>
              <span className="hidden lg:inline">{v.label}</span>
            </Link>
          ))}
        </div>
      </nav>

      <Button variant="outline" size="sm" onClick={() => setConfirming(true)} disabled={reset.isPending}>
        <RotateCcw className={cn(reset.isPending && "animate-spin")} aria-hidden />
        <span className="hidden sm:inline">Reset demo</span>
        <span className="sr-only sm:hidden">Reset demo</span>
      </Button>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset the demo?</AlertDialogTitle>
            <AlertDialogDescription>
              This clears every chat, booking, override and emergency, restores the default schedule and adds 4 sample
              bookings for today.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep current data</AlertDialogCancel>
            <AlertDialogAction onClick={runReset}>Reset demo</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </header>
  );
}
