"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ADS_CONSENT_EVENT, hasAdsConsent, isPixelExcludedUrl, metaPixelId, syncMetaConsent, trackMeta } from "@/lib/meta/pixel";

let lastTracked: string | null = null;

/** Monté une seule fois, dans le layout vitrine : PageView à chaque page publique, ViewContent sur /professionnel/. */
export function MetaPixel() {
  const pathname = usePathname();
  const [granted, setGranted] = useState(false);

  useEffect(() => {
    const read = () => setGranted(hasAdsConsent());
    const change = () => {
      syncMetaConsent();
      read();
    };
    read();
    window.addEventListener(ADS_CONSENT_EVENT, change);
    // « storage » : choix modifié dans un autre onglet.
    window.addEventListener("storage", change);
    return () => {
      window.removeEventListener(ADS_CONSENT_EVENT, change);
      window.removeEventListener("storage", change);
    };
  }, []);

  useEffect(() => {
    if (!granted || !pathname || !metaPixelId()) return;
    if (isPixelExcludedUrl(pathname, window.location.search)) {
      lastTracked = null;
      return;
    }
    const path = pathname.replace(/\/+$/, "") || "/";
    if (path === lastTracked) return;
    lastTracked = path;
    trackMeta("PageView");
    if (path === "/professionnel") trackMeta("ViewContent");
  }, [granted, pathname]);

  return null;
}
