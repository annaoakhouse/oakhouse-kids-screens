import { supabaseAdmin } from "@/lib/supabase";
import { deckInfo } from "@/lib/google";
import { importDeck, showLessonInRooms, copyNextVideo } from "@/lib/lessons";

// When things happen, relative to a scheduled lesson's start time.
export const PREPARE_HOURS_BEFORE = 18; // slides are turned into images the evening before
export const LIVE_MINUTES_BEFORE = 30; // and put on the screens 30 minutes before start
const DONE_HOURS_AFTER = 3; // after this, a lesson counts as finished
const RETRY_MINUTES = 10; // wait this long before retrying something that failed
const HEAVY_BUDGET_MS = 150000; // don't start new slow work after this much time in one run

const minutes = (n) => n * 60000;

// ---- small key/value settings stored in the database ----
export async function getSetting(key) {
  const { data } = await supabaseAdmin().from("settings").select("value").eq("key", key).maybeSingle();
  return data?.value ?? null;
}
export async function setSetting(key, value) {
  await supabaseAdmin()
    .from("settings")
    .upsert({ key, value: String(value), updated_at: new Date().toISOString() });
}

// Marks an item as being worked on so two runs never prepare it at once. Returns false if busy.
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

// Turns the item's deck into a fresh lesson. Reuses already-copied videos from its last lesson.
export async function prepareItem(item) {
  const lesson = await importDeck(item.slides_url, { reuseFromLessonId: item.lesson_id });
  const fields = {
    lesson_id: lesson.lessonId,
    title: lesson.title,
    prepared_at: new Date().toISOString(),
    error: null,
    locked_until: null,
  };
  if (item.status !== "live") fields.status = "prepared";
  await update(item.id, fields);
  return { ...item, ...fields };
}

// Puts the item on its rooms' screens, preparing it first if needed and picking up any
// edits made to the deck since it was prepared.
export async function goLive(item, log = []) {
  let current = item;
  if (!current.lesson_id) {
    current = await prepareItem(current);
    log.push(`prepared “${current.title}” just in time`);
  } else {
    try {
      const info = await deckInfo(current.presentation_id);
      if (info.modifiedTime && current.prepared_at && new Date(info.modifiedTime) > new Date(current.prepared_at)) {
        current = await prepareItem(current);
        log.push(`picked up new edits to “${current.title}”`);
      }
    } catch (e) {
      log.push(`couldn't check “${current.title}” for edits (${e.message}); using the prepared version`);
    }
  }
  await showLessonInRooms(current.lesson_id, current.room_ids);
  await update(current.id, { status: "live", live_at: new Date().toISOString(), error: null, locked_until: null });
  log.push(`put “${current.title}” on ${current.room_ids.length} screen(s)`);
  return current;
}

async function fail(item, err, log) {
  await update(item.id, {
    status: "error",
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
  const iso = (ms) => new Date(now.getTime() + ms).toISOString();
  const timeLeft = () => Date.now() - started < HEAVY_BUDGET_MS;
  const log = [];

  // 1. Tidy up: finished lessons, and ones whose time passed without making it on screen.
  await db.from("schedule_items").update({ status: "done", locked_until: null })
    .eq("status", "live").lt("starts_at", iso(-minutes(60 * DONE_HOURS_AFTER)));
  await db.from("schedule_items")
    .update({ status: "error", error: "The time passed before these slides could be put on screen." })
    .in("status", ["scheduled", "prepared"]).lt("starts_at", iso(-minutes(60 * DONE_HOURS_AFTER)));

  // 2. Go live: anything starting within 30 minutes (or already started, within the last 3 hours).
  const { data: due } = await db.from("schedule_items").select("*")
    .in("status", ["scheduled", "prepared", "error"])
    .lte("starts_at", iso(minutes(LIVE_MINUTES_BEFORE)))
    .gt("starts_at", iso(-minutes(60 * DONE_HOURS_AFTER)))
    .order("starts_at");
  for (const item of due || []) {
    if (!timeLeft()) break;
    if (!(await claim(item.id))) continue;
    try {
      await goLive(item, log);
    } catch (err) {
      await fail(item, err, log);
    }
  }

  // 3. Prepare: anything starting within the next 18 hours that hasn't been prepared yet.
  const { data: upcoming } = await db.from("schedule_items").select("*")
    .eq("status", "scheduled")
    .lte("starts_at", iso(minutes(60 * PREPARE_HOURS_BEFORE)))
    .order("starts_at");
  for (const item of upcoming || []) {
    if (!timeLeft()) break;
    if (!(await claim(item.id))) continue;
    try {
      const done = await prepareItem(item);
      log.push(`prepared “${done.title}”`);
    } catch (err) {
      await fail(item, err, log);
    }
  }

  // 4. Copy Drive videos for prepared and live lessons, one at a time while time allows.
  const { data: active } = await db.from("schedule_items").select("lesson_id")
    .in("status", ["prepared", "live"]).not("lesson_id", "is", null);
  const lessonIds = [...new Set((active || []).map((a) => a.lesson_id))];
  for (const lessonId of lessonIds) {
    while (timeLeft()) {
      const { data: lesson } = await db.from("lessons").select("slides").eq("id", lessonId).maybeSingle();
      const pending = (lesson?.slides || []).some((s) => (s.videos || []).some((v) => v.status === "pending"));
      if (!pending) break;
      await copyNextVideo(lessonId);
      log.push("copied a video");
    }
  }

  await setSetting("cron_last_run", now.toISOString());
  return { ranAt: now.toISOString(), log };
}
