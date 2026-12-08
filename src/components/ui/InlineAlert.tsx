"use client";

import { useEffect, useRef } from "react";

/**
 * A refusal shown beside the form that was sent, and brought into view when
 * it appears or changes (lot 9): in a list of 50 to 200 cards, the message
 * written above the list — or just under a button at the bottom edge of the
 * screen — was out of sight, and nothing seemed to happen after « Enregistrer ».
 */
export function InlineAlert({ message, id, className = "" }: { message: string; id?: string; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (message) ref.current?.scrollIntoView({ block: "nearest" });
  }, [message]);
  if (!message) return null;
  return (
    <p
      ref={ref}
      id={id}
      role="alert"
      className={`rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700 ${className}`}
    >
      {message}
    </p>
  );
}
