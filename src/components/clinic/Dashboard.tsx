import { useState } from "react";
import { CalendarCog, CalendarOff, ListChecks, Siren } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

import { EmergencyPanel } from "./EmergencyPanel";
import { OverridesTab } from "./OverridesTab";
import { QueueTab } from "./QueueTab";
import { ScheduleTab } from "./ScheduleTab";

function LiveBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success">
      <span className="size-1.5 rounded-full bg-success" aria-hidden /> Live
    </span>
  );
}

function EmergencyButton({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <Button variant="destructive" size="sm" onClick={onClick} className={cn("shrink-0", active && "pulse-ring")}>
      <Siren aria-hidden /> Emergency Shift
    </Button>
  );
}

/** Doctor & receptionist dashboard: four tabs, with the emergency button always in reach. */
export function Dashboard({
  clinicName,
  doctorName,
  emergencyActive,
}: {
  clinicName: string;
  doctorName: string;
  emergencyActive: boolean;
}) {
  const [tab, setTab] = useState("queue");
  return (
    <section className="mx-auto w-full max-w-5xl px-3 py-4 sm:px-5" aria-label="Doctor and receptionist dashboard">
      <header className="mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            Doctor &amp; Receptionist Dashboard <LiveBadge />
          </p>
          <h2 className="truncate text-xl font-bold tracking-tight">
            {clinicName} <span className="font-medium text-muted-foreground">· {doctorName}</span>
          </h2>
        </div>
        <EmergencyButton active={emergencyActive} onClick={() => setTab("emergency")} />
      </header>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4 grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-4">
          <TabsTrigger value="queue" className="gap-1.5 py-2 text-xs sm:text-sm">
            <ListChecks className="size-4" aria-hidden /> Today&apos;s Queue
          </TabsTrigger>
          <TabsTrigger value="schedule" className="gap-1.5 py-2 text-xs sm:text-sm">
            <CalendarCog className="size-4" aria-hidden /> Schedule &amp; Rules
          </TabsTrigger>
          <TabsTrigger value="overrides" className="gap-1.5 py-2 text-xs sm:text-sm">
            <CalendarOff className="size-4 shrink-0" aria-hidden /> Overrides &amp; Vacation
          </TabsTrigger>
          <TabsTrigger
            value="emergency"
            className="gap-1.5 py-2 text-xs text-destructive data-[state=active]:text-destructive sm:text-sm"
          >
            <Siren className="size-4" aria-hidden /> Emergency Shift
          </TabsTrigger>
        </TabsList>
        <TabsContent value="queue">
          <QueueTab />
        </TabsContent>
        <TabsContent value="schedule">
          <ScheduleTab />
        </TabsContent>
        <TabsContent value="overrides">
          <OverridesTab />
        </TabsContent>
        <TabsContent value="emergency">
          <EmergencyPanel />
        </TabsContent>
      </Tabs>
    </section>
  );
}

/** Phone-sized doctor view: today's queue plus the emergency button. */
export function DoctorMobile({
  clinicName,
  doctorName,
  emergencyActive,
}: {
  clinicName: string;
  doctorName: string;
  emergencyActive: boolean;
}) {
  const [emergencyOpen, setEmergencyOpen] = useState(false);
  return (
    <section className="flex h-full min-h-0 flex-col bg-background" aria-label="Doctor mobile view">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 bg-primary px-4 py-3 text-primary-foreground">
        <div className="min-w-0">
          <p className="text-xs text-primary-foreground/75">{clinicName}</p>
          <h2 className="truncate text-lg leading-tight font-bold">{doctorName} · Today&apos;s Queue</h2>
        </div>
        <EmergencyButton active={emergencyActive} onClick={() => setEmergencyOpen(true)} />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
        <QueueTab compact />
      </div>
      <Dialog open={emergencyOpen} onOpenChange={setEmergencyOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Emergency Shift</DialogTitle>
            <DialogDescription>Delay or cancel today&apos;s remaining appointments.</DialogDescription>
          </DialogHeader>
          <EmergencyPanel />
        </DialogContent>
      </Dialog>
    </section>
  );
}
