import "./globals.css";

export const metadata = {
  title: "Oakhouse Kids Screens",
  description: "Google Slides on Oakhouse Kids classroom TVs, with a phone remote for leaders.",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#172F3F",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        {/* Load the heading and script fonts early so TVs don't flash a fallback font. */}
        <link rel="preload" href="/fonts/LittleDinosaur-Bold.woff2" as="font" type="font/woff2" crossOrigin="" />
        <link rel="preload" href="/fonts/SweetApricot.woff2" as="font" type="font/woff2" crossOrigin="" />
      </head>
      <body>{children}</body>
    </html>
  );
}
