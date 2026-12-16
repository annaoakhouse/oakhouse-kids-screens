"use client";
import { useEffect, useRef } from "react";

// One video, placed over the slide image exactly where it sits in Google Slides.
// `playing` and `nonce` come from the room: nonce changes mean "start again from the top".
export default function SlideVideo({ video, playing, nonce, onSoundBlocked }) {
  const style = {
    left: `${video.box.x}%`,
    top: `${video.box.y}%`,
    width: `${video.box.w}%`,
    height: `${video.box.h}%`,
  };
  if (video.kind === "youtube") {
    return <YouTubeVideo video={video} playing={playing} nonce={nonce} onSoundBlocked={onSoundBlocked} style={style} />;
  }
  if (video.status !== "ready" || !video.src) return null; // the slide image shows the video's first frame meanwhile
  return <FileVideo video={video} playing={playing} nonce={nonce} onSoundBlocked={onSoundBlocked} style={style} />;
}

function FileVideo({ video, playing, nonce, onSoundBlocked, style }) {
  const ref = useRef(null);
  const start = video.start || 0;

  function play() {
    const el = ref.current;
    if (!el) return;
    el.play().catch(() => {
      // This TV's browser won't start a video with sound; play it muted instead.
      el.muted = true;
      onSoundBlocked?.();
      el.play().catch(() => {});
    });
  }

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const toStart = () => {
      try {
        el.currentTime = start;
      } catch {}
    };
    if (el.readyState >= 1) toStart();
    else el.addEventListener("loadedmetadata", toStart, { once: true });
  }, [nonce, start]);

  useEffect(() => {
    if (playing) play();
    else ref.current?.pause();
  }, [playing, nonce]);

  return (
    <video
      ref={ref}
      className="tv-video"
      style={style}
      src={video.src}
      preload="auto"
      playsInline
      muted={video.mute}
      onTimeUpdate={(e) => {
        if (video.end && e.currentTarget.currentTime >= video.end) e.currentTarget.pause();
      }}
    />
  );
}

let ytReady;
function loadYouTube() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!ytReady) {
    ytReady = new Promise((resolve) => {
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        previous?.();
        resolve(window.YT);
      };
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(s);
    });
  }
  return ytReady;
}

function YouTubeVideo({ video, playing, nonce, onSoundBlocked, style }) {
  const holder = useRef(null);
  const player = useRef(null);
  const ready = useRef(false);
  const latest = useRef({ playing, onSoundBlocked });
  latest.current = { playing, onSoundBlocked };
  const start = Math.floor(video.start || 0);

  useEffect(() => {
    let cancelled = false;
    // YouTube swaps this element for its own iframe, so React never touches it.
    const target = document.createElement("div");
    holder.current.appendChild(target);

    loadYouTube().then((YT) => {
      if (cancelled) return;
      player.current = new YT.Player(target, {
        host: "https://www.youtube-nocookie.com",
        videoId: video.youtubeId,
        width: "100%",
        height: "100%",
        playerVars: {
          controls: 0,
          rel: 0,
          playsinline: 1,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          start,
          ...(video.end ? { end: Math.ceil(video.end) } : {}),
        },
        events: {
          onReady: (e) => {
            ready.current = true;
            if (video.mute) e.target.mute();
            if (latest.current.playing) e.target.playVideo();
          },
          onAutoplayBlocked: (e) => {
            e.target.mute();
            e.target.playVideo();
            latest.current.onSoundBlocked?.();
          },
        },
      });
    });

    return () => {
      cancelled = true;
      try {
        player.current?.destroy();
      } catch {}
      player.current = null;
      ready.current = false;
      target.remove();
    };
  }, [video.youtubeId]);

  useEffect(() => {
    const p = player.current;
    if (!ready.current || !p) return;
    p.seekTo(start, true);
    if (playing) p.playVideo();
    else p.pauseVideo();
  }, [nonce]);

  useEffect(() => {
    const p = player.current;
    if (!ready.current || !p) return;
    if (playing) p.playVideo();
    else p.pauseVideo();
  }, [playing]);

  return <div ref={holder} className="tv-video tv-yt" style={style} />;
}
