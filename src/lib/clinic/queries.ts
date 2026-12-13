// Query definitions for the demo. Everything lives under the ["clinic"] key so one
// invalidation after any write refreshes both the chat and the dashboard; the short
// refetch interval keeps other open tabs and devices in step.
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import {
  getAiStatusFn,
  getChatFn,
  getDashboardFn,
  getEmergencyFn,
  getScheduleFn,
  listOverridesFn,
  listPatientsFn,
} from "@/lib/clinic.functions";

export const LIVE_INTERVAL_MS = 2500;
export const CLINIC_KEY = ["clinic"] as const;

export const dashboardQuery = (date: string | null) =>
  queryOptions({
    queryKey: ["clinic", "dashboard", date ?? "today"],
    queryFn: () => getDashboardFn({ data: { date } }),
    refetchInterval: LIVE_INTERVAL_MS,
  });

export const patientsQuery = () =>
  queryOptions({
    queryKey: ["clinic", "patients"],
    queryFn: () => listPatientsFn(),
    refetchInterval: LIVE_INTERVAL_MS * 2,
  });

export const chatQuery = (phone: string) =>
  queryOptions({
    queryKey: ["clinic", "chat", phone],
    queryFn: () => getChatFn({ data: { phone } }),
    refetchInterval: LIVE_INTERVAL_MS,
  });

export const scheduleQuery = () =>
  queryOptions({ queryKey: ["clinic", "schedule"], queryFn: () => getScheduleFn() });

export const overridesQuery = () =>
  queryOptions({
    queryKey: ["clinic", "overrides"],
    queryFn: () => listOverridesFn(),
    refetchInterval: LIVE_INTERVAL_MS * 4,
  });

export const emergencyQuery = () =>
  queryOptions({
    queryKey: ["clinic", "emergency"],
    queryFn: () => getEmergencyFn(),
    refetchInterval: LIVE_INTERVAL_MS,
  });

export const aiStatusQuery = () =>
  queryOptions({ queryKey: ["clinic", "ai-status"], queryFn: () => getAiStatusFn(), staleTime: 60_000 });

/** A write through a server function that refreshes every clinic query when it settles. */
export function useClinicMutation<TInput, TResult>(fn: (opts: { data: TInput }) => Promise<TResult>) {
  const call = useServerFn(fn);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => call({ data: input }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: CLINIC_KEY }),
  });
}
