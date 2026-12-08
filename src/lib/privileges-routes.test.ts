import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Privilege } from "./privileges";
import type { Role } from "./roles";

/**
 * Lot 9, slice S3 — every route gated by a transverse privilege
 * (ROLES-MULTI-CASQUETTES.md §3.2), run for real behind a stubbed guard:
 * - without the privilege: 403 with the lab's words, BEFORE anything is
 *   read or written (the database stub records every access);
 * - with it: the gate lets the request through (it reaches its first
 *   read, which the stub answers by throwing).
 * The guard's own lists are pinned by the guard tests; here the session it
 * returns is the account under test (invented accounts only).
 */

const stubs = vi.hoisted(() => ({
  session: { current: null as unknown },
  touched: [] as string[],
  answers: {} as Record<string, (...args: unknown[]) => unknown>,
  audit: vi.fn(),
}));

class Reached extends Error {}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/audit", () => ({ logAudit: stubs.audit }));
vi.mock("@/lib/auth", () => ({
  requireApiRole: async () => stubs.session.current,
  requireRole: async () => stubs.session.current,
  getSession: async () => stubs.session.current,
}));
vi.mock("@/lib/prisma", () => {
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get(_target, op) {
          const key = `${name}.${String(op)}`;
          stubs.touched.push(key);
          const answer = stubs.answers[key];
          if (answer) return answer;
          return () => {
            throw new Reached(key);
          };
        },
      }
    );
  return {
    prisma: new Proxy(
      {},
      {
        get(_target, name) {
          if (name === "then") return undefined;
          return model(String(name));
        },
      }
    ),
  };
});

import { POST as postClient } from "../app/api/clients/route";
import { PATCH as patchClient } from "../app/api/clients/[id]/route";
import { POST as postSite } from "../app/api/clients/[id]/sites/route";
import { PATCH as patchSite } from "../app/api/clients/[id]/sites/[siteId]/route";
import { POST as postAttach } from "../app/api/clients/[id]/attach-as-site/route";
import { POST as postMerge } from "../app/api/clients/[id]/merge/route";
import { PUT as putBilledFor } from "../app/api/clients/[id]/billed-for/route";
import { GET as getSamplesExport } from "../app/api/samples/export/route";
import { GET as getSamplesRecap } from "../app/api/samples/recap/route";
import { GET as getInvoicesExport } from "../app/api/invoices/export/route";
import { GET as getPurchaseExport } from "../app/api/purchase-invoices/export/route";
import { GET as getEcheances } from "../app/api/purchase-invoices/echeances/route";
import { GET as getPayments } from "../app/api/purchase-payments/route";
import { GET as getStockExport } from "../app/api/stock/journal/export/route";
import { POST as postReportSend } from "../app/api/samples/[id]/report/send/route";
import { GET as getSerieReports } from "../app/api/series/[id]/reports/route";
import { POST as postSerieReportsSend } from "../app/api/series/[id]/reports/send/route";

const REFUSALS: Record<Privilege, string> = {
  PRIX: "Votre profil n'est pas autorisé à voir les prix et tarifs.",
  FICHE_CLIENT: "Votre profil n'est pas autorisé à créer ou modifier une fiche client.",
  ENVOI_RAPPORTS: "Votre profil n'est pas autorisé à envoyer ou renvoyer les rapports par e-mail.",
  EXPORTS: "Votre profil n'est pas autorisé à exporter les journaux et récapitulatifs Excel.",
};

/** An invented session, as `requireApiRole` hands it to a route. */
function session(roles: Role[], privileges: Privilege[], via: Role[] = roles) {
  return {
    id: "u-l9-test",
    sessionId: "s-l9-test",
    username: "test.ui.l9",
    name: "TEST UI L9",
    role: roles[0],
    roles,
    via,
    homeRole: roles[0],
    privileges: new Set(privileges),
    mustChangePassword: false,
  };
}

const ID = { params: Promise.resolve({ id: "c-test" }) };
const SITE = { params: Promise.resolve({ id: "c-test", siteId: "s-test" }) };
const json = (url: string, method: string, body: unknown) =>
  new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

type Outcome = { status: number; error?: string } | { threw: string };

async function outcome(call: () => Promise<Response>): Promise<Outcome> {
  try {
    const response = await call();
    const text = await response.clone().text();
    let error: string | undefined;
    try {
      error = (JSON.parse(text) as { error?: string }).error;
    } catch {
      error = undefined;
    }
    return { status: response.status, error };
  } catch (thrown) {
    return { threw: thrown instanceof Error ? thrown.message : String(thrown) };
  }
}

type Gated = { name: string; privilege: Privilege; roles: Role[]; call: () => Promise<Response> };

