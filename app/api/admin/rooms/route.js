import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { roomCode, remoteToken, siteUrl } from "@/lib/codes";
import { serviceAccountEmail } from "@/lib/google";
import { getSetting, setSetting } from "@/lib/schedule";

export const dynamic = "force-dynamic";

function videoSummary(slides = []) {
  const list = slides.flatMap((s, i) => (s.videos || []).map((v) => ({ ...v, slide: i + 1 })));
  return {
    youtube: list.filter((v) => v.kind === "youtube").length,
    files: list.filter((v) => v.kind === "file").length,
    pending: list.filter((v) => v.status === "pending").length,
    problems: list
      .filter((v) => v.error)
      .map((v) => ({ slide: v.slide, failed: v.status === "error", text: v.error })),
  };
}

export async function GET() {
  const db = supabaseAdmin();
  const { data: rooms, error } = await db
    .from("rooms")
    .select("id, code, name, short_link, slide_index, blank, lesson:lessons(id, title, source_url, slides, warnings, created_at), secret:room_secrets(remote_token)")
    .order("name");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const site = siteUrl();
  // The Supabase scheduled job reads this to know where to send its every-5-minutes call.
  if (!/localhost|127\.0\.0\.1/.test(site) && (await getSetting("site_url")) !== site) await setSetting("site_url", site);

  // Each room's live lesson, or its next scheduled one.
  const { data: upcoming } = await db
    .from("schedule_items")
    .select("title, live_from, archive_at, room_ids, status")
    .in("status", ["scheduled", "prepared", "live"])
    .gt("archive_at", new Date().toISOString())
    .order("live_from");
  const nextFor = (id) => {
    const mine = (upcoming || []).filter((u) => u.room_ids.includes(id));
    const item = mine.filter((u) => u.status === "live").pop() || mine.find((u) => u.status !== "live");
    return item ? { title: item.title, liveFrom: item.live_from, archiveAt: item.archive_at, status: item.status } : null;
  };

  return NextResponse.json({
    serviceAccount: serviceAccountEmail(),
    site,
    rooms: rooms.map((r) => {
      const secret = Array.isArray(r.secret) ? r.secret[0] : r.secret;
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        shortLink: r.short_link || null,
        slideIndex: r.slide_index,
        blank: r.blank,
        lesson: r.lesson
          ? {
              id: r.lesson.id,
              title: r.lesson.title,
              sourceUrl: r.lesson.source_url,
              count: (r.lesson.slides || []).length,
              currentSlide: r.lesson.slides?.[r.slide_index]?.url || r.lesson.slides?.[0]?.url || null,
              loadedAt: r.lesson.created_at,
              warnings: r.lesson.warnings || [],
              videos: videoSummary(r.lesson.slides),
            }
          : null,
        nextUp: nextFor(r.id),
        tvUrl: `${site}/tv/${r.code}`,
        remoteUrl: secret ? `${site}/r/${r.code}?k=${secret.remote_token}` : null,
      };
    }),
  });
}

export async function POST(req) {
  const { name } = await req.json().catch(() => ({}));
  const clean = String(name || "").trim().slice(0, 60);
  if (!clean) return NextResponse.json({ error: "Give the room a name." }, { status: 400 });

  const db = supabaseAdmin();
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: room, error } = await db
      .from("rooms")
      .insert({ name: clean, code: roomCode() })
      .select("id")
      .single();
    if (error?.code === "23505") continue; // code collision, try another
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const { error: secretError } = await db
      .from("room_secrets")
      .insert({ room_id: room.id, remote_token: remoteToken() });
    if (secretError) return NextResponse.json({ error: secretError.message }, { status: 500 });
    return NextResponse.json({ ok: true, id: room.id });
  }
  return NextResponse.json({ error: "Couldn't make a room code. Try again." }, { status: 500 });
}

export async function DELETE(req) {
  const { id } = await req.json().catch(() => ({}));
  if (!id) return NextResponse.json({ error: "Missing room." }, { status: 400 });
  const { error } = await supabaseAdmin().from("rooms").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// Edit a room's name or short link. body: { id, name?, shortLink? }
export async function PATCH(req) {
  const { id, name, shortLink } = await req.json().catch(() => ({}));
  if (!id) return NextResponse.json({ error: "Missing room." }, { status: 400 });
  const fields = {};
  if (typeof name === "string" && name.trim()) fields.name = name.trim().slice(0, 60);
  if (typeof shortLink === "string") {
    // Store without https:// so it reads nicely; "" clears it.
    fields.short_link = shortLink.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "").slice(0, 120) || null;
  }
  const { error } = await supabaseAdmin().from("rooms").update(fields).eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
