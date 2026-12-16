import { createClient } from "@supabase/supabase-js";

// The project's base address, e.g. https://abcd1234.supabase.co. Copes with a pasted address
// that has extra on the end (like /rest/v1/ from the Data API page) or stray spaces.
export function supabaseUrl() {
  const raw = String(process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  try {
    return new URL(raw).origin;
  } catch {
    return raw.replace(/\/+$/, "");
  }
}

// Browser-safe client: can only read rooms and lessons (see supabase/schema.sql).
let browserClient;
export function supabaseBrowser() {
  if (!browserClient) {
    browserClient = createClient(
      supabaseUrl(),
      String(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "").trim(),
      { auth: { persistSession: false } }
    );
  }
  return browserClient;
}

// Server-only client with full access. Never import this into a "use client" file.
export function supabaseAdmin() {
  return createClient(
    supabaseUrl(),
    String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim(),
    { auth: { persistSession: false } }
  );
}
