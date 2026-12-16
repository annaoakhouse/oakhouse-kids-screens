import { randomUUID } from "crypto";
import { supabaseAdmin } from "@/lib/supabase";
import { presentationIdFrom, renderDeck } from "@/lib/google";
import { copyDriveVideo } from "@/lib/videos";

// Turns a Google Slides deck into a lesson: slide images in storage plus a lessons row.
// reuseFromLessonId: an earlier lesson of the same deck whose copied Drive videos can be reused,
// so refreshing a deck doesn't copy every video again.
export async function importDeck(slidesUrl, { reuseFromLessonId } = {}) {
  const presentationId = presentationIdFrom(slidesUrl);
  if (!presentationId) throw new Error("That doesn't look like a Google Slides link.");

  const db = supabaseAdmin();
  const deck = await renderDeck(presentationId);
  const lessonId = randomUUID();
  const bucket = db.storage.from("slides");

  const reusable = {};
  if (reuseFromLessonId) {
    const { data: old } = await db.from("lessons").select("slides").eq("id", reuseFromLessonId).maybeSingle();
    (old?.slides || []).forEach((s) =>
      (s.videos || []).forEach((v) => {
        if (v.kind === "file" && v.status === "ready" && v.src) reusable[v.driveId] = v;
      })
    );
  }

  const slides = [];
  for (let i = 0; i < deck.slides.length; i++) {
    const path = `${lessonId}/${String(i + 1).padStart(3, "0")}.png`;
    const { error } = await bucket.upload(path, deck.slides[i].png, {
      contentType: "image/png",
      cacheControl: "31536000",
      upsert: true,
    });
    if (error) throw new Error(`Saving slide ${i + 1} failed: ${error.message}`);
    const videos = deck.slides[i].videos.map((v) => {
      const prev = v.kind === "file" && reusable[v.driveId];
      return prev ? { ...v, src: prev.src, name: prev.name, status: "ready", error: prev.error || null } : v;
    });
    slides.push({ url: bucket.getPublicUrl(path).data.publicUrl, notes: deck.slides[i].notes, videos });
  }

  const warnings = [];
  if (deck.animatedSlides?.length) {
    const n = deck.animatedSlides.length;
    warnings.push(
      `Slide${n > 1 ? "s" : ""} ${deck.animatedSlides.join(", ")} ${n > 1 ? "have" : "has"} animations, ` +
        "which won't play on the TV. Put each reveal on its own slide instead."
    );
  }

  const { error: lessonError } = await db.from("lessons").insert({
    id: lessonId,
    title: deck.title,
    source_url: String(slidesUrl).trim(),
    presentation_id: presentationId,
    aspect: deck.aspect,
    slides,
    warnings,
  });
  if (lessonError) throw new Error(lessonError.message);

  return {
    lessonId,
    title: deck.title,
    count: slides.length,
    pendingVideos: slides.flatMap((s) => s.videos).filter((v) => v.status === "pending").length,
    warnings,
  };
}

// Puts a lesson on one or more rooms' screens, starting at slide 1.
export async function showLessonInRooms(lessonId, roomIds) {
  if (!roomIds?.length) return;
  const db = supabaseAdmin();
  const { data: lesson } = await db.from("lessons").select("slides").eq("id", lessonId).maybeSingle();
  const autoplay = !!lesson?.slides?.[0]?.videos?.some((v) => v.autoplay && v.status === "ready");
  const { data: rooms, error } = await db.from("rooms").select("id, video_nonce").in("id", roomIds);
  if (error) throw new Error(error.message);
  for (const r of rooms) {
    const { error: e } = await db
      .from("rooms")
      .update({
        lesson_id: lessonId,
        slide_index: 0,
        blank: false,
        video_playing: autoplay,
        video_nonce: (r.video_nonce || 0) + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", r.id);
    if (e) throw new Error(e.message);
  }
}

// Copies the next waiting Google Drive video of a lesson into storage.
export async function copyNextVideo(lessonId, { retry = false } = {}) {
  const db = supabaseAdmin();
  const { data: lesson, error } = await db.from("lessons").select("id, slides").eq("id", lessonId).maybeSingle();
  if (error || !lesson) throw new Error("Lesson not found.");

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
  if (saveError) throw new Error(saveError.message);

  // Tell any TV or phone showing this lesson to reload it.
  const { data: rooms } = await db.from("rooms").select("id, lesson_rev").eq("lesson_id", lessonId);
  for (const r of rooms || []) {
    await db.from("rooms").update({ lesson_rev: (r.lesson_rev || 0) + 1 }).eq("id", r.id);
  }

  const all = slides.flatMap((s) => s.videos || []).filter((v) => v.kind === "file");
  return {
    total: all.length,
    remaining: all.filter((v) => v.status === "pending").length,
    failed: all.filter((v) => v.status === "error").map((v) => v.error),
  };
}
