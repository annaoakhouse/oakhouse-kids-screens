import { GoogleAuth } from "google-auth-library";
import JSZip from "jszip";

const SCOPES = [
  "https://www.googleapis.com/auth/presentations.readonly",
  "https://www.googleapis.com/auth/drive.readonly",
];

function credentials() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not set.");
  return JSON.parse(raw);
}

export function serviceAccountEmail() {
  try {
    return credentials().client_email || null;
  } catch {
    return null;
  }
}

export async function accessToken() {
  const auth = new GoogleAuth({ credentials: credentials(), scopes: SCOPES });
  const client = await auth.getClient();
  const { token } = await client.getAccessToken();
  return token;
}

// Accepts a full Google Slides link or a bare presentation ID.
export function presentationIdFrom(input) {
  const text = String(input || "").trim();
  const m = text.match(/\/presentation\/d\/([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(text)) return text;
  return null;
}

export function shareHint(what = "it") {
  return `Share ${what} (Viewer is enough) with ${serviceAccountEmail() || "the app's service account"}.`;
}

async function gfetch(url, token) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 404 || res.status === 403) {
      throw new Error(`Couldn't open that deck. ${shareHint("it")} Then try again.`);
    }
    throw new Error(`Google returned ${res.status}: ${body.slice(0, 200)}`);
  }
  return res;
}

function notesFor(slide) {
  const notesPage = slide.slideProperties?.notesPage;
  const id = notesPage?.notesProperties?.speakerNotesObjectId;
  const el = notesPage?.pageElements?.find((p) => p.objectId === id);
  const parts = el?.shape?.text?.textElements || [];
  return parts
    .map((t) => t.textRun?.content || "")
    .join("")
    .trim();
}

// Slides measures in EMU (914400 per inch) or points; convert everything to EMU.
const toEmu = (magnitude = 0, unit = "EMU") => (unit === "PT" ? magnitude * 12700 : magnitude);

function allElements(elements = []) {
  return elements.flatMap((el) => [el, ...allElements(el.elementGroup?.children)]);
}

// Every video on a slide, with its place on the slide as percentages.
function videosFor(slide, page) {
  return allElements(slide.pageElements)
    .filter((el) => el.video)
    .map((el) => {
      const t = el.transform || {};
      const unit = t.unit || "EMU";
      const w = toEmu(el.size?.width?.magnitude, el.size?.width?.unit) * (t.scaleX ?? 1);
      const h = toEmu(el.size?.height?.magnitude, el.size?.height?.unit) * (t.scaleY ?? 1);
      const x = toEmu(t.translateX || 0, unit);
      const y = toEmu(t.translateY || 0, unit);
      const v = el.video;
      const p = v.videoProperties || {};
      const youtube = v.source === "YOUTUBE";
      return {
        kind: youtube ? "youtube" : "file",
        youtubeId: youtube ? v.id : undefined,
        driveId: youtube ? undefined : v.id,
        src: null,
        status: youtube ? "ready" : "pending",
        error: null,
        box: {
          x: (x / page.w) * 100,
          y: (y / page.h) * 100,
          w: (w / page.w) * 100,
          h: (h / page.h) * 100,
        },
        start: p.start ? Number(p.start) : 0,
        end: p.end ? Number(p.end) : null,
        autoplay: !!p.autoPlay,
        mute: !!p.mute,
      };
    });
}

// Google's API doesn't describe animations, so we export the deck as PowerPoint and look
// for animation timing in each slide. Best effort: returns null if the export doesn't work.
async function animatedSlideIndexes(presentationId, token) {
  try {
    const url =
      `https://www.googleapis.com/drive/v3/files/${presentationId}/export` +
      `?mimeType=application/vnd.openxmlformats-officedocument.presentationml.presentation`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const pres = await zip.file("ppt/presentation.xml")?.async("string");
    const rels = await zip.file("ppt/_rels/presentation.xml.rels")?.async("string");
    if (!pres || !rels) return null;

    const targets = {};
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = m[0].match(/Id="([^"]+)"/)?.[1];
      const target = m[0].match(/Target="([^"]+)"/)?.[1];
      if (id && target) targets[id] = target.replace(/^\/?(ppt\/)?/, "ppt/");
    }
    const order = [...pres.matchAll(/<p:sldId\b[^>]*r:id="([^"]+)"/g)].map((m) => targets[m[1]]);

    const animated = new Set();
    for (let i = 0; i < order.length; i++) {
      const xml = await zip.file(order[i])?.async("string");
      if (xml && /<p:timing[\s>]/.test(xml) && /<p:(anim|animEffect|animMotion|animScale|animRot|set)[\s>]/.test(xml)) {
        animated.add(i);
      }
    }
    return animated;
  } catch {
    return null;
  }
}

// Runs fn over items with limited parallelism, keeping order.
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// Returns { title, aspect, animatedSlides: [slide numbers], slides: [{ png, notes, videos }] }.
// Skipped (hidden) slides are left out.
export async function renderDeck(presentationId) {
  const token = await accessToken();
  const base = `https://slides.googleapis.com/v1/presentations/${presentationId}`;
  const [deck, animated] = await Promise.all([
    gfetch(base, token).then((r) => r.json()),
    animatedSlideIndexes(presentationId, token),
  ]);

  const page = {
    w: toEmu(deck.pageSize?.width?.magnitude || 9144000, deck.pageSize?.width?.unit),
    h: toEmu(deck.pageSize?.height?.magnitude || 5143500, deck.pageSize?.height?.unit),
  };

  const kept = (deck.slides || [])
    .map((slide, originalIndex) => ({ slide, originalIndex }))
    .filter(({ slide }) => !slide.slideProperties?.isSkipped);
  if (!kept.length) throw new Error("That deck has no slides to show.");

  const rendered = await mapLimit(kept, 4, async ({ slide }) => {
    const thumbUrl =
      `${base}/pages/${slide.objectId}/thumbnail` +
      `?thumbnailProperties.thumbnailSize=LARGE&thumbnailProperties.mimeType=PNG`;
    const { contentUrl } = await (await gfetch(thumbUrl, token)).json();
    const img = await fetch(contentUrl);
    if (!img.ok) throw new Error("Couldn't download a slide image from Google.");
    return {
      png: Buffer.from(await img.arrayBuffer()),
      notes: notesFor(slide),
      videos: videosFor(slide, page),
    };
  });

  return {
    title: deck.title || "Untitled deck",
    aspect: page.w / page.h,
    animatedSlides: animated
      ? kept.map(({ originalIndex }, i) => (animated.has(originalIndex) ? i + 1 : null)).filter(Boolean)
      : null,
    slides: rendered,
  };
}

// A deck's title and last-edited time, without rendering it. Used to check a scheduled deck
// can be opened, and to tell whether it was edited after it was last prepared.
export async function deckInfo(presentationId) {
  const token = await accessToken();
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${presentationId}?fields=name,modifiedTime&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) throw new Error(`Couldn't open that deck. ${shareHint("it")} Then try again.`);
  const json = await res.json();
  return { title: json.name || "Untitled deck", modifiedTime: json.modifiedTime || null };
}
