import { holdsAny } from "@/lib/capacity";
import Link from "@/components/ui/AppLink";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  Mail,
  Phone,
  MapPin,
  Hash,
  FlaskConical,
  FileText,
  Archive,
  Pencil,
  GitMerge,
  ClipboardList,
} from "lucide-react";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { formatDate, formatCurrency } from "@/lib/labels";
import { holdingInvoiceItemWhere } from "@/lib/billing";
import { InvoiceStateBadge } from "@/components/invoices/InvoiceStateBadge";
import {
  documentLabel,
  invoiceFigures,
  LIST_GROUP_FILTER_HINTS,
  matchesListFilter,
  stateFilterWhere,
} from "@/components/invoices/invoice-view";
import { toMoney } from "@/lib/money";
import { Card } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatCard } from "@/components/ui/StatCard";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { TypeBadge } from "@/components/ui/TypeBadge";
import { SitesManager } from "@/components/commercial/SitesManager";
import { ClientSummary } from "@/components/commercial/ClientSummary";
import { ClientMergeActions } from "@/components/commercial/ClientMergeActions";
import { BillingClientsCard } from "@/components/commercial/BillingClientsCard";
import { ClientPricesCard } from "@/components/commercial/ClientPricesCard";
import { loadClientPriceRows } from "@/lib/client-prices-server";
import { LegacyHistoryCard } from "@/components/legacy-history/LegacyHistoryCard";
import { loadLegacyHistorySummary } from "@/lib/legacy-history-server";
import { canManageLegacyLinks } from "@/lib/legacy-history-links";
import {
  archivedBanner,
  archivedKind,
  canAttachAsSite,
  canMergeClients,
  importedParentId,
} from "@/components/commercial/client-actions-logic";
import { clientCompletionGaps, completionHint } from "@/lib/client-completion";
import { declaredSampledAt, parseSampleSearch, rechercheHref } from "@/lib/sample-search";
import { labDayOf } from "@/lib/lab-time";
import { parseView } from "@/lib/dashboard-view";
import {
  CLIENT_INVOICE_VIEW_FILTERS,
  CLIENT_INVOICE_VIEWS,
  CLIENT_INVOICES_ANCHOR,
  clientFicheHref,
} from "@/lib/management-views";
import { ViewFilterNotice } from "@/components/ui/ViewFilterNotice";
import { INVOICE_NOTICE_LABELS, sampleBillingNotices } from "@/lib/invoice-notices";
import { analysesChangedWhileHeld } from "@/lib/billing-hold";
import { amendedNumber } from "@/lib/report-amendment";
import { resolveRecipients } from "@/lib/email-recipients";
import { canResendReport, reportVersionSent } from "@/lib/report-actions";
import { holdsClientRecords, holdsExports } from "@/lib/privilege-gates";
import { ResendReportButton } from "@/components/validation/ResendReportButton";
import { searchConclusions } from "@/lib/sample-search-server";
import { billingFigures } from "@/components/invoices/invoice-queries";
import { invoicePdfPath } from "@/lib/invoice-html-layout";

/**
 * Fiche client 360° — everything the laboratory knows about one client on a
 * single screen: who they are, who receives their mail, their samples, their
 * reports and their invoices.
 */

export const metadata = { title: "Fiche client" };

/** How many invoices the « Factures » card shows, newest first. */
const RECENT_INVOICES = 25;

