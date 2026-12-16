import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { supabaseAdmin } from "@/lib/supabase";
import { presentationIdFrom, renderDeck } from "@/lib/google";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // big decks take a little while to render

// Turns a Google Slides deck into images and puts it on a room's TV.
// Drive videos are copied afterwards, one at a time, by /api/admin/videos.
export async function POST(req) {
  const { roomId, slidesUrl } = await req.json().catch(() => ({}));
  const presentationId = presentationIdFrom(slidesUrl);
  if (!roomId) return NextResponse.json({ error: "Pick a room." }, { status: 400 });
  if (!presentationId) {
    return NextResponse.json(
      { error: "That doesn't look like a Google Slides link." },
      { status: 400 }
    );
  }

  const db = supabaseAdmin();
  try {
    const deck = await renderDeck(presentationId);
    const lessonId = randomUUID();
    const bucket = db.storage.from("slides");

    const slides = [];
    for (let i = 0; i < deck.slides.length; i++) {
      const path = `${lessonId}/${String(i + 1).padStart(3, "0")}.png`;
      const { error } = await bucket.upload(path, deck.slides[i].png, {
        contentType: "image/png",
        cacheControl: "31536000",
        upsert: true,
      });
      if (error) throw new Error(`Saving slide ${i + 1} failed: ${error.message}`);
      slides.push({
        url: bucket.getPublicUrl(path).data.publicUrl,
        notes: deck.slides[i].notes,
        videos: deck.slides[i].videos,
      });
    }

    const warnings = [];
    if (deck.animatedSlides?.length) {
      const list = deck.animatedSlides.join(", ");
      warnings.push(
        `Slide${deck.animatedSlides.length > 1 ? "s" : ""} ${list} ${
          deck.animatedSlides.length > 1 ? "have" : "has"
        } animations, which won't play on the TV. Put each reveal on its own slide instead.`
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

    const firstAutoplay = !!slides[0]?.videos?.some((v) => v.autoplay && v.status === "ready");
    const { data: room, error: roomError } = await db
      .from("rooms")
      .update({
        lesson_id: lessonId,
        slide_index: 0,
        blank: false,
        video_playing: firstAutoplay,
        updated_at: new Date().toISOString(),
      })
      .eq("id", roomId)
      .select("video_nonce")
      .single();
    if (roomError) throw new Error(roomError.message);
    await db.from("rooms").update({ video_nonce: (room.video_nonce || 0) + 1 }).eq("id", roomId);

    const pendingVideos = slides.flatMap((s) => s.videos).filter((v) => v.status === "pending").length;
    return NextResponse.json({
      ok: true,
      lessonId,
      title: deck.title,
      count: slides.length,
      pendingVideos,
      warnings,
    });
  } catch (err) {
    return NextResponse.json({ error: err.message || "Something went wrong." }, { status: 500 });
  }
}
