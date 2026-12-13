import { useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, type ErrorComponentProps } from "@tanstack/react-router";
import { z } from "zod";

import { ChatPanel } from "@/components/clinic/ChatPanel";
import { Dashboard, DoctorMobile } from "@/components/clinic/Dashboard";
import { TopNav, type ViewMode } from "@/components/clinic/TopNav";
import { useIsMobile } from "@/hooks/use-mobile";
import { dashboardQuery, patientsQuery } from "@/lib/clinic/queries";

const TITLE = "City Care Clinic — AI Appointment Booking Demo";
const DESCRIPTION =
  "Live demo: patients book over a WhatsApp-style AI chat while the doctor's dashboard updates in real time.";

// The home route ships no og:image, so serve-time hosting can inject the
// project's social preview (explicit og:image or latest screenshot).
export const Route = createFileRoute("/")({
  validateSearch: z.object({ view: z.string().optional() }),
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(dashboardQuery(null)),
      context.queryClient.ensureQueryData(patientsQuery()),
    ]);
  },
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
  errorComponent: LoadError,
  notFoundComponent: () => <p className="p-8 text-center text-sm text-muted-foreground">Page not found.</p>,
});

function LoadError({ reset }: ErrorComponentProps) {
  return (
    <div className="grid min-h-dvh place-items-center px-4 text-center">
      <div>
        <h1 className="text-lg font-semibold">The clinic demo could not load</h1>
        <p className="mt-1 text-sm text-muted-foreground">Please check your connection and try again.</p>
        <button
          onClick={reset}
          className="mt-4 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          Try again
        </button>
      </div>
    </div>
  );
}

function Index() {
  const search = Route.useSearch();
  const isMobile = useIsMobile();
  const { data: dashboard } = useSuspenseQuery(dashboardQuery(null));
  const { data: patients } = useSuspenseQuery(patientsQuery());
  const [selectedPhone, setSelectedPhone] = useState<string | null>(null);

  // Split screen is the default on desktop; a phone opens on the patient chat.
  const view: ViewMode =
    search.view === "split" || search.view === "patient" || search.view === "doctor"
      ? search.view
      : isMobile
        ? "patient"
        : "split";

  const phone =
    (selectedPhone && patients.some((p) => p.phone === selectedPhone) ? selectedPhone : patients[0]?.phone) ?? "";
  const { name: clinicName, doctor_name: doctorName, timezone } = dashboard.settings;

  const chat = (className?: string) =>
    phone ? (
      <ChatPanel
        phone={phone}
        patients={patients}
        onPhoneChange={setSelectedPhone}
        clinicName={clinicName}
        doctorName={doctorName}
        timezone={timezone}
        {...(className ? { className } : {})}
      />
    ) : (
      <p className="p-6 text-center text-sm text-muted-foreground">No demo patients yet. Use “Reset demo” to add them.</p>
    );

  return (
    <div className="flex h-dvh flex-col bg-background">
      <TopNav view={view} onReset={() => setSelectedPhone(null)} />
      <main className="min-h-0 flex-1">
        {view === "split" && (
          <div className="h-full overflow-y-auto lg:grid lg:grid-cols-[2fr_3fr] lg:overflow-hidden">
            <div className="h-[78dvh] border-b border-border lg:h-full lg:min-h-0 lg:border-r lg:border-b-0">{chat()}</div>
            <div className="lg:min-h-0 lg:overflow-y-auto">
              <Dashboard clinicName={clinicName} doctorName={doctorName} emergencyActive={dashboard.emergencyActive} />
            </div>
          </div>
        )}
        {view === "patient" && (
          <div className="mx-auto h-full w-full max-w-md sm:py-4">
            <div className="h-full overflow-hidden border-border shadow-soft sm:rounded-2xl sm:border">{chat()}</div>
          </div>
        )}
        {view === "doctor" && (
          <div className="mx-auto h-full w-full max-w-md sm:py-4">
            <div className="h-full overflow-hidden border-border shadow-soft sm:rounded-2xl sm:border">
              <DoctorMobile clinicName={clinicName} doctorName={doctorName} emergencyActive={dashboard.emergencyActive} />
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
