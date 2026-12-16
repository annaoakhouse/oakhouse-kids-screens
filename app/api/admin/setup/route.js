import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { accessToken, presentationIdFrom, serviceAccountEmail } from "@/lib/google";
import { supabaseUrl } from "@/lib/supabase";
import { siteUrl } from "@/lib/codes";

export const dynamic = "force-dynamic";

// Checks every piece of setup and says how to fix anything that's missing.
// GET /api/admin/setup            -> all checks
// GET /api/admin/setup?deck=LINK  -> also checks the app can open that deck
export async function GET(req) {
  const results = [];
  const add = (group, name, ok, fix = "", warn = false) => results.push({ group, name, ok, warn, fix });
  const env = process.env;

  // 1. Settings (Vercel environment variables)
  const need = {
    NEXT_PUBLIC_SUPABASE_URL: "Supabase → Project Settings → API → Project URL",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "Supabase → Project Settings → API → anon public key",
    SUPABASE_SERVICE_ROLE_KEY: "Supabase → Project Settings → API → service_role key",
    GOOGLE_SERVICE_ACCOUNT_JSON: "the whole JSON key file you downloaded for the Google service account",
    ADMIN_PASSWORD: "any strong password for this page",
    NEXT_PUBLIC_SITE_URL: "this site's address, e.g. https://screens.oakhousechurch.org",
  };
  for (const [key, where] of Object.entries(need)) {
    add("Settings", key, !!env[key], `Add ${key} in Vercel → Settings → Environment Variables (${where}), then redeploy.`);
  }

  if (env.NEXT_PUBLIC_SUPABASE_URL) {
    const typed = env.NEXT_PUBLIC_SUPABASE_URL.trim().replace(/\/+$/, "");
    const base = supabaseUrl();
    add("Settings", "Supabase address looks right", /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base),
      `NEXT_PUBLIC_SUPABASE_URL should look like https://abcd1234.supabase.co (nothing after .co). Yours is ${typed}.`, true);
  }

  let googleKey = null;
  if (env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    try {
      googleKey = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON);
      add("Settings", "Google key is readable", !!(googleKey.client_email && googleKey.private_key),
        "GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key. Paste the entire JSON key file again.");
    } catch {
      add("Settings", "Google key is readable", false,
        "GOOGLE_SERVICE_ACCOUNT_JSON isn't valid JSON. Open the downloaded key file, copy everything from the first { to the last }, and paste it in again.");
    }
  }

  if (env.NEXT_PUBLIC_SITE_URL) {
    const here = new URL(req.url).origin;
    const set = env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
    const local = /localhost|127\.0\.0\.1/.test(here);
    add("Settings", "Site address matches", local || set === here,
      `NEXT_PUBLIC_SITE_URL is ${set} but you're on ${here}. The QR codes on the TVs use NEXT_PUBLIC_SITE_URL, so set it to the address people will use and redeploy.`,
      true);
  }

  // 2. Supabase
  if (env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    const admin = createClient(supabaseUrl(), env.SUPABASE_SERVICE_ROLE_KEY.trim(), { auth: { persistSession: false } });
    const runSchema = "In Supabase open SQL Editor → New query, paste all of supabase/schema.sql, and click Run. It's safe to run again.";

    const rooms = await admin.from("rooms").select("id").limit(1);
    if (rooms.error && /fetch failed|ENOTFOUND|Invalid API key|JWT/i.test(rooms.error.message)) {
      add("Supabase", "Can connect", false,
        `Supabase said: “${rooms.error.message}”. Check NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY were copied from the same project.`);
    } else {
      add("Supabase", "Can connect", true);
      add("Supabase", "Tables are set up", !rooms.error,
        rooms.error && !/does not exist|schema cache|PGRST205|42P01/i.test(rooms.error.message + rooms.error.code)
          ? `Supabase said: “${rooms.error.message}”. ${runSchema} If it still fails, check NEXT_PUBLIC_SUPABASE_URL is just https://abcd1234.supabase.co.`
          : runSchema);
      if (!rooms.error) {
        const v = await admin.from("rooms").select("video_playing, video_nonce, lesson_rev").limit(1);
        const l = await admin.from("lessons").select("aspect, warnings").limit(1);
        add("Supabase", "Video support is set up", !v.error && !l.error,
          "The database is from an older version. " + runSchema + " It's safe to run again.");
      }
      const bucket = await admin.storage.getBucket("slides");
      add("Supabase", "Slide image storage exists", !bucket.error, runSchema);
      if (!bucket.error) {
        add("Supabase", "Slide image storage is public", !!bucket.data?.public,
          "In Supabase open Storage → slides → bucket settings and turn on “Public bucket”. TVs load slides from it without signing in.");
      }
    }
  }

  if (env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const anon = createClient(supabaseUrl(), env.NEXT_PUBLIC_SUPABASE_ANON_KEY.trim(), { auth: { persistSession: false } });
    const r = await anon.from("rooms").select("id").limit(1);
    add("Supabase", "TVs and phones can read rooms", !r.error,
      `Supabase said: “${r.error?.message}”. Check NEXT_PUBLIC_SUPABASE_ANON_KEY, and run supabase/schema.sql so the read rules exist.`);
    const s = await anon.from("room_secrets").select("remote_token").limit(1);
    add("Supabase", "Remote secrets are private", !!s.error || !(s.data || []).length,
      "The public key can read remote secrets. Run supabase/schema.sql again to turn security back on for room_secrets.");
  }

  // 3. Google
  if (googleKey?.client_email && googleKey?.private_key) {
    let token = null;
    try {
      token = await accessToken();
      add("Google", "Service account key works", true);
    } catch (e) {
      add("Google", "Service account key works", false,
        `Google rejected the key (${e.message}). Make a new JSON key for the service account and paste it into GOOGLE_SERVICE_ACCOUNT_JSON.`);
    }
    if (token) {
      const auth = { headers: { Authorization: `Bearer ${token}` } };
      const off = async (res) => res.status === 403 && /SERVICE_DISABLED|has not been used|is disabled|accessNotConfigured/i.test(await res.text());
      const slides = await fetch("https://slides.googleapis.com/v1/presentations/setup-check-not-a-real-deck", auth);
      add("Google", "Google Slides API is turned on", !(await off(slides)),
        "In Google Cloud Console → APIs & Services → Library, search for “Google Slides API” and click Enable. Wait a minute, then check again.");
      const drive = await fetch("https://www.googleapis.com/drive/v3/about?fields=user", auth);
      add("Google", "Google Drive API is turned on", !(await off(drive)),
        "In Google Cloud Console → APIs & Services → Library, search for “Google Drive API” and click Enable. Wait a minute, then check again.");

      const deck = new URL(req.url).searchParams.get("deck");
      if (deck) {
        const id = presentationIdFrom(deck);
        if (!id) {
          add("Google", "Test deck", false, "That doesn't look like a Google Slides link.");
        } else {
          const res = await fetch(`https://slides.googleapis.com/v1/presentations/${id}?fields=title,slides.objectId`, auth);
          const json = res.ok ? await res.json() : null;
          add("Google", json ? `Test deck: “${json.title}” (${json.slides?.length || 0} slides)` : "Test deck", !!json,
            `The app can't open that deck. Share it, or the folder it's in, with ${serviceAccountEmail()} as a Viewer.`);
        }
      }
    }
  }

  // 4. Automatic scheduler (a Supabase scheduled job calls /api/cron every 5 minutes)
  if (env.NEXT_PUBLIC_SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY) {
    const admin = createClient(supabaseUrl(), env.SUPABASE_SERVICE_ROLE_KEY.trim(), { auth: { persistSession: false } });
    const runSchema = "In Supabase open SQL Editor → New query, paste all of supabase/schema.sql, and click Run. It's safe to run again.";
    const items = await admin.from("schedule_items").select("id").limit(1);
    add("Scheduler", "Schedule table is set up", !items.error, runSchema);
    const settings = await admin.from("settings").select("key, value");
    if (settings.error) {
      add("Scheduler", "Settings table is set up", false, runSchema);
    } else {
      const map = Object.fromEntries(settings.data.map((r) => [r.key, r.value]));
      add("Scheduler", "Scheduler secret exists", !!map.cron_secret, runSchema);
      const site = siteUrl();
      if (!/localhost|127\.0\.0\.1/.test(site) && map.site_url !== site) {
        await admin.from("settings").upsert({ key: "site_url", value: site, updated_at: new Date().toISOString() });
        map.site_url = site;
      }
      add("Scheduler", "Scheduler knows this site's address", !!map.site_url,
        "Set NEXT_PUBLIC_SITE_URL in Vercel to this site's address and redeploy.");
      const last = map.cron_last_run ? new Date(map.cron_last_run) : null;
      const fresh = last && Date.now() - last < 20 * 60000;
      add("Scheduler", fresh ? `Scheduler is running (last checked ${Math.max(1, Math.round((Date.now() - last) / 60000))} min ago)` : "Scheduler is running", !!fresh,
        last
          ? `It last checked in ${Math.round((Date.now() - last) / 60000)} minutes ago; it should run every 5 minutes. In Supabase open Integrations → Cron and make sure the job “oakhouse-kids-screens-tick” is active, then look at its recent runs for errors.`
          : "It hasn't run yet. It starts within 5 minutes of this check first running, so check again shortly. If it still hasn't run, make sure the “oakhouse-kids-screens-tick” job exists in Supabase → Integrations → Cron (supabase/schema.sql creates it).",
        !last);
    }
  }

  return NextResponse.json({
    serviceAccount: serviceAccountEmail(),
    allGood: results.every((r) => r.ok || r.warn),
    results,
  });
}
