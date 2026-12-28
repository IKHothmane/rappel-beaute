"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

const query = "(max-width: 1023px)";
const serverSnapshot = () => false;
const mobileApp = () =>
  Boolean(document.querySelector(".rb-app-surface")) && window.matchMedia(query).matches;

function subscribe(listener: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

const inactive = () => () => {};

export function useMobileApp() {
  return useSyncExternalStore(subscribe, mobileApp, serverSnapshot);
}

/** Les panneaux sont parfois rendus dans un portail, hors de la surface de l'application. */
export function useMobileSheet(open: boolean) {
  const ref = useRef<HTMLElement>(null);
  const mobile = useSyncExternalStore(open ? subscribe : inactive, open ? mobileApp : serverSnapshot, serverSnapshot);
  const reduced = mobile && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    const panel = ref.current;
    if (!mobile || !panel) return;
    const trigger = document.activeElement;
    if (!panel.contains(trigger)) {
      panel.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
    }
    const keepFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented) return;
      const controls = Array.from(panel.querySelectorAll<HTMLElement>(
        "a[href], button, input, select, textarea, summary, [tabindex]",
      )).filter((node) => node.tabIndex >= 0 && !node.matches(":disabled") && node.getClientRects().length);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (first && document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    panel.addEventListener("keydown", keepFocus);
    const viewport = window.visualViewport;
    const resize = () => {
      if (!viewport || viewport.scale !== 1) return;
      panel.style.setProperty("--sheet-height", `${viewport.height}px`);
      panel.style.setProperty("--sheet-bottom", `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`);
    };
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    return () => {
      panel.removeEventListener("keydown", keepFocus);
      if (trigger instanceof HTMLElement && panel.contains(document.activeElement)) {
        trigger.focus({ preventScroll: true });
      }
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
    };
  }, [mobile]);

  return {
    mobile,
    panelProps: {
      ref,
      "data-mobile-sheet": mobile || undefined,
      initial: mobile ? { y: reduced ? 0 : "100%" } : { x: "100%" },
      animate: mobile ? { x: 0, y: 0 } : { x: 0 },
      exit: mobile ? { y: reduced ? 0 : "100%" } : { x: "100%" },
    },
  };
}
