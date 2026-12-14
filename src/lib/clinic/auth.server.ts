// Reads the signed-in account, if any, on a public server function.
import { getRequest } from "@tanstack/react-start/server";

import { supabaseAdmin } from "@/integrations/supabase/client.server";

/** The verified account id from the request's bearer token, or null for a signed-out visitor. */
export async function optionalUserId(): Promise<string | null> {
  const header = getRequest()?.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7);
  if (token.split(".").length !== 3) return null;
  const { data, error } = await supabaseAdmin.auth.getClaims(token);
  if (error || !data?.claims.sub) return null;
  return data.claims.sub;
}
