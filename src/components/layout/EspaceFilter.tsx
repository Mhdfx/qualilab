"use client";

import { useId } from "react";
import { ChevronDown } from "lucide-react";
import { ESPACE_LABELS } from "@/lib/casquettes";
import { isEspace, type Espace } from "@/lib/capacity";
import { ALL_ESPACES } from "./merged-nav";

type EspaceFilterProps = {
  /** The spaces of the merged menu, in menu order (at least two). */
  espaces: readonly Espace[];
  /** The space the menu shows, null = « Tous mes espaces ». */
  value: Espace | null;
  onChange: (espace: Espace | null) => void;
};

/**
 * « Tous mes espaces ▾ » (the lab's PDF of 06/12): the discreet selector at
 * the top of a merged menu that narrows it to one space in one click. A
 * native <select>: keyboard, screen readers and the phones' own pickers for
 * free. Display only — the guards never read it.
 */
export function EspaceFilter({ espaces, value, onChange }: EspaceFilterProps) {
  // The desktop sidebar and the phone drawer may both be in the page.
  const id = useId();
  return (
    <div className="relative mb-3">
      <label htmlFor={id} className="sr-only">
        Filtrer le menu par espace
      </label>
      <select
        id={id}
        value={value ?? ALL_ESPACES}
        onChange={(event) => onChange(isEspace(event.target.value) ? event.target.value : null)}
        className="min-h-[44px] w-full cursor-pointer appearance-none rounded-xl border border-white/15 bg-white/[0.07] py-2 pl-3 pr-9 text-sm font-medium text-white/85 transition hover:border-white/25 hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 lg:min-h-[38px]"
      >
        <option value={ALL_ESPACES} className="text-slate-900">
          Tous mes espaces
        </option>
        {espaces.map((espace) => (
          <option key={espace} value={espace} className="text-slate-900">
            {ESPACE_LABELS[espace]}
          </option>
        ))}
      </select>
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/60"
        aria-hidden="true"
      />
    </div>
  );
}
