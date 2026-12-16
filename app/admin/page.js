"use client";
import { useCallback, useEffect, useState } from "react";
import AdminHeader from "./AdminHeader";

export default function Admin() {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [newRoom, setNewRoom] = useState("");
  const [adding, setAdding] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/rooms", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Couldn't load rooms.");
      setData(json);
      setLoadError("");
    } catch (e) {
      setLoadError(e.message);
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 10000); // keeps the "now showing" previews current
    return () => clearInterval(t);
  }, [refresh]);

  async function addRoom(e) {
    e.preventDefault();
    if (!newRoom.trim()) return;
    setAdding(true);
    const res = await fetch("/api/admin/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newRoom }),
    });
    setAdding(false);
    if (res.ok) {
      setNewRoom("");
      refresh();
    } else {
      const json = await res.json().catch(() => ({}));
      setLoadError(json.error || "Couldn't add the room.");
    }
  }

  return (
    <>
      <AdminHeader title="Classroom Screens" subtitle="Put a Google Slides deck on any classroom TV" />

      <main className="wrap">
        <div className="notice">
          <strong>Before you paste a link:</strong> share the Google Slides deck (Viewer is enough) with{" "}
          <code>{data?.serviceAccount || "the app's service account"}</code>. Sharing the whole Kids Ministry
          folder with it once means you never have to think about this again.
        </div>

        {loadError && (
          <p className="err">
            {loadError} <a href="/admin/setup">Open the setup check</a> to see what&apos;s missing.
          </p>
        )}

        <div className="rooms">
          {data?.rooms.map((room) => (
            <RoomCard key={room.id} room={room} onChange={refresh} />
          ))}
        </div>

        <form className="add-room" onSubmit={addRoom} style={{ marginBottom: 48 }}>
          <input
            id="new-room"
            placeholder="New room name, e.g. Kids – Room 3"
            value={newRoom}
            onChange={(e) => setNewRoom(e.target.value)}
          />
          <button className="btn quiet" disabled={adding}>
            {adding ? "Adding…" : "Add a room"}
          </button>
        </form>
      </main>
    </>
  );
}

