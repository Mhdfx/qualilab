import { FileText } from "lucide-react";
import { portalReportHref } from "@/lib/portal-query";

/**
 * Download of a report through the portal route. A plain link (not a Next
 * <Link>): the PDF is rendered on demand and must never be prefetched.
 *
 * At least 44 px high on phones (audit lot 9: 16 px — the portal's main
 * action); compact again from `sm`, inside the desktop table. `button`: the
 * outlined form of the phone cards of « Mes échantillons ».
 */
export function ReportLink({
  sampleId,
  number,
  button = false,
}: {
  sampleId: string;
  number: string;
  button?: boolean;
}) {
  return (
    <a
      href={portalReportHref(sampleId)}
      target="_blank"
      rel="noopener"
      className={
        button
          ? "flex min-h-[44px] w-full min-w-0 items-center justify-center gap-2 rounded-xl border border-brand/30 bg-white px-3 text-center text-sm font-semibold text-brand transition hover:bg-brand-light focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          : "inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded text-sm font-semibold text-brand hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:min-h-0 sm:text-xs"
      }
      aria-label={`Télécharger le rapport ${number} (PDF)`}
    >
      <FileText className={button ? "h-4 w-4 shrink-0" : "h-3.5 w-3.5"} aria-hidden="true" />
      {button ? `Rapport ${number} (PDF)` : number}
    </a>
  );
}
