"use client";
import { useEffect, useRef, useState } from "react";
import { useRoom, sendControl } from "@/lib/useRoom";

export default function Remote({ code, token }) {
  const { room, status, patch } = useRoom(code);
  const [error, setError] = useState("");
  const stripRef = useRef(null);

  const slides = room?.lesson?.slides || [];
  const index = Math.min(room?.slideIndex || 0, Math.max(slides.length - 1, 0));
  const current = slides[index];
  const videos = current?.videos || [];
  const playable = videos.filter((v) => v.kind === "youtube" || v.status === "ready");
  const waiting = videos.filter((v) => v.kind === "file" && v.status === "pending");
  const broken = videos.filter((v) => v.status === "error");

  // Keep the current slide centred in the thumbnail strip.
  useEffect(() => {
    stripRef.current
      ?.querySelector(".cur")
      ?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [index, slides.length]);

  async function act(action, goto) {
    setError("");
    if (action === "next") patch({ slideIndex: Math.min(index + 1, slides.length - 1), blank: false });
    if (action === "prev") patch({ slideIndex: Math.max(index - 1, 0), blank: false });
    if (action === "goto") patch({ slideIndex: goto, blank: false });
    if (action === "blank") patch({ blank: true });
    if (action === "unblank") patch({ blank: false });
    if (action === "play") patch({ videoPlaying: true });
    if (action === "pause") patch({ videoPlaying: false });
    if (action === "restart") patch({ videoPlaying: true });
    try {
      navigator.vibrate?.(15);
    } catch {}
    try {
      await sendControl(code, token, action, goto);
    } catch (e) {
      setError(e.message);
    }
  }

  if (!token) {
    return (
      <main className="remote">
        <p className="remote-msg">Scan the QR code on the classroom TV to open the remote.</p>
      </main>
    );
  }
  if (status === "loading") {
    return (
      <main className="remote">
        <p className="remote-msg">Connecting…</p>
      </main>
    );
  }
  if (status === "missing" || !room) {
    return (
      <main className="remote">
        <p className="remote-msg">This room couldn&apos;t be found. Scan the QR code on the TV again.</p>
      </main>
    );
  }

  return (
    <main className="remote">
      <header className="remote-head">
        <div className="badge">
          <img src="/brand/badge.png" alt="Oakhouse Kids" />
        </div>
        <h1>{room.name}</h1>
        {slides.length > 0 && (
          <span>
            Slide {index + 1} of {slides.length}
          </span>
        )}
      </header>

      {error && <div className="remote-err">{error}</div>}
      {status === "offline" && <div className="remote-err">Reconnecting… your taps may be delayed.</div>}

      {!slides.length ? (
        <p className="remote-msg">No slides are loaded for this room yet.</p>
      ) : (
        <>
          <div className="remote-now">
            <img src={current.url} alt={`Slide ${index + 1} – showing on the TV`} />
            {room.blank && <div className="blanked">Screen is blank</div>}
          </div>

          {playable.length > 0 && (
            <div className="remote-video">
              <button
                className={room.videoPlaying ? "on" : ""}
                onClick={() => act(room.videoPlaying ? "pause" : "play")}
              >
                {room.videoPlaying ? "❚❚  Pause video" : "▶  Play video"}
              </button>
              <button onClick={() => act("restart")}>↺  Restart</button>
            </div>
          )}
          {waiting.length > 0 && (
            <p className="remote-note">This slide&apos;s video is still being copied from Google Drive.</p>
          )}
          {broken.length > 0 && (
            <p className="remote-note">This slide&apos;s video couldn&apos;t be loaded. Let the slides creator know.</p>
          )}

          <div className={`remote-notes ${current.notes ? "" : "empty"}`}>
            {current.notes || "No speaker notes on this slide."}
          </div>

          <div className="strip" ref={stripRef} aria-label="Jump to a slide">
            {slides.map((s, i) => (
              <button
                key={s.url}
                className={i === index ? "cur" : ""}
                onClick={() => act("goto", i)}
                aria-label={`Go to slide ${i + 1}`}
              >
                <img src={s.url} alt="" loading="lazy" />
                <b>
                  {i + 1}
                  {s.videos?.length ? " ▶" : ""}
                </b>
              </button>
            ))}
          </div>

          <button
            className={`remote-blank ${room.blank ? "on" : ""}`}
            onClick={() => act(room.blank ? "unblank" : "blank")}
          >
            {room.blank ? "Show slides again" : "Blank the screen"}
          </button>

          <div className="remote-nav">
            <button className="back" onClick={() => act("prev")} disabled={index === 0}>
              ‹ Back
            </button>
            <button className="next" onClick={() => act("next")} disabled={index >= slides.length - 1}>
              Next ›
            </button>
          </div>
        </>
      )}
    </main>
  );
}
