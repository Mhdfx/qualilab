import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Lot 9, slice S3 — the screens hide what the routes refuse without a
 * privilege (ROLES-MULTI-CASQUETTES.md §3.2: « server first; the UI only
 * hides what the server refuses »). Each decision is taken on the server
 * from the session (`privilege-gates.ts`) and handed down as a boolean;
 * pinned here from the sources.
 */

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");

describe("FICHE_CLIENT — « Créer / modifier une fiche client ou un site »", () => {
  it("the commercial fiche: « Modifier », the sites, « Facturé à », merge and attach only with it", () => {
    const page = read("app/commercial/[id]/page.tsx");
    expect(page).toContain("const recordsEditable = holdsClientRecords(session);");
    expect(page).toMatch(/action=\{\s*recordsEditable && \(\s*<Link\s+href=\{`\/commercial\/\$\{client\.id\}\/modifier`\}/);
    expect(page.match(/canEdit=\{!client\.archived && recordsEditable\}/g)).toHaveLength(2);
    expect(page).toContain("canMergeClients(session.via) && recordsEditable && !client.archived");
  });

  it("« Nouveau client » in the base, and the create / edit pages send the person back without it", () => {
    expect(read("app/commercial/page.tsx")).toContain("<ClientList clients={clients} canCreate={holdsClientRecords(session)} />");
    expect(read("components/clients/ClientList.tsx")).toMatch(/\{canCreate && \(\s*<Link\s+href="\/commercial\/nouveau"/);
    expect(read("app/commercial/nouveau/page.tsx")).toContain('if (!holdsClientRecords(session)) redirect("/commercial");');
    expect(read("app/commercial/[id]/modifier/page.tsx")).toContain("if (!holdsClientRecords(session)) redirect(`/commercial/${id}`);");
  });

  it("« + Nouveau client » and « + Nouveau site » of the visit and of the deposit", () => {
    expect(read("app/preleveur/nouvelle-visite/page.tsx")).toContain("canCreateClients={holdsClientRecords(session)}");
    expect(read("app/reception/nouveau-depot/page.tsx")).toContain("canCreateClients={holdsClientRecords(session)}");
    const visit = read("components/preleveur/VisitForm.tsx");
    expect(visit).toContain("allowCreate={canCreateClients ? CREATE_IN_THE_FIELD : undefined}");
    expect(visit).toContain("canCreate={canCreateClients}");
    const deposit = read("components/reception/DepositForm.tsx");
    expect(deposit).toContain("allowCreate={canCreateClients ? CREATE_AT_THE_COUNTER : undefined}");
    expect(deposit).toContain("canCreate={canCreateClients}");
    expect(read("components/commercial/SitePicker.tsx")).toContain("{canCreate && <option value={NEW_SITE}>+ Nouveau site…</option>}");
  });
});

describe("EXPORTS — « Exporter les journaux et récapitulatifs Excel »", () => {
  it("each export button is shown to a holder only", () => {
    const recherche = read("app/recherche/page.tsx");
    expect(recherche).toContain('const canExport = !restrictedAs(session.via, "TECHNICIEN") && holdsExports(session);');
    expect(read("app/commercial/[id]/page.tsx")).toContain("canExport={holdsExports(session)}");
    expect(read("components/commercial/ClientSummary.tsx")).toMatch(/\{canExport && \(\s*<a href=\{`\/api\/samples\/export\?/);
    expect(read("app/comptabilite/factures/page.tsx")).toContain("canExport={holdsExports(session)}");
    expect(read("components/FacturesList.tsx")).toContain("{canExport && <SalesJournalExport />}");
    expect(read("app/magasin/factures/page.tsx")).toContain("canExport={holdsExports(session)}");
    expect(read("components/magasin/PurchaseInvoicesManager.tsx")).toContain("{canExport && <ExportPanel today={today} labLayout={journalLabLayout} />}");
    expect(read("app/magasin/factures/echeances/page.tsx")).toContain("canExport={holdsExports(session)}");
    expect(read("components/magasin/DueMonthView.tsx")).toContain("{dueList && canExport && (");
    expect(read("app/magasin/paiements/page.tsx")).toContain("{list && holdsExports(session) && (");
    expect(read("app/magasin/stock/journal/page.tsx")).toContain("canExport={holdsExports(session)}");
    expect(read("components/magasin/StockJournalView.tsx")).toMatch(/\{canExport && \(\s*<div className="flex items-end">\s*<a\s+href=\{stockJournalHref\(filters\)\}/);
  });
});

describe("PRIX — « Voir les prix et tarifs »", () => {
  it("the programme sheet's section 7 follows the server's decision, never a role read in the browser", () => {
    const sheet = read("components/programmation/ProgrammeSheet.tsx");
    expect(sheet).not.toMatch(/import \{[^}]*seesBilling[^}]*\} from "@\/lib\/price-access"/);
    expect(sheet).not.toContain("seesBilling(role)");
    expect(sheet).toContain("const billing = seesPrices ? billingLines(draft, referential) : null;");
    expect(read("app/programmation/[id]/page.tsx")).toContain("seesPrices={seesBilling(session)}");
  });
});

describe("ENVOI_RAPPORTS — the report cards", () => {
  it("« Envoyer / Renvoyer au client » needs the server's boolean as well as the casquette's rule", () => {
    expect(read("components/validation/ReportActions.tsx")).toContain(
      "const resendable = sendHere && sendsReports && canResendReport(role, status, amendmentPending, sent);"
    );
    expect(read("app/recherche/page.tsx")).toContain("sendsReports={holdsReportSend(session)}");
    expect(read("app/commercial/[id]/page.tsx")).toMatch(/canResendReport\(\s*session,/);
  });

  it("the validation panel never names a sending button to a validator without the privilege", () => {
    const panel = read("components/validation/ValidationPanel.tsx");
    expect(panel).toContain('{busy === "approve-send" ? "Validation et envoi…" : "Valider et envoyer"}');
    expect(panel).toMatch(/\? sendsReports\s*\? "Une alerte de contamination partira avec le rapport \(« Valider et envoyer »/);
    expect(panel).toContain(': "Une alerte de contamination partira avec le rapport, à son envoi par un profil autorisé."');
  });
});
