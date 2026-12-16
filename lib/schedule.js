import { supabaseAdmin } from "@/lib/supabase";
import { deckInfo } from "@/lib/google";
import { importDeck, showLessonInRooms, copyNextVideo } from "@/lib/lessons";
import { DEFAULT_SERVICES, DEFAULT_TIME_ZONE, RESET_MINUTES_BEFORE, serviceOccurrences } from "@/lib/serviceWeek";

// A scheduled lesson is on its rooms' TVs from live_from until archive_at.
// - 18 hours before live_from: slides are turned into TV images and Drive videos copied.
// - at live_from: picks up any edits, then goes on screen at slide 1.
// - 30 minutes before each service in the window: picks up edits, back to slide 1.
// - at archive_at: comes off the TVs (they show the welcome screen unless another lesson is live).
export const PREPARE_HOURS_BEFORE = 18;
const RETRY_MINUTES = 10;
const HEAVY_BUDGET_MS = 150000; // don't start new slow work after this much time in one run
const minutes = (n) => n * 60000;

// ---- small key/value settings stored in the database ----
export async function getSetting(key) {
  const { data } = await supabaseAdmin().from("settings").select("value").eq("key", key).maybeSingle();
  return data?.value ?? null;
}
export async function setSetting(key, value) {
  await supabaseAdmin().from("settings").upsert({ key, value: String(value), updated_at: new Date().toISOString() });
}
export async function getServiceSchedule() {
  let services = DEFAULT_SERVICES;
  try {
    const saved = JSON.parse((await getSetting("services")) || "null");
    if (Array.isArray(saved) && saved.length) services = saved;
  } catch {}
  return { services, timeZone: (await getSetting("time_zone")) || DEFAULT_TIME_ZONE };
}

// Marks an item as being worked on so two runs never act on it at once. Returns false if busy.
async function claim(id, lockMinutes = 5) {
  const now = new Date();
  const { data } = await supabaseAdmin()
    .from("schedule_items")
    .update({ locked_until: new Date(now.getTime() + minutes(lockMinutes)).toISOString() })
    .eq("id", id)
    .or(`locked_until.is.null,locked_until.lt.${now.toISOString()}`)
    .select("id");
  return !!data?.length;
}
async function update(id, fields) {
  const { error } = await supabaseAdmin().from("schedule_items").update(fields).eq("id", id);
  if (error) throw new Error(error.message);
}

// Turns the item's deck into a fresh lesson, reusing already-copied videos from its last one.
export async function prepareItem(item) {
  const lesson = await importDeck(item.slides_url, { reuseFromLessonId: item.lesson_id });
  const fields = { lesson_id: lesson.lessonId, title: lesson.title, prepared_at: new Date().toISOString(), error: null };
  if (item.status === "scheduled" || item.status === "error") fields.status = "prepared";
  await update(item.id, fields);
  return { ...item, ...fields };
}

// Re-prepares the item if its deck was edited since it was last prepared.
async function refreshIfEdited(item, log) {
  if (!item.lesson_id) {
    const done = await prepareItem(item);
    log.push(`prepared “${done.title}”`);
    return done;
  }
  try {
    const info = await deckInfo(item.presentation_id);
    if (info.modifiedTime && item.prepared_at && new Date(info.modifiedTime) > new Date(item.prepared_at)) {
      const done = await prepareItem(item);
      log.push(`picked up new edits to “${done.title}”`);
      return done;
    }
  } catch (e) {
    log.push(`couldn't check “${item.title}” for edits (${e.message}); using the prepared version`);
  }
  return item;
}

// The rooms this item may take over: its rooms, minus any showing a lesson that went live more recently.
async function roomsFor(item) {
  const db = supabaseAdmin();
  const { data: others } = await db
    .from("schedule_items")
    .select("lesson_id, live_from, room_ids")
    .eq("status", "live")
    .neq("id", item.id)
    .gt("live_from", item.live_from);
  const { data: rooms } = await db.from("rooms").select("id, lesson_id").in("id", item.room_ids);
  return (rooms || [])
    .filter((r) => !(others || []).some((o) => o.lesson_id && o.lesson_id === r.lesson_id && o.room_ids.includes(r.id)))
    .map((r) => r.id);
}

// Puts the item on screen now (used at its live time, and by the "Show now" button).
export async function goLive(item, log = []) {
  const current = await refreshIfEdited(item, log);
  const rooms = await roomsFor(current);
  await showLessonInRooms(current.lesson_id, rooms);
  const now = new Date().toISOString();
  await update(current.id, { status: "live", went_live_at: now, last_reset_at: now, error: null, locked_until: null });
  log.push(`put “${current.title}” on ${rooms.length} screen(s)`);
  return current;
}

