"use client";
import { usePathname } from "next/navigation";

const LINKS = [
  ["/admin", "Rooms"],
  ["/admin/schedule", "Schedule"],
  ["/admin/setup", "Setup check"],
];

export default function AdminHeader({ title, subtitle }) {
  const path = usePathname();
  return (
    <header className="admin-top">
      <div className="wrap">
        <img className="logo" src="/brand/wordmark.png" alt="Oakhouse Kids" />
        <div className="admin-title">
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <nav className="admin-nav" aria-label="Sections">
          {LINKS.map(([href, label]) => (
            <a key={href} href={href} aria-current={path === href ? "page" : undefined}>
              {label}
            </a>
          ))}
        </nav>
      </div>
    </header>
  );
}
