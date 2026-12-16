import { NextResponse } from "next/server";

// Password-protects the creator page and its API with the browser's built-in sign-in box.
export function middleware(req) {
  const expected = process.env.ADMIN_PASSWORD;
  const header = req.headers.get("authorization") || "";
  if (expected && header.startsWith("Basic ")) {
    const decoded = atob(header.slice(6));
    const password = decoded.slice(decoded.indexOf(":") + 1);
    if (password === expected) return NextResponse.next();
  }
  return new NextResponse("Sign in required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Oakhouse Kids Screens"' },
  });
}

export const config = { matcher: ["/admin/:path*", "/api/admin/:path*"] };
