import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { deckInfo, presentationIdFrom } from "@/lib/google";
import { siteUrl } from "@/lib/codes";
import { getSetting, setSetting, prepareItem, goLive, LIVE_MINUTES_BEFORE, PREPARE_HOURS_BEFORE } from "@/lib/schedule";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const DEFAULT_TIMES = ["09:00", "10:45"];

async function rememberSiteUrl() {
  // The Supabase scheduled job reads this to know where to send its every-5-minutes call.
  const url = siteUrl();
  if (!/localhost|127\.0\.0\.1/.test(url) && (await getSetting("site_url")) !== url) await setSetting("site_url", url);
}

export async function GET() {
  const db = supabaseAdmin();
  await rememberSiteUrl();
  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  const [{ data: items, error }, { data: rooms }] = await Promise.all([
    db.from("schedule_items")
      .select("id, slides_url, title, starts_at, room_ids, status, error, prepared_at, live_at, lesson:lessons(slides)")
      .gte("starts_at", since)
      .order("starts_at"),
    db.from("rooms").select("id, name").order("name"),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  let serviceTimes = DEFAULT_TIMES;
  try {
    const saved = JSON.parse((await getSetting("service_times")) || "null");
    if (Array.isArray(saved) && saved.length) serviceTimes = saved;
  } catch {}

  return NextResponse.json({
    rooms,
    serviceTimes,
    lastRun: await getSetting("cron_last_run"),
    liveMinutesBefore: LIVE_MINUTES_BEFORE,
    prepareHoursBefore: PREPARE_HOURS_BEFORE,
    items: items.map(({ lesson, ...i }) => {
      const videos = (lesson?.slides || []).flatMap((s) => s.videos || []);
      return {
        ...i,
        slideCount: lesson?.slides?.length || null,
        videosPending: videos.filter((v) => v.status === "pending").length,
        videoProblems: videos.filter((v) => v.status === "error").length,
      };
    }),
  });
}

// Add a lesson to the schedule. body: { slidesUrl, startsAt (ISO), roomIds: [] }
export async function POST(req) {
  const { slidesUrl, startsAt, roomIds } = await req.json().catch(() => ({}));
  const presentationId = presentationIdFrom(slidesUrl);
  if (!presentationId) return NextResponse.json({ error: "That doesn't look like a Google Slides link." }, { status: 400 });
  const when = new Date(startsAt);
  if (!startsAt || isNaN(when)) return NextResponse.json({ error: "Pick a date and time." }, { status: 400 });
  if (when < new Date(Date.now() - 3 * 3600000)) {
    return NextResponse.json({ error: "That time has already passed." }, { status: 400 });
  }
  if (!Array.isArray(roomIds) || !roomIds.length) return NextResponse.json({ error: "Pick at least one room." }, { status: 400 });

  try {
    const info = await deckInfo(presentationId); // also confirms the app can open the deck
    const { data, error } = await supabaseAdmin()
      .from("schedule_items")
      .insert({
        slides_url: String(slidesUrl).trim(),
        presentation_id: presentationId,
        title: info.title,
        starts_at: when.toISOString(),
        room_ids: roomIds,
      })
      .select("id, title")
      .single();
    if (error) throw new Error(error.message);
    await rememberSiteUrl();
    return NextResponse.json({ ok: true, ...data });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 400 });
  }
}

// Do something now. body: { id, action: "prepare" | "show" }
export async function PATCH(req) {
  const { id, action } = await req.json().catch(() => ({}));
  const db = supabaseAdmin();
  const { data: item } = await db.from("schedule_items").select("*").eq("id", id).maybeSingle();
  if (!item) return NextResponse.json({ error: "That scheduled lesson wasn't found." }, { status: 404 });
  try {
    if (action === "prepare") {
      const done = await prepareItem(item);
      return NextResponse.json({ ok: true, title: done.title });
    }
    if (action === "show") {
      const log = [];
      await goLive(item, log);
      return NextResponse.json({ ok: true, log });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (err) {
    await db.from("schedule_items").update({ error: err.message }).eq("id", id);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(req) {
  const { id } = await req.json().catch(() => ({}));
  const { error } = await supabaseAdmin().from("schedule_items").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// Save the quick-pick service times. body: { serviceTimes: ["09:00", "10:45"] }
export async function PUT(req) {
  const { serviceTimes } = await req.json().catch(() => ({}));
  const clean = (serviceTimes || [])
    .map((t) => String(t).trim())
    .filter((t) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(t))
    .map((t) => t.padStart(5, "0"))
    .sort();
  if (!clean.length) return NextResponse.json({ error: "Enter at least one time, like 9:00 or 10:45." }, { status: 400 });
  await setSetting("service_times", JSON.stringify([...new Set(clean)]));
  return NextResponse.json({ ok: true, serviceTimes: clean });
}
