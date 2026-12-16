import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { supabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

function same(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && timingSafeEqual(x, y);
}

// Called by the phone remote and the TV remote's arrow keys.
// body: { code, token, action, index? }
// action: "next" | "prev" | "goto" | "blank" | "unblank" | "play" | "pause" | "restart"
export async function POST(req) {
  const { code, token, action, index } = await req.json().catch(() => ({}));
  const db = supabaseAdmin();

  const { data: room } = await db
    .from("rooms")
    .select("id, slide_index, blank, video_playing, video_nonce, lesson:lessons(slides), secret:room_secrets(remote_token)")
    .eq("code", String(code || "").toUpperCase())
    .maybeSingle();
  const secret = room && (Array.isArray(room.secret) ? room.secret[0] : room.secret);
  if (!room || !secret || !same(secret.remote_token, token)) {
    return NextResponse.json({ error: "This remote link isn't valid any more." }, { status: 403 });
  }

  const slides = room.lesson?.slides || [];
  const last = Math.max(slides.length - 1, 0);
  let slide_index = room.slide_index;
  let blank = room.blank;
  let video_playing = room.video_playing;
  let video_nonce = room.video_nonce || 0;

  const moving = action === "next" || action === "prev" || action === "goto";
  if (action === "next") slide_index = Math.min(slide_index + 1, last);
  else if (action === "prev") slide_index = Math.max(slide_index - 1, 0);
  else if (action === "goto") slide_index = Math.min(Math.max(parseInt(index, 10) || 0, 0), last);
  else if (action === "blank") blank = true;
  else if (action === "unblank") blank = false;
  else if (action === "play") video_playing = true;
  else if (action === "pause") video_playing = false;
  else if (action === "restart") {
    video_playing = true;
    video_nonce += 1;
  } else return NextResponse.json({ error: "Unknown action." }, { status: 400 });

  if (moving) {
    // Arriving on a slide brings the screen back from blank and starts its video fresh,
    // playing straight away only if "Autoplay when presenting" is on in Google Slides.
    blank = false;
    video_nonce += 1;
    video_playing = !!slides[slide_index]?.videos?.some((v) => v.autoplay && v.status === "ready");
  }

  const { error } = await db
    .from("rooms")
    .update({ slide_index, blank, video_playing, video_nonce, updated_at: new Date().toISOString() })
    .eq("id", room.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: true, slideIndex: slide_index, blank, videoPlaying: video_playing, videoNonce: video_nonce });
}
