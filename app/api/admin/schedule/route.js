import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { deckInfo, presentationIdFrom } from "@/lib/google";
import { siteUrl } from "@/lib/codes";
import { getSetting, setSetting, getServiceSchedule, prepareItem, goLive, archiveItem, PREPARE_HOURS_BEFORE } from "@/lib/schedule";
import { RESET_MINUTES_BEFORE } from "@/lib/serviceWeek";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

async function rememberSiteUrl() {
  // The Supabase scheduled job reads this to know where to send its every-5-minutes call.
  const url = siteUrl();
  if (!/localhost|127\.0\.0\.1/.test(url) && (await getSetting("site_url")) !== url) await setSetting("site_url", url);
}

export async function GET() {
  const db = supabaseAdmin();
  await rememberSiteUrl();
  const since = new Date(Date.now() - 60 * 86400000).toISOString();
  const [{ data: items, error }, { data: rooms }, schedule] = await Promise.all([
    db.from("schedule_items")
      .select("id, slides_url, title, live_from, archive_at, room_ids, status, error, prepared_at, went_live_at, archived_at, lesson:lessons(slides)")
      .gte("archive_at", since)
      .order("live_from"),
    db.from("rooms").select("id, name").order("name"),
    getServiceSchedule(),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({
    rooms,
    ...schedule,
    lastRun: await getSetting("cron_last_run"),
    resetMinutesBefore: RESET_MINUTES_BEFORE,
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

// Add a lesson. body: { slidesUrl, liveFrom (ISO), archiveAt (ISO), roomIds: [] }
export async function POST(req) {
  const { slidesUrl, liveFrom, archiveAt, roomIds } = await req.json().catch(() => ({}));
  const presentationId = presentationIdFrom(slidesUrl);
  if (!presentationId) return NextResponse.json({ error: "That doesn't look like a Google Slides link." }, { status: 400 });
  const live = new Date(liveFrom);
  const archive = new Date(archiveAt);
  if (!liveFrom || isNaN(live)) return NextResponse.json({ error: "Pick when it goes live." }, { status: 400 });
  if (!archiveAt || isNaN(archive)) return NextResponse.json({ error: "Pick when it's archived." }, { status: 400 });
  if (archive <= live) return NextResponse.json({ error: "The archive time needs to be after the live time." }, { status: 400 });
  if (archive <= new Date()) return NextResponse.json({ error: "That archive time has already passed." }, { status: 400 });
  if (!Array.isArray(roomIds) || !roomIds.length) return NextResponse.json({ error: "Pick at least one room." }, { status: 400 });

  try {
    const info = await deckInfo(presentationId); // also confirms the app can open the deck
    const { data, error } = await supabaseAdmin()
      .from("schedule_items")
      .insert({
        slides_url: String(slidesUrl).trim(),
        presentation_id: presentationId,
        title: info.title,
        live_from: live.toISOString(),
        archive_at: archive.toISOString(),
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

// Do something now. body: { id, action: "prepare" | "show" | "archive" }
//                or: { id, liveFrom?, archiveAt?, roomIds? } to edit
export async function PATCH(req) {
  const body = await req.json().catch(() => ({}));
  const db = supabaseAdmin();
  const { data: item } = await db.from("schedule_items").select("*").eq("id", body.id).maybeSingle();
  if (!item) return NextResponse.json({ error: "That scheduled lesson wasn't found." }, { status: 404 });
  try {
    if (body.action === "prepare") {
      const done = await prepareItem(item);
      return NextResponse.json({ ok: true, title: done.title });
    }
    if (body.action === "show") {
      const log = [];
      await goLive(item, log);
      return NextResponse.json({ ok: true, log });
    }
    if (body.action === "archive") {
      await archiveItem(item);
      return NextResponse.json({ ok: true });
    }
    // Edit times or rooms
    const fields = {};
    if (body.liveFrom) fields.live_from = new Date(body.liveFrom).toISOString();
    if (body.archiveAt) fields.archive_at = new Date(body.archiveAt).toISOString();
    if (Array.isArray(body.roomIds) && body.roomIds.length) fields.room_ids = body.roomIds;
    const live = new Date(fields.live_from || item.live_from);
    const archive = new Date(fields.archive_at || item.archive_at);
    if (archive <= live) return NextResponse.json({ error: "The archive time needs to be after the live time." }, { status: 400 });
    if (item.status === "archived" && archive > new Date()) fields.status = item.lesson_id ? "prepared" : "scheduled";
    const { error } = await db.from("schedule_items").update(fields).eq("id", item.id);
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (err) {
    await db.from("schedule_items").update({ error: err.message }).eq("id", item.id);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(req) {
  const { id } = await req.json().catch(() => ({}));
  const db = supabaseAdmin();
  const { data: item } = await db.from("schedule_items").select("*").eq("id", id).maybeSingle();
  if (item?.status === "live") await archiveItem(item); // take it off the TVs first
  const { error } = await db.from("schedule_items").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// Save the service schedule. body: { services: [{ day, time }], timeZone }
export async function PUT(req) {
  const { services, timeZone } = await req.json().catch(() => ({}));
  const clean = (services || []).filter(
    (s) => Number.isInteger(s.day) && s.day >= 0 && s.day <= 6 && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time)
  );
  if (!clean.length) return NextResponse.json({ error: "Enter at least one service, like Thu 6:00 PM." }, { status: 400 });
  await setSetting("services", JSON.stringify(clean));
  if (timeZone) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone });
      await setSetting("time_zone", timeZone);
    } catch {}
  }
  return NextResponse.json({ ok: true, services: clean });
}
