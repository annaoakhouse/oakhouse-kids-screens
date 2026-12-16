"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import AdminHeader from "../AdminHeader";

// "09:00" -> "9:00 AM"
function prettyTime(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
// "9:00 am", "10:45", "6:30pm" -> "09:00" / "10:45" / "18:30"
function parseTime(text) {
  const m = String(text).trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  if (m[3]?.startsWith("p") && h < 12) h += 12;
  if (m[3]?.startsWith("a") && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}
// Next Sunday (or today, if it's Sunday) as YYYY-MM-DD in local time.
function nextSunday() {
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function ago(iso) {
  if (!iso) return null;
  const mins = Math.round((Date.now() - new Date(iso)) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const h = Math.round(mins / 60);
  return h < 48 ? `${h} hour${h === 1 ? "" : "s"} ago` : `${Math.round(h / 24)} days ago`;
}

const STATUS = {
  scheduled: ["Scheduled", "st-scheduled"],
  prepared: ["Ready", "st-ready"],
  live: ["On screen", "st-live"],
  done: ["Done", "st-done"],
  error: ["Needs attention", "st-error"],
};

export default function Schedule() {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [link, setLink] = useState("");
  const [date, setDate] = useState(nextSunday());
  const [time, setTime] = useState("");
  const [rooms, setRooms] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [editingTimes, setEditingTimes] = useState(false);
  const [timesText, setTimesText] = useState("");
  const [rowBusy, setRowBusy] = useState({});
  const [rowMsg, setRowMsg] = useState({});

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/schedule", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Couldn't load the schedule.");
      setData(json);
      setLoadError("");
      setTime((t) => t || json.serviceTimes[0] || "09:00");
    } catch (e) {
      setLoadError(e.message);
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 30000);
    return () => clearInterval(t);
  }, [refresh]);

  const roomName = useMemo(() => Object.fromEntries((data?.rooms || []).map((r) => [r.id, r.name])), [data]);

  const now = Date.now();
  const upcoming = (data?.items || []).filter((i) => new Date(i.starts_at).getTime() > now - 3 * 3600000 && i.status !== "done");
  const past = (data?.items || []).filter((i) => !upcoming.includes(i)).reverse();

  const byDay = [];
  for (const item of upcoming) {
    const day = new Date(item.starts_at).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    const group = byDay.find((g) => g.day === day);
    group ? group.items.push(item) : byDay.push({ day, items: [item] });
  }

  async function add(e) {
    e.preventDefault();
    setMsg(null);
    if (!link.trim()) return setMsg({ ok: false, text: "Paste a Google Slides link." });
    if (!rooms.length) return setMsg({ ok: false, text: "Pick at least one room." });
    const startsAt = new Date(`${date}T${time}:00`); // the browser's own time zone
    setBusy(true);
    const res = await fetch("/api/admin/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slidesUrl: link, startsAt: startsAt.toISOString(), roomIds: rooms }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: json.error || "Couldn't add that." });
    setMsg({
      ok: true,
      text: `“${json.title}” is scheduled for ${startsAt.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`,
    });
    setLink("");
    refresh();
  }

  async function act(item, action) {
    if (action === "remove" && !window.confirm?.(`Remove “${item.title}” from the schedule?`)) return;
    setRowBusy((b) => ({ ...b, [item.id]: action }));
    setRowMsg((m) => ({ ...m, [item.id]: null }));
    const res = await fetch("/api/admin/schedule", {
      method: action === "remove" ? "DELETE" : "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, action }),
    });
    const json = await res.json().catch(() => ({}));
    setRowBusy((b) => ({ ...b, [item.id]: null }));
    if (!res.ok) setRowMsg((m) => ({ ...m, [item.id]: json.error || "That didn't work." }));
    refresh();
  }

  async function saveTimes() {
    const parsed = timesText.split(/[,;\n]+/).map(parseTime).filter(Boolean);
    const res = await fetch("/api/admin/schedule", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serviceTimes: parsed }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg({ ok: false, text: json.error });
    setEditingTimes(false);
    setTime(json.serviceTimes[0]);
    refresh();
  }

  const lastRunAgo = ago(data?.lastRun);
  const schedulerOk = data?.lastRun && Date.now() - new Date(data.lastRun) < 20 * 60000;
  const allRooms = data?.rooms?.length > 0 && rooms.length === data.rooms.length;

  return (
    <>
      <AdminHeader title="Schedule" subtitle="Plan lessons ahead. They go on the TVs by themselves." />

      <main className="wrap schedule">
        {loadError && <p className="err">{loadError}</p>}

        <p className={`scheduler-line ${data && !schedulerOk ? "bad" : ""}`}>
          {!data
            ? "Loading…"
            : schedulerOk
            ? `Automatic scheduler is running (last checked ${lastRunAgo}).`
            : data.lastRun
            ? `Automatic scheduler hasn't checked in since ${lastRunAgo}. Open the Setup check.`
            : "Automatic scheduler hasn't run yet. It starts within 5 minutes of this page first loading; check back shortly."}
        </p>

        <section className="panel">
          <h2>Schedule a lesson</h2>
          <p className="lesson-line">
            Slides are prepared the evening before and go on screen {data?.liveMinutesBefore || 30} minutes before the
            start time. Edits made in Google Slides before then are picked up automatically.
          </p>
          <form className="sched-form" onSubmit={add}>
            <label className="field wide">
              <span>Google Slides link</span>
              <input id="sched-link" placeholder="Paste Google Slides link" value={link} onChange={(e) => setLink(e.target.value)} />
            </label>

            <label className="field">
              <span>Date</span>
              <input id="sched-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>

            <div className="field">
              <span>Start time</span>
              <div className="chips">
                {(data?.serviceTimes || []).map((t) => (
                  <button type="button" key={t} className={`chip ${time === t ? "on" : ""}`} onClick={() => setTime(t)}>
                    {prettyTime(t)}
                  </button>
                ))}
                <input
                  id="sched-time"
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  aria-label="Other time"
                />
              </div>
              {!editingTimes ? (
                <button
                  type="button"
                  className="linkish"
                  onClick={() => {
                    setTimesText((data?.serviceTimes || []).map(prettyTime).join(", "));
                    setEditingTimes(true);
                  }}
                >
                  Change service times
                </button>
              ) : (
                <div className="times-edit">
                  <input id="service-times" value={timesText} onChange={(e) => setTimesText(e.target.value)} placeholder="9:00 AM, 10:45 AM" />
                  <button type="button" className="btn quiet" onClick={saveTimes}>Save</button>
                </div>
              )}
            </div>

            <div className="field wide">
              <span>Rooms</span>
              <div className="chips">
                <button
                  type="button"
                  className={`chip ${allRooms ? "on" : ""}`}
                  onClick={() => setRooms(allRooms ? [] : (data?.rooms || []).map((r) => r.id))}
                >
                  All rooms
                </button>
                {(data?.rooms || []).map((r) => {
                  const on = rooms.includes(r.id);
                  return (
                    <button
                      type="button"
                      key={r.id}
                      className={`chip ${on ? "on" : ""}`}
                      onClick={() => setRooms((list) => (on ? list.filter((x) => x !== r.id) : [...list, r.id]))}
                    >
                      {r.name}
                    </button>
                  );
                })}
                {data && !data.rooms.length && <span className="lesson-line">Add rooms on the Rooms page first.</span>}
              </div>
            </div>

            <div className="field wide">
              <button className="btn" disabled={busy}>{busy ? "Checking the deck…" : "Add to schedule"}</button>
              {msg && <p className={msg.ok ? "ok" : "err"}>{msg.text}</p>}
            </div>
          </form>
        </section>

        <section className="panel">
          <h2>Coming up</h2>
          {data && !byDay.length && <p className="lesson-line">Nothing scheduled yet.</p>}
          {byDay.map((g) => (
            <div key={g.day} className="day">
              <h3>{g.day}</h3>
              {g.items.map((item) => {
                const [label, cls] = STATUS[item.status] || STATUS.scheduled;
                const when = new Date(item.starts_at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
                const busyHere = rowBusy[item.id];
                return (
                  <div key={item.id} className="sched-row">
                    <div className="sched-time">{when}</div>
                    <div className="sched-main">
                      <div className="sched-title">
                        <a href={item.slides_url} target="_blank" rel="noreferrer">{item.title}</a>
                        <span className={`status ${cls}`}>{label}</span>
                      </div>
                      <div className="lesson-line">
                        {item.room_ids.map((id) => roomName[id] || "Removed room").join(" · ")}
                        {item.slideCount ? ` · ${item.slideCount} slides` : ""}
                        {item.videosPending ? ` · copying ${item.videosPending} video${item.videosPending > 1 ? "s" : ""}` : ""}
                        {item.videoProblems ? ` · ${item.videoProblems} video problem${item.videoProblems > 1 ? "s" : ""}` : ""}
                      </div>
                      {item.error && <p className="err">{item.error}</p>}
                      {rowMsg[item.id] && <p className="err">{rowMsg[item.id]}</p>}
                    </div>
                    <div className="sched-actions">
                      <button className="btn quiet" disabled={!!busyHere} onClick={() => act(item, "show")}>
                        {busyHere === "show" ? "Working…" : "Show now"}
                      </button>
                      {item.status !== "live" && (
                        <button className="btn quiet" disabled={!!busyHere} onClick={() => act(item, "prepare")}>
                          {busyHere === "prepare" ? "Preparing…" : item.status === "scheduled" ? "Prepare now" : "Refresh"}
                        </button>
                      )}
                      <button className="btn danger" disabled={!!busyHere} onClick={() => act(item, "remove")}>
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </section>

        {past.length > 0 && (
          <details className="panel past">
            <summary>Past week ({past.length})</summary>
            {past.map((item) => (
              <div key={item.id} className="sched-row">
                <div className="sched-time">
                  {new Date(item.starts_at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}
                </div>
                <div className="sched-main">
                  <div className="sched-title">
                    {item.title}
                    <span className={`status ${(STATUS[item.status] || STATUS.done)[1]}`}>{(STATUS[item.status] || STATUS.done)[0]}</span>
                  </div>
                  {item.error && <p className="err">{item.error}</p>}
                </div>
              </div>
            ))}
          </details>
        )}
      </main>
    </>
  );
}
