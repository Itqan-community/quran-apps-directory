"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

type GtagFn = (...args: unknown[]) => void;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: GtagFn;
  }
}

// GA4 measurement ID (the old Angular app hardcoded G-PM1CMKHFQ9 in its
// DeferredAnalyticsService). Unset/empty disables analytics entirely —
// see docs/nextjs-clone-blueprint.md ("GA disabled when NEXT_PUBLIC_GA_ID
// absent"). NEXT_PUBLIC_* is inlined at build time, so changing it needs a
// rebuild (it is a docker build arg — see Dockerfile).
const GA_ID = process.env.NEXT_PUBLIC_GA_ID;

function sendPageView() {
  window.gtag?.("event", "page_view", {
    page_location: window.location.href,
    page_path: window.location.pathname,
    page_title: document.title,
  });
}

/**
 * Google Analytics 4 via gtag.js — port of the old app's deferred GA wiring:
 * manual pageviews (config runs with send_page_view: false) re-sent on every
 * client-side navigation, beacon transport. Renders nothing when
 * NEXT_PUBLIC_GA_ID is unset. Public site only ([lang] layout); the admin
 * panel keeps its DB-based analytics instead.
 */
export function GoogleAnalytics() {
  const pathname = usePathname();
  const loaded = useRef(false);
  const lastSent = useRef<string | null>(null);

  // The initial pageview is sent from onLoad below; this covers every
  // navigation that happens afterwards (including navigations made while the
  // script was still loading — onLoad reads the then-current location).
  useEffect(() => {
    if (!loaded.current || typeof window.gtag !== "function") return;
    const path = window.location.pathname + window.location.search;
    if (lastSent.current === path) return;
    lastSent.current = path;
    sendPageView();
  }, [pathname]);

  if (!GA_ID) return null;

  return (
    <Script
      id="ga4"
      src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
      strategy="afterInteractive"
      onLoad={() => {
        if (loaded.current) return;
        window.dataLayer = window.dataLayer || [];
        window.gtag = (...args: unknown[]) => window.dataLayer?.push(args);
        window.gtag("js", new Date());
        window.gtag("config", GA_ID, {
          send_page_view: false, // sent manually below and on navigation
          transport_type: "beacon",
        });
        loaded.current = true;
        lastSent.current = window.location.pathname + window.location.search;
        sendPageView();
      }}
    />
  );
}