"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

const LINKS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/servers", label: "My Servers" },
  { href: "/admin", label: "Admin" },
];

export default function Nav({ username }: { username: string | null }) {
  const path = usePathname();
  const router = useRouter();
  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  };
  return (
    <nav className="nav">
      <Link href="/dashboard" className="brand">
        <span className="cherry">&#9679;</span> Cherry<span style={{ color: "var(--pink)" }}>Cloud</span>
      </Link>
      <div className="links">
        {username &&
          LINKS.map((l) => (
            <Link key={l.href} href={l.href} className={path === l.href || path.startsWith(l.href + "/") ? "active" : ""}>
              {l.label}
            </Link>
          ))}
      </div>
      <div className="spacer" />
      {username ? (
        <>
          <span className="pill pink">
            <i className="dot" /> {username}
          </span>
          <button className="btn ghost sm" onClick={logout}>Log out</button>
        </>
      ) : (
        <Link href="/login" className="btn primary sm">Admin login</Link>
      )}
    </nav>
  );
}
