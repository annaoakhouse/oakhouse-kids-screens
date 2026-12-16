import { NextResponse } from "next/server";
import { copyNextVideo } from "@/lib/lessons";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // a large video can take a few minutes to copy

// Copies the next waiting Google Drive video of a lesson into storage.
// The creator page calls this repeatedly until { remaining: 0 }.
// body: { lessonId, retry?: true }  (retry puts failed videos back in the queue first)
export async function POST(req) {
  const { lessonId, retry } = await req.json().catch(() => ({}));
  if (!lessonId) return NextResponse.json({ error: "Missing lesson." }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await copyNextVideo(lessonId, { retry })) });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
