"use client";

import { useEffect, useRef, type RefObject } from "react";

/** What Tab may reach inside a modal (the same list as the dialogs' own traps). */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The keyboard of a modal panel (lot 9 — the phone menu's drawer, the
 * « Détail prélèvement » panel): while it is open the focus goes into it
 * (its first control, or `initialFocus`), Tab and Shift+Tab stay inside
 * it, Échap closes it, and once closed the focus goes back where it was —
 * the button or the row that opened it. What « Nouveau client » and
 * « Choisir une famille » already do, for the panels that had none of it.
 */
export function useModalFocus(
  containerRef: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
  initialFocus?: RefObject<HTMLElement | null>
): void {
  // Read by the key handler, set up once per opening.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusables = () =>
      containerRef.current
        ? [...containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
            (element) => element.getClientRects().length > 0
          )
        : [];
    (initialFocus?.current ?? focusables()[0] ?? containerRef.current)?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !containerRef.current) return;
      const list = focusables();
      if (list.length === 0) return;
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && containerRef.current.contains(active);
      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      // Back to the control that opened it, when it is still in the page.
      if (opener && opener.isConnected) opener.focus();
    };
  }, [open, containerRef, initialFocus]);
}
