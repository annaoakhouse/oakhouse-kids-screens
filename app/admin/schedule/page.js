"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import AdminHeader from "../AdminHeader";
import { serviceWeek, formatServices, parseServices } from "@/lib/serviceWeek";

// Date <-> the value of an <input type="datetime-local"> (browser's local time)
function toInput(d) {
  if (!d) return "";
  const x = new Date(d);
  const p = (n) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`;
}
const fromInput = (v) => (v ? new Date(v) : null);
const when = (d) =>
  new Date(d).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const shortDay = (d) => new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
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
  live: ["Live", "st-live"],
  archived: ["Archived", "st-done"],
  error: ["Needs attention", "st-error"],
};
const WEEK_LABELS = ["This week", "Next week", "Week after"];

export default function Schedule() {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [link, setLink] = useState("");
  const [liveFrom, setLiveFrom] = useState("");
  const [archiveAt, setArchiveAt] = useState("");
  const [week, setWeek] = useState(0);
  const [rooms, setRooms] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [editingServices, setEditingServices] = useState(false);
  const [servicesText, setServicesText] = useState("");
  const [rowBusy, setRowBusy] = useState({});
  const [rowMsg, setRowMsg] = useState({});
  const [editing, setEditing] = useState(null); // { id, liveFrom, archiveAt }

  const weeks = useMemo(
    () => (data ? [0, 1, 2].map((i) => serviceWeek(data.services, data.timeZone, i)).filter(Boolean) : []),
    [data]
  );

  function pickWeek(i) {
    const w = weeks[i];
    if (!w) return;
    setWeek(i);
    setLiveFrom(toInput(w.liveFrom));
    setArchiveAt(toInput(w.archiveAt));
  }

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/schedule", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Couldn't load the schedule.");
      setData(json);
      setLoadError("");
    } catch (e) {
      setLoadError(e.message);
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 30000);
    return () => clearInterval(t);
  }, [refresh]);

  // Fill in "this week" the first time the schedule loads.
  useEffect(() => {
    if (weeks.length && !liveFrom) pickWeek(0);
  }, [weeks]);

  const roomName = useMemo(() => Object.fromEntries((data?.rooms || []).map((r) => [r.id, r.name])), [data]);
  const items = data?.items || [];
  const live = items.filter((i) => i.status === "live");
  const upcoming = items.filter((i) => ["scheduled", "prepared", "error"].includes(i.status));
  const archived = items.filter((i) => i.status === "archived").reverse();

  async function add(e) {
    e.preventDefault();
    setMsg(null);
    if (!link.trim()) return setMsg({ ok: false, text: "Paste a Google Slides link." });
    if (!rooms.length) return setMsg({ ok: false, text: "Pick at least one room." });
    const l = fromInput(liveFrom);
    const a = fromInput(archiveAt);
    if (!l || !a) return setMsg({ ok: false, text: "Pick when it goes live and when it's archived." });
    setBusy(true);
    const res = await fetch("/api/admin/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slidesUrl: link, liveFrom: l.toISOString(), archiveAt: a.toISOString(), roomIds: rooms }),
    });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: json.error || "Couldn't add that." });
    setMsg({ ok: true, text: `“${json.title}” goes live ${when(l)} and is archived ${when(a)}.` });
    setLink("");
    refresh();
  }

  async function send(item, method, body) {
    setRowBusy((b) => ({ ...b, [item.id]: body.action || "save" }));
    setRowMsg((m) => ({ ...m, [item.id]: null }));
    const res = await fetch("/api/admin/schedule", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: item.id, ...body }),
    });
    const json = await res.json().catch(() => ({}));
    setRowBusy((b) => ({ ...b, [item.id]: null }));
    if (!res.ok) setRowMsg((m) => ({ ...m, [item.id]: json.error || "That didn't work." }));
    refresh();
    return res.ok;
  }

  async function remove(item) {
    if (!window.confirm?.(`Remove “${item.title}” from the schedule?${item.status === "live" ? " It will come off the TVs now." : ""}`)) return;
    send(item, "DELETE", {});
  }

  async function archiveNow(item) {
    if (!window.confirm?.(`Archive “${item.title}” now? It will come off the TVs.`)) return;
    send(item, "PATCH", { action: "archive" });
  }

  async function saveEdit(item) {
    const ok = await send(item, "PATCH", {
      liveFrom: fromInput(editing.liveFrom)?.toISOString(),
      archiveAt: fromInput(editing.archiveAt)?.toISOString(),
    });
    if (ok) setEditing(null);
  }

  async function saveServices() {
    const parsed = parseServices(servicesText);
    if (parsed.error) return setMsg({ ok: false, text: parsed.error });
    const res = await fetch("/api/admin/schedule", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ services: parsed.services, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg({ ok: false, text: json.error });
    setEditingServices(false);
    setLiveFrom("");
    refresh();
  }

  const schedulerOk = data?.lastRun && Date.now() - new Date(data.lastRun) < 20 * 60000;
  const allRooms = data?.rooms?.length > 0 && rooms.length === data.rooms.length;

  function renderRow(item) {
    const [label, cls] = STATUS[item.status] || STATUS.scheduled;
    const b = rowBusy[item.id];
    const isEditing = editing?.id === item.id;
    return (
      <div key={item.id} className="sched-row">
        <div className="sched-main">
          <div className="sched-title">
            <a href={item.slides_url} target="_blank" rel="noreferrer">{item.title}</a>
            <span className={`status ${cls}`}>{label}</span>
          </div>
          {!isEditing ? (
            <div className="window">
              <span><b>Live</b> {when(item.live_from)}</span>
              <span aria-hidden="true">→</span>
              <span><b>Archive</b> {when(item.archive_at)}</span>
            </div>
          ) : (
            <div className="window-edit">
              <label className="field">
                <span>Goes live</span>
                <input type="datetime-local" value={editing.liveFrom} onChange={(e) => setEditing({ ...editing, liveFrom: e.target.value })} />
              </label>
              <label className="field">
                <span>Archives</span>
                <input type="datetime-local" value={editing.archiveAt} onChange={(e) => setEditing({ ...editing, archiveAt: e.target.value })} />
              </label>
              <div className="field">
                <span>&nbsp;</span>
                <div className="chips">
                  <button className="btn" disabled={!!b} onClick={() => saveEdit(item)}>{b ? "Saving…" : "Save"}</button>
                  <button className="btn danger" onClick={() => setEditing(null)}>Cancel</button>
                </div>
              </div>
            </div>
          )}
          <div className="lesson-line">
            {item.room_ids.map((id) => roomName[id] || "Removed room").join(" · ")}
            {item.slideCount ? ` · ${item.slideCount} slides` : ""}
            {item.videosPending ? ` · copying ${item.videosPending} video${item.videosPending > 1 ? "s" : ""}` : ""}
            {item.videoProblems ? ` · ${item.videoProblems} video problem${item.videoProblems > 1 ? "s" : ""}` : ""}
          </div>
          {item.error && <p className="err">{item.error}</p>}
          {rowMsg[item.id] && <p className="err">{rowMsg[item.id]}</p>}
        </div>
        {!isEditing && (
          <div className="sched-actions">
            {item.status === "live" ? (
              <>
                <button className="btn quiet" disabled={!!b} onClick={() => send(item, "PATCH", { action: "show" })}>
                  {b === "show" ? "Updating…" : "Update TVs now"}
                </button>
                <button className="btn quiet" disabled={!!b} onClick={() => archiveNow(item)}>Archive now</button>
              </>
            ) : item.status !== "archived" ? (
              <>
                <button className="btn quiet" disabled={!!b} onClick={() => send(item, "PATCH", { action: "show" })}>
                  {b === "show" ? "Working…" : "Go live now"}
                </button>
                <button className="btn quiet" disabled={!!b} onClick={() => send(item, "PATCH", { action: "prepare" })}>
                  {b === "prepare" ? "Preparing…" : item.status === "scheduled" ? "Prepare now" : "Refresh"}
                </button>
              </>
            ) : null}
            <button
              className="btn quiet"
              disabled={!!b}
              onClick={() => setEditing({ id: item.id, liveFrom: toInput(item.live_from), archiveAt: toInput(item.archive_at) })}
            >
              {item.status === "archived" ? "Reschedule" : "Change times"}
            </button>
            <button className="btn danger" disabled={!!b} onClick={() => remove(item)}>Remove</button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <AdminHeader title="Schedule" subtitle="Plan each week's lesson once. It goes on the TVs by itself." />

      <main className="wrap schedule">
        {loadError && <p className="err">{loadError}</p>}

        <p className={`scheduler-line ${data && !schedulerOk ? "bad" : ""}`}>
          {!data
            ? "Loading…"
            : schedulerOk
            ? `Automatic scheduler is running (last checked ${ago(data.lastRun)}).`
            : data.lastRun
            ? `Automatic scheduler hasn't checked in since ${ago(data.lastRun)}. Open the Setup check.`
            : "Automatic scheduler hasn't run yet. Check back in 5 minutes."}
        </p>

        <section className="panel">
          <h2>Schedule a lesson</h2>
          <p className="lesson-line">
            A lesson stays on its TVs from its live time to its archive time. Thirty minutes before each service, the TVs
            go back to slide 1 and pick up any edits made in Google Slides.
          </p>

          <form className="sched-form" onSubmit={add}>
            <label className="field wide">
              <span>Google Slides link</span>
              <input id="sched-link" placeholder="Paste Google Slides link" value={link} onChange={(e) => setLink(e.target.value)} />
            </label>

            <div className="field wide">
              <span>Which week</span>
              <div className="chips">
                {weeks.map((w, i) => (
                  <button type="button" key={i} className={`chip ${week === i ? "on" : ""}`} onClick={() => pickWeek(i)}>
                    {WEEK_LABELS[i]} · {shortDay(w.firstService)}–{shortDay(w.lastService)}
                  </button>
                ))}
              </div>
            </div>

            <label className="field">
              <span>Goes live</span>
              <input id="sched-live" type="datetime-local" value={liveFrom} onChange={(e) => { setLiveFrom(e.target.value); setWeek(-1); }} />
            </label>
            <label className="field">
              <span>Archives</span>
              <input id="sched-archive" type="datetime-local" value={archiveAt} onChange={(e) => { setArchiveAt(e.target.value); setWeek(-1); }} />
            </label>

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

          <div className="services-line">
            {!editingServices ? (
              <>
                <span>
                  Services: <b>{data ? formatServices(data.services) : "…"}</b>
                </span>
                <button
                  type="button"
                  className="linkish"
                  onClick={() => {
                    setServicesText(formatServices(data.services));
                    setEditingServices(true);
                  }}
                >
                  Change
                </button>
              </>
            ) : (
              <div className="times-edit">
                <input id="services" value={servicesText} onChange={(e) => setServicesText(e.target.value)} placeholder="Thu 6:00 PM, Sun 8:30 AM, Sun 10:45 AM" />
                <button type="button" className="btn quiet" onClick={saveServices}>Save</button>
                <button type="button" className="btn danger" onClick={() => setEditingServices(false)}>Cancel</button>
                <p className="lesson-line">List the week's first service first. "This week" runs from 30 minutes before the first service to 1 hour 45 minutes after the last.</p>
              </div>
            )}
          </div>
        </section>

        {live.length > 0 && (
          <section className="panel">
            <h2>Live now</h2>
            {live.map(renderRow)}
          </section>
        )}

        <section className="panel">
          <h2>Coming up</h2>
          {data && !upcoming.length && <p className="lesson-line">Nothing scheduled yet.</p>}
          {upcoming.map(renderRow)}
        </section>

        {archived.length > 0 && (
          <details className="panel past">
            <summary>Archive ({archived.length})</summary>
            {archived.map(renderRow)}
          </details>
        )}
      </main>
    </>
  );
}
