import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";
import { copyDriveVideo } from "@/lib/videos";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // a large video can take a few minutes to copy

// Copies the next waiting Google Drive video of a lesson into storage.
// The creator page calls this repeatedly until { remaining: 0 }.
// body: { lessonId, retry?: true }  (retry puts failed videos back in the queue first)
export async function POST(req) {
  const { lessonId, retry } = await req.json().catch(() => ({}));
  if (!lessonId) return NextResponse.json({ error: "Missing lesson." }, { status: 400 });
  const db = supabaseAdmin();

  const { data: lesson, error } = await db
    .from("lessons")
    .select("id, slides")
    .eq("id", lessonId)
    .maybeSingle();
  if (error || !lesson) return NextResponse.json({ error: "Lesson not found." }, { status: 404 });

  const slides = lesson.slides || [];
  if (retry) {
    slides.forEach((s) =>
      (s.videos || []).forEach((v) => {
        if (v.kind === "file" && v.status === "error") Object.assign(v, { status: "pending", error: null });
      })
    );
  }

  let target = null;
  slides.forEach((s, si) =>
    (s.videos || []).forEach((v, vi) => {
      if (!target && v.kind === "file" && v.status === "pending") target = { v, si, vi };
    })
  );

  if (target) {
    const { v, si, vi } = target;
    try {
      const copied = await copyDriveVideo(v.driveId, `${lessonId}/video-${si + 1}-${vi + 1}`);
      Object.assign(v, {
        src: copied.url,
        name: copied.name,
        status: "ready",
        error: copied.playable ? null : "This is a .mov file, which some TVs can't play. MP4 is safest.",
      });
    } catch (err) {
      Object.assign(v, { status: "error", error: err.message });
    }
  }

  const { error: saveError } = await db.from("lessons").update({ slides }).eq("id", lessonId);
  if (saveError) return NextResponse.json({ error: saveError.message }, { status: 500 });

  // Tell any TV or phone showing this lesson to reload it.
  const { data: rooms } = await db.from("rooms").select("id, lesson_rev").eq("lesson_id", lessonId);
  for (const r of rooms || []) {
    await db.from("rooms").update({ lesson_rev: (r.lesson_rev || 0) + 1 }).eq("id", r.id);
  }

  const all = slides.flatMap((s) => s.videos || []).filter((v) => v.kind === "file");
  return NextResponse.json({
    ok: true,
    total: all.length,
    remaining: all.filter((v) => v.status === "pending").length,
    failed: all.filter((v) => v.status === "error").map((v) => v.error),
  });
}
