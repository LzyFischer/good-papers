"use client";
// Header "Conferences" menu: NeurIPS 2026 (with Find posters & friends) and ICLR 2027 in one dropdown.
// The panel is position: fixed under the button, so the phone nav row (which scrolls sideways)
// doesn't clip it. Closes on a link, an outside click, Escape or scrolling the page.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavConferences() {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const path = usePathname();
  const active = path.startsWith("/neurips") || path.startsWith("/iclr");

  useEffect(() => setAt(null), [path]);
  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => {
      const t = e.target as Node;
      if (e.type === "keydown" ? (e as KeyboardEvent).key === "Escape" : !btn.current?.contains(t) && !panel.current?.contains(t)) setAt(null);
    };
    const gone = () => setAt(null);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("scroll", gone, { passive: true });
    window.addEventListener("resize", gone);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("scroll", gone);
      window.removeEventListener("resize", gone);
    };
  }, [at]);

  function toggle() {
    if (at) return setAt(null);
    const r = btn.current!.getBoundingClientRect();
    setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - 288)), top: r.bottom + 10 });
  }

  return (
    <>
      <button ref={btn} type="button" className={`nav-conf${active ? " is-active" : ""}`} aria-haspopup="true" aria-expanded={!!at} onClick={toggle}>
        Conferences
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {at && (
        <div ref={panel} className="nav-menu" style={{ left: at.left, top: at.top }} role="menu">
          <div className="nav-menu-group">
            <Link href="/neurips" role="menuitem" className="nav-menu-main">
              <b>NeurIPS 2026</b>
              <span>Best papers by poster session</span>
            </Link>
            <Link href="/neurips/quest" role="menuitem" className="nav-menu-sub">
              <b>Find posters &amp; friends</b>
              <span>Every board on the hall map, and who&apos;s there</span>
            </Link>
            <Link href="/neurips/atlanta" role="menuitem" className="nav-menu-sub">
              <b>Eat &amp; meet in Atlanta</b>
              <span>Coffee and dinner near Hall C, on a map</span>
            </Link>
          </div>
          <div className="nav-menu-group">
            <Link href="/iclr" role="menuitem" className="nav-menu-main">
              <b>ICLR 2027 <em>New</em></b>
              <span>What are your odds?</span>
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
