import { accessToken, shareHint } from "@/lib/google";
import { supabaseUrl } from "@/lib/supabase";

// Largest video file the app will copy. Supabase's free plan caps files at 50 MB;
// on a paid plan raise the project's upload limit and set MAX_VIDEO_MB to match.
const MAX_MB = Number(process.env.MAX_VIDEO_MB || 50);

const EXT = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/x-m4v": "m4v",
};

// Copies one Google Drive video into the "slides" storage bucket and returns its public URL.
// The file streams straight through, so big videos don't fill the server's memory.
export async function copyDriveVideo(driveId, path) {
  const token = await accessToken();
  const auth = { Authorization: `Bearer ${token}` };
  const api = `https://www.googleapis.com/drive/v3/files/${driveId}`;

  const metaRes = await fetch(`${api}?fields=name,mimeType,size&supportsAllDrives=true`, { headers: auth });
  if (!metaRes.ok) {
    throw new Error(`The app can't open this video in Google Drive. ${shareHint("the video file, or its folder,")}`);
  }
  const meta = await metaRes.json();
  const mb = Number(meta.size || 0) / 1024 / 1024;
  if (mb > MAX_MB) {
    throw new Error(
      `“${meta.name}” is ${Math.round(mb)} MB, over the ${MAX_MB} MB limit. Trim it, or put it on YouTube and insert it from there.`
    );
  }
  const ext = EXT[meta.mimeType] || "mp4";
  const fullPath = `${path}.${ext}`;

  const file = await fetch(`${api}?alt=media&supportsAllDrives=true`, { headers: auth });
  if (!file.ok || !file.body) throw new Error(`Couldn't download “${meta.name}” from Google Drive.`);

  const storageUrl = `${supabaseUrl()}/storage/v1/object/slides/${fullPath}`;
  // Works with both kinds of Supabase key: the older service_role key (a JWT) and the newer
  // sb_secret_ key, which must go in the apikey header rather than as a Bearer token.
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const headers = {
    apikey: key,
    ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}),
    "Content-Type": meta.mimeType || "video/mp4",
    "Cache-Control": "max-age=31536000",
    "x-upsert": "true",
  };
  const length = file.headers.get("content-length");
  if (length) headers["Content-Length"] = length;

  const up = await fetch(storageUrl, { method: "POST", headers, body: file.body, duplex: "half" });
  if (!up.ok) {
    const text = await up.text();
    if (/too large|exceeded|413/i.test(text) || up.status === 413) {
      throw new Error(`“${meta.name}” is bigger than your Supabase upload limit allows.`);
    }
    throw new Error(`Saving “${meta.name}” failed: ${text.slice(0, 160)}`);
  }

  const publicUrl = `${supabaseUrl()}/storage/v1/object/public/slides/${fullPath}`;
  return { url: publicUrl, name: meta.name, playable: ext !== "mov" };
}
