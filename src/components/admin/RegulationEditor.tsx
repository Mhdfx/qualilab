"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/ui/AppLink";
import { Check, Scale } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { WrappingSelect } from "@/components/ui/WrappingSelect";

/**
 * The regulation proposed for a famille de produits' samples
 * (RETOUR-LABO-30-09.md, slice I). The technical validator confirms or
 * changes it per sample; the report prints the one chosen, frozen at
 * approval. The responsable des paramètres chooses it too (16/10, Q125);
 * the list itself stays the administrator's (`regulationsHref` null: no
 * link into a space he cannot open).
 */
export function RegulationEditor({
  typeId,
  initialId,
  options,
  familyDefault,
  regulationsHref,
}: {
  typeId: string;
  initialId: string | null;
  options: { id: string; title: string }[];
  familyDefault: string | null;
  /** Where the list is managed, for the administrator; null for anyone else. */
  regulationsHref: string | null;
}) {
  const router = useRouter();
  const [value, setValue] = useState(initialId ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const response = await fetch(`/api/product-types/${typeId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ regulationId: value || null }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Enregistrement impossible.");
        return;
      }
      setSaved(true);
      router.refresh();
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="mb-5 p-5">
      <form onSubmit={save} noValidate>
        <label htmlFor="pt-regulation" className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
          <Scale className="h-4 w-4 text-brand" aria-hidden="true" />
          Réglementation proposée pour cette famille
        </label>
        <p className="mt-1 text-sm text-slate-500">
          Le validateur technique la confirme ou la change pour chaque échantillon ; ensuite, son dernier choix
          pour le même produit du client est proposé en premier. Aucune : celle du domaine
          {familyDefault ? <> (« {familyDefault} »)</> : " (Réglages — aucune pour l'instant)"}.{" "}
          {regulationsHref ? (
            <>
              La liste se gère dans{" "}
              <Link href={regulationsHref} className="font-medium text-brand hover:underline">Réglementations</Link>.
            </>
          ) : (
            "La liste est tenue par l'administrateur."
          )}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {/* A regulation's long title wraps rather than being cut (RETOUR-LABO-19-10.md D-18). */}
          <WrappingSelect
            id="pt-regulation"
            variant="field"
            className="min-w-0 flex-1 basis-72"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setSaved(false);
            }}
            display={options.find((o) => o.id === value)?.title ?? "— celle du domaine —"}
          >
            <option value="">— celle du domaine —</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>{o.title}</option>
            ))}
          </WrappingSelect>
          <button
            type="submit"
            disabled={saving || value === (initialId ?? "")}
            className="inline-flex min-h-[44px] lg:min-h-[40px] items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-dark disabled:opacity-50"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>
          {saved && <span role="status" className="text-sm text-emerald-700">Enregistré.</span>}
        </div>
        {error && (
          <p role="alert" className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>
        )}
      </form>
    </Card>
  );
}
