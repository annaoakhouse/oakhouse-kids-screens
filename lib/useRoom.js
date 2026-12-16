"use client";
import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase";

// Live state of one room: its lesson, current slide and blank flag.
// Uses Supabase Realtime, with a slow poll as a safety net for flaky TV browsers.
export function useRoom(code) {
  const [room, setRoom] = useState(null);
  const [status, setStatus] = useState("loading"); // loading | ready | missing | offline
  const lessonCache = useRef({});

  useEffect(() => {
    const db = supabaseBrowser();
    let channel;
    let alive = true;

    // lesson_rev goes up when a lesson's videos finish copying, so the lesson is fetched again.
    async function lessonFor(id, rev) {
      if (!id) return null;
      const key = `${id}:${rev || 0}`;
      if (lessonCache.current[key]) return lessonCache.current[key];
      const { data } = await db.from("lessons").select("id, title, aspect, slides").eq("id", id).maybeSingle();
      if (data) lessonCache.current[key] = data;
      return data;
    }

    async function apply(row) {
      const lesson = await lessonFor(row.lesson_id, row.lesson_rev);
      if (!alive) return;
      setRoom({
        id: row.id,
        code: row.code,
        name: row.name,
        slideIndex: row.slide_index,
        blank: row.blank,
        videoPlaying: row.video_playing,
        videoNonce: row.video_nonce,
        lesson,
      });
      setStatus("ready");
    }

    async function load() {
      const { data, error } = await db
        .from("rooms")
        .select("id, code, name, lesson_id, lesson_rev, slide_index, blank, video_playing, video_nonce")
        .eq("code", String(code).toUpperCase())
        .maybeSingle();
      if (!alive) return null;
      if (error) {
        setStatus((s) => (s === "ready" ? "offline" : s));
        return null;
      }
      if (!data) {
        setStatus("missing");
        return null;
      }
      await apply(data);
      return data;
    }

    load().then((row) => {
      if (!row || !alive) return;
      channel = db
        .channel(`room-${row.id}`)
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "rooms", filter: `id=eq.${row.id}` },
          (payload) => apply(payload.new)
        )
        .subscribe();
    });

    const poll = setInterval(load, 20000);
    const onOnline = () => load();
    window.addEventListener("online", onOnline);

    return () => {
      alive = false;
      clearInterval(poll);
      window.removeEventListener("online", onOnline);
      if (channel) db.removeChannel(channel);
    };
  }, [code]);

  // Lets a page show its own change right away, before the realtime echo arrives.
  function patch(fields) {
    setRoom((r) => (r ? { ...r, ...fields } : r));
  }

  return { room, status, patch };
}

export async function sendControl(code, token, action, index) {
  const res = await fetch("/api/control", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, token, action, index }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Couldn't reach the screen.");
  return json;
}
