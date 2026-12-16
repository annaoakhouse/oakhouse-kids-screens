import { NextResponse } from "next/server";
import { importDeck, showLessonInRooms } from "@/lib/lessons";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // big decks take a little while to render

// "Show on TV now": turns a deck into images and puts it on one room's screen.
// Drive videos are copied afterwards, one at a time, by /api/admin/videos.
export async function POST(req) {
  const { roomId, slidesUrl } = await req.json().catch(() => ({}));
  if (!roomId) return NextResponse.json({ error: "Pick a room." }, { status: 400 });
  try {
    const lesson = await importDeck(slidesUrl);
    await showLessonInRooms(lesson.lessonId, [roomId]);
    return NextResponse.json({ ok: true, ...lesson });
  } catch (err) {
    return NextResponse.json({ error: err.message || "Something went wrong." }, { status: 500 });
  }
}
