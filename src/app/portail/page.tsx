import Link from "@/components/ui/AppLink";
import { ArrowRight, CheckCircle2, FlaskConical, Inbox, Layers } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatCard } from "@/components/ui/StatCard";
import { formatDate } from "@/lib/labels";
import { portalQueryString } from "@/lib/portal-query";
import { loadPortalDashboard, requirePortalPage } from "@/lib/portal-server";
import { PortalClosed } from "./_components/PortalClosed";
import { AmendedBadge } from "./_components/StageBadge";
import { ReportLink } from "./_components/ReportLink";

export const metadata = { title: "Tableau de bord" };

/**
 * The client's dashboard (PORTAIL.md §2): their samples of the last 12
 * months by state, and the latest reports — amended ones first.
 */
export default async function PortailPage() {
  const { access } = await requirePortalPage();
  if (!access.ok) return <PortalClosed reason={access.reason} />;

  const dashboard = await loadPortalDashboard(access.clientId);
  const { counts, since } = dashboard;
  const list = (extra: Parameters<typeof portalQueryString>[0] = {}) =>
    `/portail/echantillons?${portalQueryString({ from: since, ...extra })}`;

  return (
    <div>
      <PageHeader
        badge="Espace client"
        title={access.clientName}
        subtitle={`Vos échantillons et vos rapports d'analyse depuis le ${formatDate(since)}.`}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {/* Each tile opens the list on exactly what it counts. The first one is
            the whole list of the 12 months, which shows the cancelled samples
            too (état « Annulé »), so it counts them. */}
        <StatCard href={list()} label="Échantillons (12 mois)" value={counts.total} icon={Layers} accent="brand" />
        <StatCard href={list({ stage: "RECU" })} label="Reçus" value={counts.RECU} icon={Inbox} accent="blue" />
        <StatCard href={list({ stage: "EN_ANALYSE" })} label="En analyse" value={counts.EN_ANALYSE} icon={FlaskConical} accent="amber" />
        <StatCard
          href={list({ stage: "RAPPORT_DISPONIBLE" })}
          label="Rapports disponibles"
          value={counts.RAPPORT_DISPONIBLE}
          icon={CheckCircle2}
          accent="emerald"
        />
      </div>

      <Card className="mt-5 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Rapports récents</h2>
          <Link
            href={list({ stage: "RAPPORT_DISPONIBLE" })}
            className="inline-flex min-h-[44px] items-center gap-1 text-sm font-medium text-brand hover:underline lg:min-h-0"
          >
            Tous les rapports
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
        {dashboard.recentReports.length === 0 ? (
          <p className="mt-4 rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
            Aucun rapport disponible sur les 12 derniers mois.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {dashboard.recentReports.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-800">
                    <span className="font-mono">{row.controlCode ?? row.serialNumber}</span>
                    <span className="truncate text-slate-600">{row.designation ?? "—"}</span>
                    {row.report?.amended && <AmendedBadge />}
                  </p>
                  {/* `sampledAt` is null on a deposit whose sampling time was
                      not declared: its entry instant is no sampling (R6). */}
                  <p className="mt-0.5 text-xs text-slate-500">
                    {row.siteName ?? "Siège"} · {row.sampledAt ? `prélevé le ${formatDate(row.sampledAt)}` : "date de prélèvement non déclarée"}
                    {row.report?.sentAt && <> · rapport envoyé le {formatDate(row.report.sentAt)}</>}
                  </p>
                </div>
                {row.report && <ReportLink sampleId={row.id} number={row.report.number} />}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <p className="mt-4 text-xs text-slate-500">
        Les résultats d&apos;analyse vous sont communiqués dans le rapport, une fois celui-ci envoyé par le
        laboratoire.
      </p>
    </div>
  );
}
