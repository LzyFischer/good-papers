"use client";
// Coffee, food and drinks near NeurIPS Atlanta (Hall C, Georgia World Congress Center): a drawn
// street map with walking rings and numbered pins, and the list beside it. Tap a pin or a card.
// Data and the base map: lib/data/atlanta-food.json (OpenStreetMap; see mockups/build.py).
import { useMemo, useState } from "react";
import DATA from "@/lib/data/atlanta-food.json";

type Place = { c: Cat; n: string; cu: string; p: string; a: string; no: string; m: number; w: number; x: number; y: number };
type Cat = "coffee" | "quick" | "dinner" | "drinks";
const PLACES = DATA.places as Place[];
const CATS: [Cat | "all", string][] = [["all", "All"], ["coffee", "Coffee"], ["quick", "Quick bite"], ["dinner", "Lunch & dinner"], ["drinks", "Drinks"]];
const LABEL: Record<Cat, string> = { coffee: "Coffee", quick: "Quick bite", dinner: "Lunch & dinner", drinks: "Drinks" };
const ORIGIN = "Georgia World Congress Center Building C, 285 Andrew Young International Blvd NW, Atlanta";
const far = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

export function AtlantaFood() {
  const [cat, setCat] = useState<Cat | "all">("all");
  const [on, setOn] = useState<number | null>(null);
  // Places that share an address get spread in a small circle, so every number shows.
  const pos = useMemo(() => {
    const out = PLACES.map((p) => ({ x: p.x, y: p.y }));
    const groups: { x: number; y: number; n: number[] }[] = [];
    PLACES.forEach((p, i) => {
      const g = groups.find((g) => Math.hypot(g.x - p.x, g.y - p.y) < 14);
      if (g) g.n.push(i); else groups.push({ x: p.x, y: p.y, n: [i] });
    });
    for (const g of groups) if (g.n.length > 1) g.n.forEach((i, k) => {
      const a = (k / g.n.length) * 2 * Math.PI - Math.PI / 2, r = 14 + 5 * g.n.length;
      out[i] = { x: g.x + r * Math.cos(a), y: g.y + r * Math.sin(a) };
    });
    return out;
  }, []);
  const order = PLACES.map((_, i) => i).sort((a, b) => (a === on ? 1 : b === on ? -1 : 0)); // the picked pin on top

  function pick(i: number, scroll: boolean) {
    setOn(i);
    if (scroll) document.getElementById(`atl-${i + 1}`)?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }

  return (
    <>
      <div className="atl-key" role="group" aria-label="Show">
        {CATS.map(([k, label]) => (
          <button key={k} type="button" className="atl-chip" aria-pressed={cat === k} onClick={() => setCat(k)}>
            {k !== "all" && <i className={`atl-c-${k}`} />}
            {label}
          </button>
        ))}
      </div>
      <div className="atl-grid">
        <div className="atl-mapbox">
          <div className="atl-map">
            <svg viewBox={`0 0 ${DATA.w} ${DATA.h}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: DATA.svg.replace(/^<svg[^>]*>|<\/svg>$/g, "") }} />
            <svg viewBox={`0 0 ${DATA.w} ${DATA.h}`} className="atl-pins" role="group" aria-label="Places on the map">
              {order.map((i) => {
                const p = PLACES[i];
                return (
                  <g key={i} className={`atl-pin${on === i ? " is-on" : ""}${cat !== "all" && p.c !== cat ? " is-dim" : ""}`} tabIndex={0} role="button" aria-label={p.n}
                    onClick={() => pick(i, true)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), pick(i, true))}>
                    <circle cx={pos[i].x} cy={pos[i].y} r={13} className={`atl-c-${p.c}`} />
                    <text x={pos[i].x} y={pos[i].y + 4.5} textAnchor="middle">{i + 1}</text>
                  </g>
                );
              })}
            </svg>
          </div>
          <p className="atl-mapnote">
            <span>Dotted rings: 5, 10 and 15 minutes on foot from Hall C</span>
            <span><b>M</b> MARTA stations (SEC District is next to the halls)</span>
          </p>
        </div>
        <div className="atl-list">
          {PLACES.map((p, i) => {
            if (cat !== "all" && p.c !== cat) return null;
            const q = encodeURIComponent(`${p.n}, ${p.a.replace(/ \(.*\)$/, "")}, Atlanta, GA`);
            return (
              <article key={i} id={`atl-${i + 1}`} className={`atl-item${on === i ? " is-on" : ""}`} onClick={(e) => !(e.target as HTMLElement).closest("a") && pick(i, false)}>
                <span className={`atl-num atl-c-${p.c}`}>{i + 1}</span>
                <h3>{p.n} <small>{LABEL[p.c]} · {p.cu} · {p.p}</small></h3>
                <div className="atl-dist"><b>{far(p.m)}</b> · about {p.w} min walk</div>
                <p>{p.no}</p>
                <div className="atl-addr">{p.a}</div>
                <div className="atl-links">
                  <a href={`https://www.google.com/maps/search/?api=1&query=${q}`} target="_blank" rel="noopener noreferrer">Google Maps</a>
                  <a href={`https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(ORIGIN)}&destination=${q}&travelmode=walking`} target="_blank" rel="noopener noreferrer">Walking directions</a>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </>
  );
}
