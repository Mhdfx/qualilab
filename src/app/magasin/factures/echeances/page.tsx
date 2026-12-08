import { requireRole } from "@/lib/auth";
import { holdsExports } from "@/lib/privilege-gates";
import { PageHeader } from "@/components/ui/PageHeader";
import { DueMonthView } from "@/components/magasin/DueMonthView";
import { labDayOf } from "@/lib/lab-time";
import { loadAchatSettings } from "@/lib/achat-settings";
import { PAYMENT_REQUIRES_TAX_CERTIFICATE, PURCHASE_PARTIAL_PAYMENTS } from "@/lib/lab-proposals";
import { dueWindowOptions } from "@/lib/purchase-due";
import { loadDueWindow } from "@/lib/purchase-invoices-server";

export const metadata = { title: "Échéances du mois" };

/**
 * « Échéances du mois » (lot 7A, RETOUR-LABO-06-12.md §3.2, point 3 of
 * 06/12): the supplier invoices whose due date falls in a month (the
 * laboratory's month by default), to follow and anticipate the payments —
 * options « payées » and « retards des mois précédents », the totals, the
 * Excel export of the same list, a payment per row. A sub-page rather than
 * a dialog: its address can be shared and printed.
 */
export default async function EcheancesDuMoisPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Belt and braces with the layout guard: a page must be safe on its own.
  const session = await requireRole("ACHATS", "ADMIN");
  const query = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (typeof value === "string") params.set(key, value);
  const now = new Date();
  const today = labDayOf(now);
  const parsed = dueWindowOptions(params, today);
  // An unreadable month falls back to the laboratory's month, said on the page.
  const options = parsed.ok ? parsed.options : { month: today.slice(0, 7), includePaid: false, includeOverdue: false };
  const settings = await loadAchatSettings();
  const dueList = await loadDueWindow(options, settings.withholding, now);

  return (
    <div>
      <PageHeader
        badge="Achat & Stock"
        title="Échéances du mois"
        subtitle="Les factures fournisseurs dont l'échéance tombe dans le mois choisi : suivez et anticipez les règlements."
      />
      <DueMonthView
        key={params.toString() || "mois"}
        options={options}
        invalidMonth={!parsed.ok}
        dueList={dueList}
        today={today}
        partialPayments={PURCHASE_PARTIAL_PAYMENTS}
        paymentRequiresCertificate={PAYMENT_REQUIRES_TAX_CERTIFICATE}
        canExport={holdsExports(session)}
      />
    </div>
  );
}