const GATED: Gated[] = [
  // « Créer / modifier une fiche client ou un site »
  { name: "POST /api/clients", privilege: "FICHE_CLIENT", roles: ["RECEPTIONNISTE"], call: () => postClient(json("http://l/api/clients", "POST", { name: "Client inventé" })) },
  { name: "PATCH /api/clients/[id]", privilege: "FICHE_CLIENT", roles: ["GESTIONNAIRE"], call: () => patchClient(json("http://l/api/clients/c-test", "PATCH", { name: "Client inventé" }), ID) },
  { name: "POST /api/clients/[id]/sites", privilege: "FICHE_CLIENT", roles: ["PRELEVEUR"], call: () => postSite(json("http://l/x", "POST", { name: "Site inventé" }), ID) },
  { name: "PATCH /api/clients/[id]/sites/[siteId]", privilege: "FICHE_CLIENT", roles: ["GESTIONNAIRE"], call: () => patchSite(json("http://l/x", "PATCH", { name: "Site inventé" }), SITE) },
  { name: "POST /api/clients/[id]/attach-as-site", privilege: "FICHE_CLIENT", roles: ["GESTIONNAIRE"], call: () => postAttach(json("http://l/x", "POST", { targetId: "c-other" }), ID) },
  { name: "POST /api/clients/[id]/merge", privilege: "FICHE_CLIENT", roles: ["GESTIONNAIRE"], call: () => postMerge(json("http://l/x", "POST", { targetId: "c-other" }), ID) },
  { name: "PUT /api/clients/[id]/billed-for", privilege: "FICHE_CLIENT", roles: ["GESTIONNAIRE"], call: () => putBilledFor(json("http://l/x", "PUT", { billingClientId: null }), ID) },
  // « Exporter les journaux et récapitulatifs Excel »
  { name: "GET /api/samples/export", privilege: "EXPORTS", roles: ["RECEPTIONNISTE"], call: () => getSamplesExport(new Request("http://l/api/samples/export")) },
  { name: "GET /api/samples/recap", privilege: "EXPORTS", roles: ["VALIDATEUR"], call: () => getSamplesRecap(new Request("http://l/api/samples/recap")) },
  { name: "GET /api/invoices/export", privilege: "EXPORTS", roles: ["COMPTABLE"], call: () => getInvoicesExport(new Request("http://l/api/invoices/export?du=2026-11-01&au=2026-11-30")) },
  { name: "GET /api/purchase-invoices/export", privilege: "EXPORTS", roles: ["ACHATS"], call: () => getPurchaseExport(new Request("http://l/api/purchase-invoices/export?mois=2026-11")) },
  { name: "GET /api/purchase-invoices/echeances?format=xlsx", privilege: "EXPORTS", roles: ["ACHATS"], call: () => getEcheances(new Request("http://l/api/purchase-invoices/echeances?mois=2026-11&format=xlsx")) },
  { name: "GET /api/purchase-payments?format=xlsx", privilege: "EXPORTS", roles: ["ACHATS"], call: () => getPayments(new Request("http://l/api/purchase-payments?format=xlsx")) },
  { name: "GET /api/stock/journal/export", privilege: "EXPORTS", roles: ["MAGASINIER"], call: () => getStockExport(new Request("http://l/api/stock/journal/export")) },
  // « Envoyer / renvoyer les rapports validés par e-mail » — the série's routes
  { name: "GET /api/series/[id]/reports", privilege: "ENVOI_RAPPORTS", roles: ["VALIDATEUR"], call: () => getSerieReports(new Request("http://l/x"), ID) },
  { name: "POST /api/series/[id]/reports/send", privilege: "ENVOI_RAPPORTS", roles: ["DIRECTION"], call: () => postSerieReportsSend(json("http://l/x", "POST", { samples: ["s-1"] }), ID) },
];

beforeEach(() => {
  stubs.touched.length = 0;
  stubs.answers = {};
  stubs.audit.mockReset();
});

describe("a route gated by a privilege refuses the person without it — before reading anything", () => {
  for (const gated of GATED) {
    it(`${gated.name}: 403 « ${REFUSALS[gated.privilege]} »`, async () => {
      // The casquette the guard admits, every privilege but this one.
      const others = (["PRIX", "FICHE_CLIENT", "ENVOI_RAPPORTS", "EXPORTS"] as const).filter((p) => p !== gated.privilege);
      stubs.session.current = session(gated.roles, [...others]);
      expect(await outcome(gated.call)).toEqual({ status: 403, error: REFUSALS[gated.privilege] });
      expect(stubs.touched).toEqual([]);
      expect(stubs.audit).not.toHaveBeenCalled();
    });
  }
});

describe("…and lets the person holding it through", () => {
  for (const gated of GATED) {
    it(`${gated.name}: past the gate`, async () => {
      stubs.session.current = session(gated.roles, [gated.privilege]);
      const result = await outcome(gated.call);
      // It went on: a read (the stub throws), or the route's own answer — never the privilege's refusal.
      if ("threw" in result) expect(result.threw).not.toBe("");
      else expect(result.error).not.toBe(REFUSALS[gated.privilege]);
    });
  }
});

