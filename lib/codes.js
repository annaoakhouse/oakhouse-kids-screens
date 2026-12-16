import { randomBytes } from "crypto";

// Short room code typed once on the TV. No 0/O/1/I to avoid mix-ups.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function roomCode(length = 6) {
  const bytes = randomBytes(length);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

// Long secret that goes in the phone remote's QR code.
export function remoteToken() {
  return randomBytes(18).toString("base64url");
}

export function siteUrl() {
  return (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "");
}
