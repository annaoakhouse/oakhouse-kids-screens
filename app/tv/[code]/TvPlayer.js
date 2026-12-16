"use client";
import { useEffect, useRef, useState } from "react";
import { useRoom, sendControl } from "@/lib/useRoom";
import SlideVideo from "./SlideVideo";

const NEXT_KEYS = new Set(["ArrowRight", "PageDown", "MediaTrackNext"]);
const PREV_KEYS = new Set(["ArrowLeft", "PageUp", "MediaTrackPrevious"]);
const OK_KEYS = new Set(["Enter", " ", "MediaPlayPause", "MediaPlay", "MediaPause"]);
const QR_KEYS = new Set(["ArrowUp", "ArrowDown"]);
// Older TV browsers sometimes only report keyCode.
const KEYCODE = {
  39: "ArrowRight", 37: "ArrowLeft", 13: "Enter", 32: " ", 38: "ArrowUp", 40: "ArrowDown",
  33: "PageUp", 34: "PageDown", 179: "MediaPlayPause", 415: "MediaPlay", 19: "MediaPause",
};

export default function TvPlayer({ code, name, token, qr }) {
  const { room, status, patch } = useRoom(code);
  const [showQr, setShowQr] = useState(true);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const qrTimer = useRef();
  const lesson = room?.lesson;
  const slides = lesson?.slides || [];
  const index = Math.min(room?.slideIndex || 0, Math.max(slides.length - 1, 0));
  const videos = slides[index]?.videos || [];
  const hasVideo = videos.some((v) => v.kind === "youtube" || v.status === "ready");

  function flashQr(ms = 12000) {
    setShowQr(true);
    clearTimeout(qrTimer.current);
    qrTimer.current = setTimeout(() => setShowQr(false), ms);
  }

  // Show the "scan to control" code whenever a new lesson arrives.
  useEffect(() => {
    flashQr();
    return () => clearTimeout(qrTimer.current);
  }, [lesson?.id]);

  // Download every slide image up front so the lesson survives a Wi-Fi drop.
  // (Videos stream when their slide comes up, so they do need the internet.)
  useEffect(() => {
    slides.forEach((s) => {
      const img = new Image();
      img.src = s.url;
    });
  }, [lesson?.id]);

  // Ask the browser not to dim the screen (supported on newer browsers only).
  useEffect(() => {
    let lock;
    async function grab() {
      try {
        lock = await navigator.wakeLock?.request("screen");
      } catch {}
    }
    grab();
    const onVis = () => document.visibilityState === "visible" && grab();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      lock?.release?.().catch(() => {});
    };
  }, []);

  // TV remote: arrows change slides, OK plays/pauses a video (or moves on), up/down shows the QR code.
  useEffect(() => {
    function onKey(e) {
      let key = e.key && e.key !== "Unidentified" ? e.key : KEYCODE[e.keyCode];
      if (QR_KEYS.has(key)) {
        e.preventDefault();
        showQr ? setShowQr(false) : flashQr(20000);
        return;
      }
      if (!slides.length) return;
      if (OK_KEYS.has(key)) {
        e.preventDefault();
        if (hasVideo) {
          const action = room.videoPlaying ? "pause" : "play";
          patch({ videoPlaying: !room.videoPlaying });
          sendControl(code, token, action).catch(() => {});
          return;
        }
        key = "ArrowRight";
      }
      let action;
      if (NEXT_KEYS.has(key)) action = "next";
      else if (PREV_KEYS.has(key)) action = "prev";
      if (!action) return;
      e.preventDefault();
      const nextIndex = action === "next" ? Math.min(index + 1, slides.length - 1) : Math.max(index - 1, 0);
      if (nextIndex === index) return;
      patch({ slideIndex: nextIndex, blank: false, videoPlaying: false });
      sendControl(code, token, action).catch(() => {});
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [code, token, index, slides.length, showQr, hasVideo, room?.videoPlaying]);

  // Keep showing slides through a network blip; only fall back to the welcome screen with no lesson.
  const idle = !room || !slides.length;

  if (idle) {
    return (
      <main className="tv">
        <div className="tv-idle">
          <div>
            <img className="logo" src="/brand/wordmark.png" alt="Oakhouse Kids" />
            <h1>{name}</h1>
            <p>
              {status === "loading"
                ? "Connecting…"
                : status === "offline"
                ? "Reconnecting to the internet…"
                : "Waiting for today's slides."}
            </p>
          </div>
          <div className="qr-box">
            <img src={qr} alt="QR code for the phone remote" />
            <span>Leaders: scan to control this screen</span>
          </div>
        </div>
      </main>
    );
  }

  // Only the current slide and its neighbours are kept on the page, to go easy on TV memory.
  const visible = [index - 1, index, index + 1].filter((i) => i >= 0 && i < slides.length);
  const aspect = lesson.aspect || 16 / 9;

  return (
    <main className="tv">
      <div className="tv-stage" style={{ "--ar": aspect }}>
        {visible.map((i) => (
          <img
            key={`${lesson.id}-${i}`}
            className={`tv-slide ${i === index && !room.blank ? "on" : ""}`}
            src={slides[i].url}
            alt={`Slide ${i + 1}`}
          />
        ))}
        {!room.blank &&
          videos.map((v, vi) => (
            <SlideVideo
              key={`${lesson.id}-${index}-${vi}-${v.status}`}
              video={v}
              playing={room.videoPlaying}
              nonce={room.videoNonce}
              onSoundBlocked={() => setSoundBlocked(true)}
            />
          ))}
        {/* Start buffering the next slide's video so it begins without a wait. */}
        {(slides[index + 1]?.videos || [])
          .filter((v) => v.kind === "file" && v.src)
          .map((v) => (
            <video key={`pre-${v.src}`} src={v.src} preload="auto" muted style={{ display: "none" }} />
          ))}
      </div>
      <div className={`tv-qr-corner ${showQr && !room.blank ? "on" : ""}`}>
        <img src={qr} alt="" />
        <span>Scan to control</span>
      </div>
      {status === "offline" && <div className="tv-status">Offline – slides still work</div>}
      {soundBlocked && hasVideo && !room.blank && (
        <div className="tv-status tv-status-right">This TV's browser blocked sound – see the setup guide</div>
      )}
    </main>
  );
}
