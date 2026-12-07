import { AlertTriangle } from "lucide-react";
import Link from "@/components/ui/AppLink";
import { formatCurrency } from "@/lib/labels";
import type { ValueOutlier } from "@/lib/stock";

/**
 * Lot 8 (A2) — « Valeur à vérifier »: the articles that weigh more than half
 * of the stock's value and more than 100 000 DH (`stockTotals().outliers`),
 * on the magasin's dashboard and on the stock page. Server- and client-safe
 * (no hooks). Nothing when there is none. « Corriger » is the administrator's
 * (`PATCH /api/stock/movements/[id]`): the magasinier is told to ask for it.
 */
export function StockValueNotice({
  outliers,
  stockHref,
  canCorrect,
}: {
  outliers: ValueOutlier[];
  stockHref?: string;
  /** The viewer is the administrator (the only one who sees « Corriger »). */
  canCorrect: boolean;
}) {
  if (outliers.length === 0) return null;
  return (
    <div role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <p className="flex items-start gap-2 font-semibold">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
        <span>
          {outliers.map((outlier) => (
            <span key={outlier.id || outlier.name} className="block">
              Valeur à vérifier : {outlier.name} — {formatCurrency(outlier.value)} ({outlier.share} % du total)
            </span>
          ))}
        </span>
      </p>
      <p className="mt-1 pl-6 text-amber-800">
        Une entrée a peut-être été saisie dans la mauvaise unité (le prix d&apos;un carton pour des pièces).{" "}
        {canCorrect
          ? "Ouvrez l'historique de l'article et corrigez l'entrée avec « Corriger »."
          : "Vérifiez-la dans l'historique de l'article et demandez à l'administrateur de la corriger (« Corriger »)."}
        {stockHref && (
          <>
            {" "}
            <Link
              href={stockHref}
              className="rounded font-medium text-amber-900 underline underline-offset-2 hover:text-amber-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
            >
              Ouvrir le stock
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
