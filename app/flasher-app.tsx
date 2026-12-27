// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

"use client";

import { lazy, Suspense, useCallback, useEffect, useState, type MouseEvent } from "react";
import { Flasher } from "./flasher";
import { PreviewFlasher } from "./preview/preview-flasher";
import { LINKS, Navigation, SiteHeader, type Page } from "./ui/site-header";

const ApiDocumentation = lazy(() => import("./docs/swagger").then(({ ApiDocumentation }) => ({ default: ApiDocumentation })));

// Register before vinext. Its popstate handler requests server components, but the static host
// returns HTML and forces a reload. Only claim entries handled by the mounted flasher.
const RESTORE = "rskey:restore";
const HISTORY_SCRIPT = `window.addEventListener("popstate", event => {
  if (!window.dispatchEvent(new Event("${RESTORE}", { cancelable: true }))) event.stopImmediatePropagation();
});`;

export function FlasherApp({ initialPage }: { initialPage: Page }) {
  const [page, setPage] = useState(initialPage);
  const [visited, setVisited] = useState(() => new Set([initialPage]));
  const [previewSearch, setPreviewSearch] = useState(() =>
    initialPage === "previews" && typeof window !== "undefined" ? location.search : "",
  );

  const updatePreviewSearch = useCallback((search: string) => {
    setPreviewSearch(search);
    // A build can finish loading after the user has left Previews.
    if (location.pathname === "/preview") history.replaceState(history.state, "", "/preview" + search);
  }, []);

  function show(next: Page) {
    setVisited((current) => current.has(next) ? current : new Set([...current, next]));
    setPage(next);
  }

  useEffect(() => {
    const restore = (event: Event) => {
      const current = LINKS.find((link) => link.href === location.pathname);
      if (!current) return;
      event.preventDefault();
      if (current.page === "previews") setPreviewSearch(location.search);
      show(current.page);
    };
    window.addEventListener(RESTORE, restore);
    return () => window.removeEventListener(RESTORE, restore);
  }, []);

  useEffect(() => {
    const title = LINKS.find((link) => link.page === page)?.title;
    document.title = title ? `${title} · Web Flasher · RS-Key` : "Web Flasher · RS-Key";
  }, [page]);

  function navigate(event: MouseEvent<HTMLAnchorElement>, next: Page) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (page !== next) {
      const search = next === "previews" ? previewSearch : "";
      window.history.pushState(null, "", event.currentTarget.pathname + search);
      show(next);
    }
    window.scrollTo(0, 0);
  }

  // Retain each form in this tab, including its file selection and unsaved key warning.
  return (
    <Navigation value={{ page, navigate }}>
      <script dangerouslySetInnerHTML={{ __html: HISTORY_SCRIPT }} />
      <SiteHeader />
      {visited.has("releases") && <Flasher />}
      {visited.has("previews") && <PreviewFlasher queryString={previewSearch} onQueryChange={updatePreviewSearch} />}
      {page === "api" && (
        <Suspense fallback={<main className="wrap tool" aria-busy="true">Loading API documentation…</main>}>
          <ApiDocumentation />
        </Suspense>
      )}
    </Navigation>
  );
}