function RoomCard({ room, onChange }) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  // Copies a lesson's Google Drive videos one at a time, showing progress.
  async function copyVideos(lessonId, intro, retry = false) {
    let first = true;
    for (let guard = 0; guard < 50; guard++) {
      const res = await fetch("/api/admin/videos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lessonId, retry: retry && first }),
      });
      first = false;
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ ok: false, text: json.error || "Copying videos stopped. Try again." });
        return;
      }
      onChange();
      if (!json.remaining) {
        const failed = json.failed?.length || 0;
        setMsg(
          failed
            ? { ok: false, text: `${intro} ${failed} video${failed > 1 ? "s" : ""} couldn't be copied; see below.` }
            : { ok: true, text: `${intro} All videos are ready.` }
        );
        return;
      }
      const done = json.total - json.remaining;
      setMsg({ ok: true, text: `${intro} Copying videos from Google Drive (${done} of ${json.total} done)…` });
    }
  }

  async function load(url) {
    setBusy(true);
    setMsg({ ok: true, text: "Turning slides into TV images… this takes a few seconds per 10 slides." });
    const res = await fetch("/api/admin/lessons", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: room.id, slidesUrl: url }),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      const intro = `“${json.title}” is on the screen now (${json.count} slides).`;
      setMsg({ ok: true, text: intro });
      setLink("");
      onChange();
      if (json.pendingVideos) await copyVideos(json.lessonId, intro);
    } else {
      setMsg({ ok: false, text: json.error || "Couldn't load that deck." });
    }
    setBusy(false);
  }

  async function finishVideos(retry) {
    setBusy(true);
    await copyVideos(room.lesson.id, "", retry);
    setBusy(false);
  }

  const vids = room.lesson?.videos;

  async function remove() {
    if (!window.confirm?.(`Remove ${room.name}? Its TV will stop showing slides.`)) return;
    await fetch("/api/admin/rooms", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: room.id }),
    });
    onChange();
  }

  return (
    <section className="room">
      <div className="room-preview">
        {room.lesson?.currentSlide ? (
          <>
            <img src={room.lesson.currentSlide} alt={`Now showing in ${room.name}`} />
            <span className="live">
              {room.blank ? "Screen blanked" : `Slide ${room.slideIndex + 1} of ${room.lesson.count}`}
            </span>
          </>
        ) : (
          <span>No slides yet</span>
        )}
      </div>

      <div className="room-body">
        <div className="room-head">
          <h2>{room.name}</h2>
          <span className="room-code" title="Room code">
            {room.code}
          </span>
        </div>

        <div className="lesson-line">
          {room.lesson ? (
            <>
              Showing <strong>{room.lesson.title}</strong>
            </>
          ) : (
            "Paste a Google Slides link to get started."
          )}
        </div>

        {room.nextUp && (
          <p className="lesson-line next-up">
            {room.nextUp.status === "live" ? "Scheduled now: " : "Next up: "}
            <strong>{room.nextUp.title}</strong>,{" "}
            {room.nextUp.status === "live" ? "until " : "live "}
            {new Date(room.nextUp.status === "live" ? room.nextUp.archiveAt : room.nextUp.liveFrom).toLocaleString(undefined, {
              weekday: "short",
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}{" "}
            · <a href="/admin/schedule">Schedule</a>
          </p>
        )}

        <form
          className="load"
          onSubmit={(e) => {
            e.preventDefault();
            if (link.trim()) load(link);
          }}
        >
          <input
            id={`link-${room.id}`}
            placeholder="Paste Google Slides link"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            disabled={busy}
          />
          <button className="btn" disabled={busy || !link.trim()}>
            {busy ? "Loading…" : "Show on TV"}
          </button>
        </form>

        {room.lesson && (
          <button className="btn quiet" disabled={busy} onClick={() => load(room.lesson.sourceUrl)}>
            Pull in latest edits from Google Slides
          </button>
        )}

        {msg && <p className={msg.ok ? "ok" : "err"}>{msg.text}</p>}

        {vids && vids.youtube + vids.files > 0 && (
          <p className="lesson-line">
            Videos: {vids.youtube > 0 && `${vids.youtube} from YouTube`}
            {vids.youtube > 0 && vids.files > 0 && ", "}
            {vids.files > 0 && `${vids.files} from Google Drive`}
            {vids.pending > 0 && ` · ${vids.pending} still to copy`}
          </p>
        )}

        {!busy && vids?.pending > 0 && (
          <button className="btn quiet" onClick={() => finishVideos(false)}>
            Finish preparing videos
          </button>
        )}

        {(room.lesson?.warnings?.length > 0 || vids?.problems?.length > 0) && (
          <ul className="warn">
            {room.lesson.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
            {vids.problems.map((p, i) => (
              <li key={i}>
                Slide {p.slide} video: {p.text}
              </li>
            ))}
          </ul>
        )}

        {!busy && vids?.problems?.some((p) => p.failed) && (
          <button className="btn quiet" onClick={() => finishVideos(true)}>
            Try failed videos again
          </button>
        )}

        <div className="links">
          <ShortLink room={room} onChange={onChange} />
          <div>
            Full TV address: <a href={room.tvUrl} target="_blank" rel="noreferrer">{room.tvUrl}</a>
          </div>
          {room.remoteUrl && (
            <div>
              Leader remote: <a href={room.remoteUrl} target="_blank" rel="noreferrer">open remote</a> (or scan
              the code on the TV)
            </div>
          )}
        </div>
      </div>

      <div className="room-foot">
        <span>Type the short link once in the TV&apos;s browser and bookmark it.</span>
        <button className="btn danger" onClick={remove}>
          Remove
        </button>
      </div>
    </section>
  );
}

// The room's short link (e.g. oakhouse.link/tv2), with an inline editor.
function ShortLink({ room, onChange }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(room.shortLink || "");
  const [saving, setSaving] = useState(false);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    await fetch("/api/admin/rooms", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: room.id, shortLink: value }),
    });
    setSaving(false);
    setEditing(false);
    onChange();
  }

  if (editing) {
    return (
      <form className="short-edit" onSubmit={save}>
        <input
          id={`short-${room.id}`}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="oakhouse.link/tv1"
          aria-label="Short link"
        />
        <button className="btn quiet" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        <button type="button" className="btn danger" onClick={() => setEditing(false)}>Cancel</button>
      </form>
    );
  }

  return (
    <div className="short-link">
      Short link:{" "}
      {room.shortLink ? (
        <a href={`https://${room.shortLink}`} target="_blank" rel="noreferrer">
          <strong>{room.shortLink}</strong>
        </a>
      ) : (
        <span>none yet</span>
      )}{" "}
      <button
        type="button"
        className="linkish"
        onClick={() => {
          setValue(room.shortLink || "");
          setEditing(true);
        }}
      >
        {room.shortLink ? "Edit" : "Add"}
      </button>
    </div>
  );
}
