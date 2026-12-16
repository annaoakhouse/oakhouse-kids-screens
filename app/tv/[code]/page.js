import QRCode from "qrcode";
import { supabaseAdmin } from "@/lib/supabase";
import { siteUrl } from "@/lib/codes";
import TvPlayer from "./TvPlayer";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  return { title: "Oakhouse Kids Screens · TV" };
}

export default async function TvPage({ params }) {
  const { code: raw } = await params;
  const code = String(raw).toUpperCase();
  const { data: room } = await supabaseAdmin()
    .from("rooms")
    .select("code, name, secret:room_secrets(remote_token)")
    .eq("code", code)
    .maybeSingle();

  if (!room) {
    return (
      <main className="tv" style={{ cursor: "auto" }}>
        <div className="tv-idle" style={{ gridTemplateColumns: "1fr" }}>
          <div>
            <img className="logo" src="/brand/wordmark.png" alt="Oakhouse Kids" />
            <h1>Room code {code} wasn&apos;t found</h1>
            <p>Check the code on the Oakhouse Kids Screens creator page and type the address again.</p>
          </div>
        </div>
      </main>
    );
  }

  const secret = Array.isArray(room.secret) ? room.secret[0] : room.secret;
  const token = secret?.remote_token || "";
  const remoteUrl = `${siteUrl()}/r/${room.code}?k=${token}`;
  const qr = await QRCode.toDataURL(remoteUrl, { margin: 1, width: 600, color: { dark: "#172F3F" } });

  return <TvPlayer code={room.code} name={room.name} token={token} qr={qr} />;
}