// Takes the item off screen now (used at its archive time, and by the "Archive now" button).
export async function archiveItem(item, log = []) {
  const db = supabaseAdmin();
  if (item.lesson_id) {
    const { data: showing } = await db.from("rooms").select("id").eq("lesson_id", item.lesson_id);
    for (const r of showing || []) {
      await db
        .from("rooms")
        .update({ lesson_id: null, slide_index: 0, blank: false, video_playing: false, updated_at: new Date().toISOString() })
        .eq("id", r.id);
    }
  }
  const neverLive = item.status !== "live";
  await update(item.id, {
    status: "archived",
    archived_at: new Date().toISOString(),
    locked_until: null,
    error: neverLive && !item.error ? "The archive time came before this lesson went live." : item.error,
  });
  log.push(`archived “${item.title}”`);
}

// Before a service: picks up edits and sends every TV still showing this lesson back to slide 1.
async function serviceReset(item, serviceAt, log) {
  const db = supabaseAdmin();
  const oldLessonId = item.lesson_id;
  const current = await refreshIfEdited(item, log);
  const { data: showing } = await db.from("rooms").select("id").in("lesson_id", [oldLessonId, current.lesson_id].filter(Boolean));
  const roomIds = (showing || []).map((r) => r.id);
  await showLessonInRooms(current.lesson_id, roomIds);
  await update(item.id, { last_reset_at: new Date().toISOString(), locked_until: null });
  log.push(
    `ready for the ${serviceAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })} service: “${current.title}” back to slide 1 on ${roomIds.length} screen(s)`
  );
}

async function fail(item, err, log) {
  await update(item.id, {
    status: item.status === "live" ? "live" : "error",
    error: err.message || String(err),
    locked_until: new Date(Date.now() + minutes(RETRY_MINUTES)).toISOString(),
  });
  log.push(`problem with “${item.title}”: ${err.message}`);
}

// One run of the automatic scheduler. Supabase calls /api/cron every 5 minutes, which calls this.
export async function tick() {
  const db = supabaseAdmin();
  const started = Date.now();
  const now = new Date();
  const iso = now.toISOString();
  const timeLeft = () => Date.now() - started < HEAVY_BUDGET_MS;
  const log = [];
  const { services, timeZone } = await getServiceSchedule();

  // 1. Archive anything whose archive time has passed (first, so next week's lesson can take over).
  const { data: ending } = await db.from("schedule_items").select("*")
    .in("status", ["scheduled", "prepared", "live", "error"]).lte("archive_at", iso);
  for (const item of ending || []) {
    if (!(await claim(item.id))) continue;
    try { await archiveItem(item, log); } catch (err) { await fail(item, err, log); }
  }

  // 2. Go live: anything whose live window has started.
  const { data: due } = await db.from("schedule_items").select("*")
    .in("status", ["scheduled", "prepared", "error"]).lte("live_from", iso).gt("archive_at", iso).order("live_from");
  for (const item of due || []) {
    if (!timeLeft()) break;
    if (!(await claim(item.id))) continue;
    try { await goLive(item, log); } catch (err) { await fail(item, err, log); }
  }

  // 3. Before each service: back to slide 1 and pick up edits.
  const { data: live } = await db.from("schedule_items").select("*").eq("status", "live").gt("archive_at", iso);
  for (const item of live || []) {
    if (!timeLeft()) break;
    const since = new Date(item.last_reset_at || item.went_live_at || item.live_from);
    const upcoming = serviceOccurrences(services, timeZone, since, new Date(item.archive_at))
      .filter((o) => o.at.getTime() - minutes(RESET_MINUTES_BEFORE) > since.getTime()
        && o.at.getTime() - minutes(RESET_MINUTES_BEFORE) <= now.getTime());
    if (!upcoming.length) continue;
    if (!(await claim(item.id))) continue;
    try { await serviceReset(item, upcoming[upcoming.length - 1].at, log); } catch (err) { await fail(item, err, log); }
  }

  // 4. Prepare: anything going live within 18 hours that hasn't been prepared yet.
  const { data: soon } = await db.from("schedule_items").select("*")
    .eq("status", "scheduled").lte("live_from", new Date(now.getTime() + minutes(60 * PREPARE_HOURS_BEFORE)).toISOString())
    .order("live_from");
  for (const item of soon || []) {
    if (!timeLeft()) break;
    if (!(await claim(item.id))) continue;
    try {
      const done = await prepareItem(item);
      await update(item.id, { locked_until: null });
      log.push(`prepared “${done.title}”`);
    } catch (err) { await fail(item, err, log); }
  }

  // 5. Copy Drive videos for prepared and live lessons, one at a time while time allows.
  const { data: active } = await db.from("schedule_items").select("lesson_id")
    .in("status", ["prepared", "live"]).not("lesson_id", "is", null);
  for (const lessonId of [...new Set((active || []).map((a) => a.lesson_id))]) {
    while (timeLeft()) {
      const { data: lesson } = await db.from("lessons").select("slides").eq("id", lessonId).maybeSingle();
      if (!(lesson?.slides || []).some((s) => (s.videos || []).some((v) => v.status === "pending"))) break;
      await copyNextVideo(lessonId);
      log.push("copied a video");
    }
  }

  await setSetting("cron_last_run", iso);
  return { ranAt: iso, log };
}