export default async function ClientDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireRole("GESTIONNAIRE", "ADMIN");
  // Lot 9 (slice S3): « Créer / modifier une fiche client ou un site » —
  // without it the fiche is read-only (the routes refuse it too).
  const recordsEditable = holdsClientRecords(session);
  // The invoice screen lives in the admin space; the gestionnaire gets the
  // PDF itself (its endpoint admits the role) instead of a silent bounce —
  // and, next to it, the same PDF one line per parameter (Q30).
  const invoiceHref = (id: string) =>
    holdsAny(session.via, ["ADMIN"]) ? `/admin/factures/${id}` : invoicePdfPath(id);
  const { id } = await params;

  // The summary's period (slice F): the current month by default.
  const raw = await searchParams;
  // The laboratory's today, the clock `parseSampleSearch` reads the period with.
  const today = labDayOf(new Date());
  const summaryParams = new URLSearchParams({
    client: id,
    du: typeof raw.du === "string" ? raw.du : `${today.slice(0, 7)}-01`,
    au: typeof raw.au === "string" ? raw.au : today,
  });
  const summarySearch = parseSampleSearch(summaryParams);
  // « Facturé » and « Encaissé » filter the « Factures » card below to the
  // documents each figure is made of (« comme un tri », ?vue=).
  const invoiceView = parseView(raw.vue, CLIENT_INVOICE_VIEWS);
  const invoiceGroup = invoiceView ? CLIENT_INVOICE_VIEW_FILTERS[invoiceView] : null;
  const period = { du: raw.du, au: raw.au };

  const [client, samples, invoices, figures, sampleCount, reportCount, summary, mergeEntry, prices, legacyHistory] =
    await Promise.all([
    prisma.client.findUnique({
      where: { id },
      include: {
        // D-04: a site's address receives only that site's mail — said here too.
        emails: { orderBy: { email: "asc" }, include: { site: { select: { name: true } } } },
        sites: {
          orderBy: [{ active: "desc" }, { name: "asc" }],
          include: { billingClient: { select: { id: true, name: true } } },
        },
        // CLIENTS-FUSION.md §2–4: where an archived duplicate went, and the
        // billing clients on either side of the link.
        mergedInto: { select: { id: true, name: true } },
        billedFor: { select: { id: true, name: true } },
        billingClients: { select: { id: true, name: true, archived: true }, orderBy: { name: "asc" } },
        billedSites: {
          select: { id: true, name: true, client: { select: { id: true, name: true } } },
          orderBy: { name: "asc" },
        },
      },
    }),
    prisma.sample.findMany({
      where: { clientId: id },
      select: {
        id: true,
        code: true,
        controlCode: true,
        type: true,
        status: true,
        produit: true,
        sampledAt: true,
        // A deposit without a declared sampling time: its `sampledAt` is the
        // instant it was entered, never printed as a sampling (R6 / C5).
        serie: { select: { samplingTimeDeclared: true } },
        // `amendedAt`: whether THIS version has left (`reportVersionSent`).
        report: { select: { number: true, version: true, sentAt: true, amendedAt: true, amendmentPending: true } },
        // Billed already? The programme lets the invoice precede the result.
        // Only a line that holds its sample counts (a draft or an issued
        // invoice): a cancelled invoice gave it back, a credit note never
        // carries one (FACTURATION.md §1–2).
        invoiceItems: { where: holdingInvoiceItemWhere(), select: { invoiceId: true }, take: 1 },
      },
      // The most recent first — an undeclared deposit by the instant it was entered.
      orderBy: { sampledAt: "desc" },
      take: 25,
    }),
    prisma.invoice.findMany({
      // AND-ed: the « Facturé » group carries its own OR.
      where: { AND: [{ clientId: id }, stateFilterWhere(invoiceGroup)] },
      select: {
        id: true,
        number: true,
        kind: true,
        status: true,
        issueDate: true,
        total: true,
        // What the invoice reads as (Émise, Partiellement payée, Annulée…).
        payments: { select: { amount: true } },
        creditNotes: { where: { kind: "AVOIR" }, select: { total: true } },
      },
      orderBy: { issueDate: "desc" },
      // One more than shown: says whether older ones exist.
      take: RECENT_INVOICES + 1,
    }),
    // « Facturé » and « Encaissé » over ALL the client's invoices — the list
    // on screen is only the 25 most recent. FACTURATION.md §4: billed =
    // issued, not cancelled, less the credit notes; collected = settlements.
    billingFigures({ clientId: id }),
    prisma.sample.count({ where: { clientId: id } }),
    prisma.report.count({ where: { sample: { clientId: id } } }),
    // Only the conclusions the summary counts (same filter, order and cap as the search).
    searchConclusions(summarySearch, { take: 5000 }),
    // « Fusionnée dans » or « Rattachée comme site de »: the journal knows which.
    prisma.auditLog.findFirst({
      where: { entity: "Client", entityId: id, action: { in: ["CLIENT_MERGED", "CLIENT_ATTACHED_AS_SITE"] } },
      orderBy: { createdAt: "desc" },
      select: { action: true },
    }),
    // Lot 4H, H5: the prices this client pays instead of the catalogue's (a
    // billing space: GESTIONNAIRE and ADMIN see prices, price-access.ts).
    loadClientPriceRows(id),
    // Lot 5B, HA5: the old software's history of this client (no price in it).
    loadLegacyHistorySummary(id),
  ]);

  if (!client) notFound();

  // « Analyses modifiées après facturation »: of the recent samples an
  // invoice holds, those whose analyses changed while it did.
  const analysesChanged = await analysesChangedWhileHeld(
    samples.flatMap((sample) => (sample.invoiceItems[0] ? [{ sampleId: sample.id, invoiceId: sample.invoiceItems[0].invoiceId }] : []))
  );

  // A client archived by the import of the sites before `mergedIntoId`
  // existed (07/10): its journal entry names the parent it became a site of.
  let importedParent: { id: string; name: string } | null = null;
  if (client.archived && !client.mergedInto) {
    const archivedEntry = await prisma.auditLog.findFirst({
      where: { entity: "Client", entityId: id, action: "CLIENT_ARCHIVED" },
      orderBy: { createdAt: "desc" },
      select: { metadata: true },
    });
    const parentId = importedParentId(archivedEntry?.metadata);
    if (parentId && parentId !== id) {
      importedParent = await prisma.client.findUnique({ where: { id: parentId }, select: { id: true, name: true } });
    }
  }
  const keptRecord = client.mergedInto ?? importedParent;
  const banner = client.mergedInto
    ? archivedBanner(archivedKind(mergeEntry?.action), client.mergedInto.name)
    : importedParent
      ? archivedBanner("attached", importedParent.name)
      : null;
  const activeBillingClients = client.billingClients.filter((row) => !row.archived);
  // Addresses on the fiche, yet a report without a site (the siège) would
  // reach nobody: every one of them belongs to a site (D-04).
  const onlySiteAddresses = resolveRecipients(client, "reports", null).otherSitesOnly;
  // « À compléter » (E3): created at the counter or in the field — what the
  // gestionnaire still owes it, until the whole fiche is saved.
  const completionGaps = client.toComplete ? clientCompletionGaps(client) : [];

  // What each invoice reads as (Émise, Partiellement payée, Annulée…); a
  // view keeps the documents of its group.
  const invoiceRows = invoices
    .map((invoice) => ({
      ...invoice,
      state: invoiceFigures({
        status: invoice.status,
        kind: invoice.kind,
        total: invoice.total,
        payments: invoice.payments.map((payment) => payment.amount),
        creditNotes: invoice.creditNotes.map((note) => note.total),
      }).state,
    }))
    .filter((invoice) => matchesListFilter(invoice.state, invoiceGroup))
    .slice(0, RECENT_INVOICES);
  const olderInvoices = invoices.length > RECENT_INVOICES;

  return (
    <div>
      <Link
        href="/commercial"
        className="mb-4 inline-flex min-h-[44px] items-center gap-1.5 rounded text-sm lg:min-h-0 font-medium text-slate-600 transition hover:text-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Base clients
      </Link>

      <PageHeader
        badge={client.archived ? "Client archivé" : "Fiche client"}
        title={client.name}
        subtitle={client.contact ?? "Vue d'ensemble de l'activité de ce client."}
        action={
          recordsEditable && (
          <Link
            href={`/commercial/${client.id}/modifier`}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white/15 px-4 text-sm font-semibold text-white backdrop-blur-sm transition hover:bg-white/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            Modifier
          </Link>
          )
        }
      />

      {keptRecord && banner && (
        <p className="mb-6 flex flex-wrap items-center gap-2 rounded-xl border border-brand/20 bg-brand-light/40 px-3 py-2.5 text-sm text-slate-700">
          <GitMerge className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
          {banner.lead}{" "}
          <Link
            href={`/commercial/${keptRecord.id}`}
            className="rounded font-semibold text-brand underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {banner.name}
          </Link>
          <span className="text-slate-500">
            — cette fiche est archivée ; son historique reste consultable ici.
          </span>
        </p>
      )}

      {client.toComplete && !client.archived && (
        <div className="mb-6 flex flex-wrap items-start gap-x-3 gap-y-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-900">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-300">
            <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
            À compléter
          </span>
          <p className="min-w-0 flex-1">
            Client créé au comptoir ou sur le terrain. {completionHint(completionGaps)}{" "}
            <Link
              href={`/commercial/${client.id}/modifier`}
              className="rounded font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-950 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
            >
              Compléter la fiche
            </Link>{" "}
            — l&apos;enregistrer retire ce signal.
          </p>
        </div>
      )}

      {client.archived && !keptRecord && (
        <p className="mb-6 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-600">
          <Archive className="h-4 w-4 shrink-0" aria-hidden="true" />
          Ce client est archivé : il n&apos;apparaît plus dans les listes de
          sélection, mais son historique reste consultable.
        </p>
      )}

      <section aria-label="Indicateurs" className="mb-8">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Échantillons"
            value={sampleCount}
            icon={FlaskConical}
            accent="blue"
            href={rechercheHref({ clientId: client.id })}
          />
          <StatCard
            label="Rapports"
            value={reportCount}
            icon={FileText}
            accent="emerald"
            href={rechercheHref({ clientId: client.id, withReport: true })}
          />
          <StatCard
            label="Facturé"
            value={formatCurrency(figures.billed)}
            icon={FileText}
            accent="brand"
            href={clientFicheHref(client.id, "facture", period)}
            active={invoiceView === "facture"}
          />
          <StatCard
            label="Encaissé"
            value={formatCurrency(figures.collected)}
            icon={FileText}
            accent="violet"
            href={clientFicheHref(client.id, "encaisse", period)}
            active={invoiceView === "encaisse"}
          />
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[320px_1fr]">
        <Card className="p-5 lg:sticky lg:top-4 lg:self-start">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Coordonnées
          </h2>
          <dl className="mt-4 space-y-3.5">
            <Field icon={Building2} label="Raison sociale">{client.name}</Field>
            <Field icon={Hash} label="ICE">
              {client.ice ? <span className="font-mono">{client.ice}</span> : <Missing />}
            </Field>
            {/* H2 (RETOUR-LABO-19-10.md, Q85): exported with the invoices, not printed. */}
            <Field icon={Hash} label="IF (identifiant fiscal)">
              {client.fiscalId ? <span className="font-mono">{client.fiscalId}</span> : <Missing />}
            </Field>
            <Field icon={Hash} label="RC (registre de commerce)">
              {client.tradeRegister ? <span className="font-mono">{client.tradeRegister}</span> : <Missing />}
            </Field>
            <Field icon={Mail} label="Email principal">{client.email ?? <Missing />}</Field>
            <Field icon={Phone} label="Téléphone">{client.phone ?? <Missing />}</Field>
            <Field icon={MapPin} label="Adresse">{client.address ?? <Missing />}</Field>
          </dl>

          <h2 className="mt-6 text-sm font-semibold uppercase tracking-wide text-slate-500">
            Destinataires
          </h2>
          {client.emails.length === 0 ? (
            <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
              Aucune adresse enregistrée — les rapports et alertes ne pourront
              pas être envoyés.
            </p>
          ) : (
            <>
              {onlySiteAddresses && (
                <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
                  Aucune adresse générale : chaque adresse ne reçoit que les envois
                  de son site — les rapports sans site (siège) ne pourront pas être
                  envoyés.
                </p>
              )}
              <ul className="mt-3 space-y-2">
                {client.emails.map((entry) => (
                  <li key={entry.id} className="rounded-xl bg-slate-50 px-3 py-2">
                    <p className="truncate text-sm font-medium text-slate-800">
                      {entry.email}
                    </p>
                    <p className="mt-0.5 flex flex-wrap gap-1.5 text-[11px]">
                      {entry.label && (
                        <span className="text-slate-500">{entry.label}</span>
                      )}
                      {entry.forReports && (
                        <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700">
                          rapports
                        </span>
                      )}
                      {entry.forAlerts && (
                        <span className="rounded-full bg-rose-50 px-1.5 py-0.5 font-medium text-rose-700">
                          alertes
                        </span>
                      )}
                      {entry.site && (
                        <span className="rounded-full bg-sky-50 px-1.5 py-0.5 font-medium text-sky-700">
                          site {entry.site.name} — ce site seulement
                        </span>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>

        <div className="space-y-5">
          <ClientSummary search={summarySearch} rows={summary.rows} total={summary.total} canExport={holdsExports(session)} />

          <SitesManager
            clientId={client.id}
            clientName={client.name}
            initial={client.sites}
            canEdit={!client.archived && recordsEditable}
            billingClients={activeBillingClients.map(({ id, name }) => ({ id, name }))}
          />

          <BillingClientsCard
            clientId={client.id}
            clientName={client.name}
            canEdit={!client.archived && recordsEditable}
            billedFor={client.billedFor}
            billingClients={client.billingClients.map((row) => ({
              ...row,
              sites: client.sites
                .filter((site) => site.billingClientId === row.id)
                .map((site) => ({ id: site.id, name: site.name })),
            }))}
            billedSites={client.billedSites}
          />

          <ClientPricesCard
            clientId={client.id}
            initialRows={prices}
            archived={client.archived}
            billedElsewhere={client.sites.flatMap((site) =>
              site.billingClient && site.billingClient.id !== client.id ? [{ site: site.name, billingClient: site.billingClient.name }] : []
            )}
          />

          <LegacyHistoryCard clientId={client.id} summary={legacyHistory} canManageLinks={canManageLegacyLinks(session.via) && !client.archived} />

          <Card className="p-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">
              Échantillons récents
            </h2>
            {samples.length === 0 ? (
              <Empty>Aucun échantillon pour ce client.</Empty>
            ) : (
              <ul className="divide-y divide-slate-100">
                {samples.map((sample) => {
                  // « Facturé avant résultat » / « annulé après facturation »
                  // (PROGRAMME.md §6), « Analyses modifiées après facturation »
                  // (16/10) — only once an invoice line names it.
                  const notices =
                    sample.invoiceItems.length > 0
                      ? sampleBillingNotices({
                          status: sample.status,
                          amendmentPending: sample.report?.amendmentPending === true,
                          analysesChanged: analysesChanged.has(sample.id),
                        })
                      : [];
                  const sampledAt = declaredSampledAt(sample.sampledAt, sample.serie.samplingTimeDeclared);
                  return (
                  <li key={sample.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-mono font-semibold text-slate-900">
                          {sample.controlCode ?? sample.code}
                        </span>
                        <TypeBadge type={sample.type} />
                        <StatusBadge status={sample.status} />
                        {notices.map((notice) => (
                          <span
                            key={notice}
                            title={INVOICE_NOTICE_LABELS[notice].hint}
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${
                              notice === "CANCELLED" || notice === "ANALYSES_CHANGED"
                                ? "bg-rose-50 text-rose-700 ring-rose-200"
                                : "bg-amber-50 text-amber-700 ring-amber-200"
                            }`}
                          >
                            {INVOICE_NOTICE_LABELS[notice].title}
                          </span>
                        ))}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {sample.produit ? `${sample.produit} · ` : ""}
                        {sampledAt
                          ? formatDate(sampledAt)
                          : sample.produit
                            ? "date de prélèvement non déclarée"
                            : "Date de prélèvement non déclarée"}
                      </p>
                    </div>
                    {sample.report && (
                      <div className="flex flex-col items-end gap-1">
                        <a
                          href={`/api/samples/${sample.id}/report`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[44px] items-center rounded-lg px-2 font-mono text-xs font-semibold text-brand transition lg:min-h-0 sm:py-1 hover:bg-brand-light focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        >
                          {amendedNumber(sample.report.number, sample.report.version)}
                        </a>
                        {/* The resend of a report already sent, from the client's
                            fiche (finalversion.md:116) — for the ADMIN only since
                            lot 4A (K8, Q9 of 04/11: `COMMERCIAL_RESENDS_REPORTS`
                            off, the gestionnaire no longer sends any report;
                            `canResendReport` decides). Its first send is the
                            validation's (28/10, K2). */}
                        {canResendReport(
                          session,
                          sample.status,
                          sample.report.amendmentPending,
                          reportVersionSent(sample.report)
                        ) && (
                          <span className="px-2">
                            <ResendReportButton
                              compact
                              sampleId={sample.id}
                              number={amendedNumber(sample.report.number, sample.report.version)}
                              sent={reportVersionSent(sample.report)}
                            />
                          </span>
                        )}
                      </div>
                    )}
                  </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <section
            id={CLIENT_INVOICES_ANCHOR}
            aria-labelledby="client-invoices-title"
            className="scroll-mt-24"
          >
            <Card className="p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2
                  id="client-invoices-title"
                  className="text-sm font-semibold uppercase tracking-wide text-slate-500"
                >
                  Factures
                </h2>
                {invoiceView && (
                  <ViewFilterNotice
                    label={CLIENT_INVOICE_VIEWS[invoiceView]}
                    resetHref={clientFicheHref(client.id, null, period)}
                  />
                )}
              </div>
              {invoiceGroup && (
                <p className="-mt-1 mb-3 text-xs text-slate-500">
                  Les {LIST_GROUP_FILTER_HINTS[invoiceGroup]}
                </p>
              )}
              {invoiceRows.length === 0 ? (
                <Empty>
                  {invoiceView ? "Aucune facture ne correspond à ce filtre." : "Aucune facture pour ce client."}
                </Empty>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {invoiceRows.map((invoice) => {
                    const { state } = invoice;
                    return (
                    <li key={invoice.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <Link
                          href={invoiceHref(invoice.id)}
                          target={holdsAny(session.via, ["ADMIN"]) ? undefined : "_blank"}
                          className="block min-w-0 rounded py-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:py-0"
                        >
                          <p className="font-mono text-sm font-semibold text-slate-900">
                            {documentLabel(invoice)}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {formatDate(invoice.issueDate)}
                          </p>
                        </Link>
                        {/* The admin finds this button on the invoice screen (FactureDetail). */}
                        {!holdsAny(session.via, ["ADMIN"]) && (
                          <a
                            href={invoicePdfPath(invoice.id, "parametre")}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Le même document, une ligne par paramètre : la quantité est le nombre d'analyses."
                            className="inline-flex min-h-[44px] items-center rounded text-xs font-semibold text-brand underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:mt-0.5 lg:min-h-0"
                          >
                            PDF par paramètre
                          </a>
                        )}
                      </div>
                      <div className="text-right">
                        <p
                          className={`text-sm font-semibold ${
                            state === "ANNULEE"
                              ? "text-slate-400 line-through decoration-slate-300"
                              : state === "BROUILLON"
                                ? "text-slate-500"
                                : "text-slate-900"
                          }`}
                        >
                          {state === "AVOIR" ? "− " : ""}
                          {formatCurrency(toMoney(invoice.total))}
                        </p>
                        <p className="mt-0.5">
                          <InvoiceStateBadge state={state} size="sm" />
                        </p>
                      </div>
                    </li>
                    );
                  })}
                </ul>
              )}
              {olderInvoices && (
                <p className="mt-3 text-xs text-slate-500">
                  Les {RECENT_INVOICES} plus récentes sont affichées.
                </p>
              )}
            </Card>
          </section>

          {canMergeClients(session.via) && recordsEditable && !client.archived && (
            <ClientMergeActions
              clientId={client.id}
              clientName={client.name}
              canAttach={canAttachAsSite(session.via)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function Field({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Building2;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
      <div className="min-w-0">
        <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
          {label}
        </dt>
        <dd className="mt-0.5 break-words text-sm font-medium text-slate-800">
          {children}
        </dd>
      </div>
    </div>
  );
}

function Missing() {
  return <span className="text-slate-400">Non renseigné</span>;
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-center text-sm text-slate-500">{children}</p>;
}
