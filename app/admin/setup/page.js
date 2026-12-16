"use client";
import { useEffect, useState } from "react";

export default function SetupCheck() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [deck, setDeck] = useState("");

  async function run(withDeck) {
    setLoading(true);
    const q = withDeck && deck.trim() ? `?deck=${encodeURIComponent(deck.trim())}` : "";
    try {
      const res = await fetch(`/api/admin/setup${q}`, { cache: "no-store" });
      setData(await res.json());
    } catch {
      setData({ results: [{ group: "Settings", name: "Setup check could run", ok: false, fix: "The check itself failed. Look at the deployment's logs in Vercel." }] });
    }
    setLoading(false);
  }

  useEffect(() => {
    run(false);
  }, []);

  const groups = ["Settings", "Supabase", "Google"];

  return (
    <>
      <header className="admin-top">
        <div className="wrap">
          <img className="logo" src="/brand/wordmark.png" alt="Oakhouse Kids" />
          <div>
            <h1>Setup check</h1>
            <p>
              Each line turns green when that part is ready. <a href="/admin">Back to rooms</a>
            </p>
          </div>
        </div>
      </header>

      <main className="wrap setup">
        {data && (
          <div className={`setup-summary ${data.allGood ? "good" : ""}`}>
            {data.allGood
              ? "Everything is set up. Head back to rooms and load a deck."
              : "A few things still need doing. Fix the red items from the top down, then click Check again."}
          </div>
        )}

        {groups.map((g) => {
          const rows = data?.results?.filter((r) => r.group === g) || [];
          if (!rows.length) return null;
          return (
            <section key={g} className="setup-group">
              <h2>{g}</h2>
              <ul>
                {rows.map((r) => (
                  <li key={r.name} className={r.ok ? "pass" : r.warn ? "warn-row" : "fail"}>
                    <span className="mark" aria-hidden="true">
                      {r.ok ? "✓" : r.warn ? "!" : "✕"}
                    </span>
                    <div>
                      <strong>{r.name}</strong>
                      {!r.ok && r.fix && <p>{r.fix}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}

        <section className="setup-group">
          <h2>Try a deck</h2>
          <p className="lesson-line">
            Paste a Google Slides link to check the app can open it
            {data?.serviceAccount ? (
              <>
                {" "}
                (it must be shared with <code>{data.serviceAccount}</code>)
              </>
            ) : null}
            .
          </p>
          <form
            className="load"
            onSubmit={(e) => {
              e.preventDefault();
              run(true);
            }}
          >
            <input id="deck" placeholder="Paste Google Slides link" value={deck} onChange={(e) => setDeck(e.target.value)} />
            <button className="btn" disabled={loading}>
              {loading ? "Checking…" : "Check again"}
            </button>
          </form>
        </section>
      </main>
    </>
  );
}
