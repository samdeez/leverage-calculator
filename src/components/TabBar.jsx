import React from "react";
import { Kbd } from "./ui";

const ICONS = {
  spot: <path d="M4 16l5-5 4 4 7-8M15 7h5v5" />,
  leverage: <path d="M12 4v16M6 8h12M6 8l-3 6a3 3 0 0 0 6 0zM18 8l-3 6a3 3 0 0 0 6 0zM8 20h8" />,
  portfolio: <path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 7a2 2 0 0 1 2-2h10v2M16 13.5h.01" />,
  tools: <path d="M5 4h14v16H5zM8 8h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01" />,
  ideas: <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.3 1 2.1h5c0-.8.4-1.6 1-2.1A6 6 0 0 0 12 3z" />,
  dream: <path d="M12 3l2.6 5.7 6.2.7-4.6 4.2 1.3 6.1L12 16.6l-5.5 3.1 1.3-6.1-4.6-4.2 6.2-.7z" />,
};

/** Main navigation: a button row on desktop, a fixed app-style bar at the bottom on phones. */
export default function TabBar({ tabs, active, onSelect }) {
  return (
    <nav className="tabBar" role="tablist" aria-label="Sections">
      {tabs.map((t, i) => (
        <button key={t.id} type="button" role="tab" aria-selected={active === t.id} aria-label={t.label} className={`tab ${active === t.id ? "active" : ""}`} onClick={() => onSelect(t.id)}>
          <svg className="tabIcon" viewBox="0 0 24 24" aria-hidden="true">
            {ICONS[t.id]}
          </svg>
          <span className="tabLabel">{t.label}</span>
          <span className="tabShort">{t.short || t.label}</span>
          <Kbd combo={String(i + 1)} />
        </button>
      ))}
    </nav>
  );
}