describe("POST /api/samples/[id]/report/send — casquette AND privilege, the switch authoritative", () => {
  const sent = { sentAt: new Date("2026-12-01T09:00:00Z"), amendedAt: null, amendmentPending: false };
  const call = () => postReportSend(json("http://l/x", "POST", {}), { params: Promise.resolve({ id: "s-test" }) });

  it("a validateur whose box is unticked: 403, nothing sent", async () => {
    stubs.answers["report.findUnique"] = async () => sent;
    stubs.session.current = session(["VALIDATEUR"], ["EXPORTS"]);
    expect(await outcome(call)).toEqual({ status: 403, error: REFUSALS.ENVOI_RAPPORTS });
    expect(stubs.touched).toEqual(["report.findUnique"]);
  });

  it("a gestionnaire holding the privilege: still refused while COMMERCIAL_RESENDS_REPORTS is off (04/11)", async () => {
    stubs.answers["report.findUnique"] = async () => sent;
    stubs.session.current = session(["GESTIONNAIRE"], ["PRIX", "FICHE_CLIENT", "ENVOI_RAPPORTS", "EXPORTS"]);
    expect(await outcome(call)).toEqual({ status: 403, error: "Votre profil n'est pas autorisé à envoyer les rapports." });
  });

  it("a validateur holding it goes on to the send (no report read for the refusal)", async () => {
    stubs.session.current = session(["VALIDATEUR"], ["ENVOI_RAPPORTS"]);
    const result = await outcome(call);
    expect("threw" in result || result.error !== REFUSALS.ENVOI_RAPPORTS).toBe(true);
    expect(stubs.touched).not.toContain("report.findUnique");
  });
});

describe("« Valider et envoyer » — the approval routes refuse the send, never the signature", () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

  for (const [path, signer] of [
    ["../app/api/samples/[id]/validation/route.ts", "return answer(await approveSample("],
    ["../app/api/series/[id]/validation/route.ts", "const serie = await serieHeader(id);"],
  ] as const) {
    it(`${path.replace("../app/", "")}: 403 before anything is signed when « send » is asked without the privilege`, () => {
      const whole = read(path);
      const source = whole.slice(whole.indexOf("export async function POST"));
      const gate = source.indexOf("&& !sendsReports(session)) {");
      expect(gate, path).toBeGreaterThan(0);
      expect(source.slice(gate, gate + 160)).toContain("PRIVILEGE_REFUSALS.ENVOI_RAPPORTS }, { status: 403 }");
      expect(gate).toBeLessThan(source.indexOf(signer));
    });
  }

  it("the panels offer « Valider et envoyer » to a holder of the privilege only", () => {
    const panel = read("../components/validation/ValidationPanel.tsx");
    expect(panel).toMatch(/\{sendsReports && \(\s*<SecondaryButton[\s\S]{0,200}send\("approve", true\)/);
    expect(panel).toContain("{(!reportNumber || amendment) && sendsReports && (");
    const batch = read("../components/validation/SerieBatchActions.tsx");
    expect(batch).toContain('{count > 0 && action === "approve" && sendsReports && (');
    const page = read("../app/validation/[id]/page.tsx");
    expect(page).toContain("sendsReports={sendsReports(session)}");
    expect(page).toContain("canResendReport(session, sample.status, report.amendmentPending, sent)");
    expect(read("../app/validation/page.tsx")).toContain("sendsReports={sendsReports(session)}");
  });
});

describe("every gated route calls its gate right after its guard (source pins)", () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(`../app/api/${path}`, import.meta.url)), "utf8");
  const PINS: [string, Privilege][] = [
    ["clients/route.ts", "FICHE_CLIENT"],
    ["clients/[id]/route.ts", "FICHE_CLIENT"],
    ["clients/[id]/sites/route.ts", "FICHE_CLIENT"],
    ["clients/[id]/sites/[siteId]/route.ts", "FICHE_CLIENT"],
    ["clients/[id]/attach-as-site/route.ts", "FICHE_CLIENT"],
    ["clients/[id]/merge/route.ts", "FICHE_CLIENT"],
    ["clients/[id]/billed-for/route.ts", "FICHE_CLIENT"],
    ["samples/export/route.ts", "EXPORTS"],
    ["samples/recap/route.ts", "EXPORTS"],
    ["invoices/export/route.ts", "EXPORTS"],
    ["purchase-invoices/export/route.ts", "EXPORTS"],
    ["purchase-invoices/echeances/route.ts", "EXPORTS"],
    ["purchase-payments/route.ts", "EXPORTS"],
    ["stock/journal/export/route.ts", "EXPORTS"],
  ];
  for (const [path, privilege] of PINS) {
    it(`${path}: privilegeRefusal(session, "${privilege}")`, () => {
      const source = read(path);
      expect(source).toContain(`const notAllowed = privilegeRefusal(session, "${privilege}");`);
      expect(source).toContain("if (notAllowed) return NextResponse.json({ error: notAllowed }, { status: 403 });");
    });
  }

  it("the official ONSSA export and the admin backups are NOT gated by EXPORTS (§3.2)", () => {
    expect(read("onssa/rapport/route.ts")).not.toContain("privilegeRefusal");
    expect(read("admin/backups/journal/route.ts")).not.toContain("privilegeRefusal");
  });
});
