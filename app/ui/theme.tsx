// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

"use client";

// The landing page and the WebAuthn playground use the same key.
const THEME_KEY = "rskey-landing.theme";

/** Runs before the first paint, so the page does not flash in the wrong theme. */
const SCRIPT = `(() => {
  const system = matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    let saved;
    try { saved = localStorage.getItem("${THEME_KEY}"); } catch {}
    const dark = saved ? saved === "dark" : system.matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.documentElement.classList.toggle("dark-mode", dark);
  };
  apply();
  system.addEventListener("change", apply);
})()`;

export function ThemeScript() {
  return <script dangerouslySetInnerHTML={{ __html: SCRIPT }} />;
}

let reveal: ViewTransition | undefined;

function toggleTheme(button: HTMLButtonElement): void {
  const root = document.documentElement;
  const theme = (root.dataset.nextTheme ?? root.dataset.theme) === "dark" ? "light" : "dark";
  const apply = () => {
    root.dataset.theme = theme;
    // Swagger UI uses this class for its built-in dark palette.
    root.classList.toggle("dark-mode", theme === "dark");
  };
  if (document.startViewTransition && matchMedia("(prefers-reduced-motion: no-preference)").matches) {
    const box = button.getBoundingClientRect();
    root.style.setProperty("--theme-origin", `${box.left + box.width / 2}px ${box.top + box.height / 2}px`);
    root.dataset.nextTheme = theme;
    const transition = document.startViewTransition(apply);
    reveal = transition;
    transition.finished.then(() => {
      if (reveal !== transition) return;
      delete root.dataset.nextTheme;
      reveal = undefined;
    });
  } else {
    apply();
  }
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage can be disabled. The choice then lasts until the page closes.
  }
}

export function ThemeToggle() {
  return (
    <button className="theme-toggle" type="button" aria-label="Change theme" title="Change theme" onClick={(event) => toggleTheme(event.currentTarget)}>
      <svg className="icon moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.7 14a9 9 0 0 1-10.8-11 9.2 9.2 0 1 0 10.8 11Z" /></svg>
      <svg className="icon sun" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41m0-14.14-1.41 1.41M6.34 17.66l-1.41 1.41" />
      </svg>
    </button>
  );
}
