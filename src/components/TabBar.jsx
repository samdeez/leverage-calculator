import React, { useEffect, useRef } from "react";
import { Kbd } from "./ui";

const ICONS = {
  trade: <path d="M7 4v14M7 4L3.5 7.5M7 4l3.5 3.5M17 20V6M17 20l-3.5-3.5M17 20l3.5-3.5" />,
  calculate: <path d="M5 4h14v16H5zM8 8h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01" />,
};

/** Main navigation: in the header on desktop, a fixed app-style bar at the bottom on phones. */
export default function TabBar({ tabs, active, onSelect }) {
  return (
    <nav className="tabBar" role="tablist" aria-label="Sections">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={active === t.id} aria-label={t.label} className={`tab ${active === t.id ? "active" : ""}`} onClick={() => onSelect(t.id)}>
          <svg className="tabIcon" viewBox="0 0 24 24" aria-hidden="true">
            {ICONS[t.id]}
          </svg>
          <span>{t.label}</span>
          <Kbd combo={t.combo} />
        </button>
      ))}
    </nav>
  );
}

/** Tabs inside a section; scrolls sideways on phones and keeps the active one in view. */
export function SubTabs({ tabs, active, onSelect }) {
  const ref = useRef(null);
  useEffect(() => {
    const row = ref.current;
    const el = row?.querySelector(".active");
    if (el) row.scrollTo?.({ left: el.offsetLeft - (row.clientWidth - el.offsetWidth) / 2, behavior: "smooth" });
  }, [active]);
  return (
    <nav className="subTabs" role="tablist" aria-label="Calculate" ref={ref}>
      {tabs.map((t, i) => (
        <button key={t.id} type="button" role="tab" aria-selected={active === t.id} className={active === t.id ? "active" : ""} onClick={() => onSelect(t.id)}>
          {t.label} <Kbd combo={String(i + 1)} />
        </button>
      ))}
    </nav>
  );
}
