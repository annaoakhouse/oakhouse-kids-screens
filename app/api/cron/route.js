import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { getSetting, tick } from "@/lib/schedule";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Called every 5 minutes by a Supabase scheduled job (see supabase/schema.sql), which sends the
// secret stored in the settings table. Nobody else can trigger it.
async function run(req) {
  const expected = await getSetting("cron_secret");
  const given = req.headers.get("x-cron-secret") || "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected || "");
  if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await tick()) });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export const POST = run;
export const GET = run;
