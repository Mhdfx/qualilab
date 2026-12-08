"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SampleTable, type SampleRow } from "@/components/SampleTable";
import { SampleDetailPanel } from "@/components/SampleDetailPanel";
import { SAMPLE_TYPE_LABELS } from "@/lib/labels";
import { rechercheHref } from "@/lib/sample-search";
import type { SampleType } from "@/generated/prisma/client";
import { Search, Users, FlaskConical, Droplets, type LucideIcon } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatCard, type StatAccent } from "@/components/ui/StatCard";

/** What `GET /api/samples/stats` answers. */
export type AdminTotals = {
  total: number;
  byType: Record<string, number>;
  activePreleveurs: number;
};

/**
 * The administrator's sample dashboard. The figures and the first page (the
 * 50 newest samples) come with the page (`/admin`, lot performance P2-7) —
 * what `/api/samples/stats` and `/api/samples?limit=50` answer; the list is
 * asked again only when the search changes.
 */
export function AdminDashboard({
  initialTotals,
  initialSamples,
}: {
  initialTotals: AdminTotals;
  initialSamples: SampleRow[];
}) {
  const [samples, setSamples] = useState<SampleRow[]>(initialSamples);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<SampleType | "ALL">("ALL");
  const [selected, setSelected] = useState<SampleRow | null>(null);
  // Counted by the database over the whole table — the page below is only
  // the 50 most recent rows and must never be mistaken for the total.
  const totals = initialTotals;
  // The search the rows on screen were read for: the page's first rows
  // answer the empty search, so the first run of the effect asks nothing.
  const loadedFor = useRef<string | null>("");

  useEffect(() => {
    if (loadedFor.current === search) return;
    loadedFor.current = null;
    // The search runs in the database: a code typed here finds a sample from
    // any year, not just the newest page. Debounced so typing stays smooth.
    const handle = window.setTimeout(() => {
      const query = search.trim()
        ? `&q=${encodeURIComponent(search.trim())}`
        : "";
      fetch(`/api/samples?limit=50${query}`)
        .then((r) => r.json())
        .then((data) => setSamples(data.items ?? []))
        .catch(() => {});
    }, search ? 250 : 0);

    return () => window.clearTimeout(handle);
  }, [search]);

  const filtered = useMemo(
    () => samples.filter((s) => typeFilter === "ALL" || s.type === typeFilter),
    [samples, typeFilter]
  );

  // Each figure opens the search on exactly what it counts (the list below
  // is only the 50 newest rows). « Préleveurs actifs » counts the accounts
  // that ever created a sample — no screen lists those: a plain figure.
  const stats: { label: string; value: number | string; icon: LucideIcon; accent: StatAccent; href?: string }[] = [
    { label: "Prélèvements", value: totals.total, icon: FlaskConical, accent: "brand", href: rechercheHref() },
    { label: "Préleveurs actifs", value: totals.activePreleveurs, icon: Users, accent: "emerald" },
    {
      label: "Analyses eau",
      value: totals.byType.EAU ?? "…",
      icon: Droplets,
      accent: "blue",
      href: rechercheHref({ type: "EAU" }),
    },
  ];

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        badge="Administration"
        title="Tableau de bord"
        subtitle="Vue globale de tous les prélèvements et analyses en cours"
      />

      <div className="mb-8 grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        {stats.map(({ label, value, icon, accent, href }) => (
          <StatCard key={label} label={label} value={value} icon={icon} accent={accent} href={href} />
        ))}
      </div>

      <div
        id="prelevements"
        className="mb-5 flex scroll-mt-24 flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold text-slate-800">Tous les prélèvements</h2>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-500">
            {filtered.length} résultat{filtered.length !== 1 ? "s" : ""}
          </span>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              type="text"
              aria-label="Rechercher un prélèvement"
              placeholder="Rechercher…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="input-field w-full py-2.5 pl-10 pr-4 sm:w-64"
            />
          </div>
          <select
            aria-label="Type de prélèvement"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as SampleType | "ALL")}
            className="input-field w-full px-4 py-2.5 sm:w-auto"
          >
            <option value="ALL">Tous les types</option>
            {(Object.keys(SAMPLE_TYPE_LABELS) as SampleType[]).map((type) => (
              <option key={type} value={type}>
                {SAMPLE_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <SampleTable
        samples={filtered}
        showPreleveur
        onSelect={setSelected}
        selectedId={selected?.id}
      />

      {selected && (
        <SampleDetailPanel sample={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}
