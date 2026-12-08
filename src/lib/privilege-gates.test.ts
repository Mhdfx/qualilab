import { describe, expect, it } from "vitest";
import {
  PRIVILEGE_REFUSALS,
  holderHolds,
  holderVia,
  holdsClientRecords,
  holdsExports,
  holdsPrices,
  holdsReportSend,
  privilegeRefusal,
} from "./privilege-gates";
import { BILLING_ROLES, ADVANCE_ROLES, billingAnswer, clientForRole, heldInvoiceFor, seesAdvance, seesBilling, siteForRole } from "./price-access";
import { canResendReport, reportSendRefusal, sendsReports, SEND_REPORT_ROLES } from "./report-actions";
import { serieActionRefusal } from "./serie-validation";
import { PRIVILEGES, effectivePrivileges, standardPrivileges, type Privilege } from "./privileges";
import { LEGACY_CASQUETTES, PRE_LOT9_ROLES, ROLES, type Role } from "./roles";

/**
 * Lot 9, slice S3 — the 4 transverse privileges (ROLES-MULTI-CASQUETTES.md
 * §3). Invented accounts only. What is pinned:
 * - a session decides with ITS privileges (ticked by the administrator), a
 *   role or a set of casquettes with their standard — exactly the rule of
 *   before lot 9 for every legacy role (backward compatibility);
 * - PRIX is never seen on the blind bench, whatever is ticked;
 * - the gestionnaire's resend stays behind `COMMERCIAL_RESENDS_REPORTS`
 *   (switch AND casquette AND privilege, §3.3).
 */

type Session = { id: string; roles: readonly Role[]; via: readonly Role[]; privileges: ReadonlySet<Privilege> };

/** An invented session: its casquettes, the request's `via` (all of them by default), its privileges. */
function session(roles: readonly Role[], privileges: Iterable<Privilege>, via: readonly Role[] = roles): Session {
  return { id: "u-test", roles, via, privileges: new Set(privileges) };
}

/** The session the migration gives a legacy account: its bundle, its standard privileges. */
function migrated(role: Role): Session {
  const roles = LEGACY_CASQUETTES[role];
  return session(roles, effectivePrivileges(roles, null));
}

const HELD = { number: "FAC-2026-00042" };

describe("what a holder is read as", () => {
  it("a session: its via; a role, a list: itself; anything else: nothing", () => {
    expect(holderVia(session(["RECEPTIONNISTE", "PROGRAMMATEUR"], [], ["PROGRAMMATEUR"]))).toEqual(["PROGRAMMATEUR"]);
    expect(holderVia("COMPTABLE")).toEqual(["COMPTABLE"]);
    expect(holderVia(["COMPTABLE", "ACHATS"])).toEqual(["COMPTABLE", "ACHATS"]);
    expect(holderVia({ id: "x", role: "DIRECTION" })).toEqual(["DIRECTION"]);
    expect(holderVia(null)).toEqual([]);
    expect(holderVia(undefined)).toEqual([]);
    expect(holderVia(42)).toEqual([]);
    expect(holderVia("PAS_UN_ROLE")).toEqual([]);
  });

  it("a session holds its privileges — the administrator's ticks, never the standard of its casquettes", () => {
    // A réceptionniste whose « Créer / modifier une fiche client » was unticked.
    const unticked = session(["RECEPTIONNISTE"], ["EXPORTS"]);
    expect(holderHolds(unticked, "FICHE_CLIENT")).toBe(false);
    expect(holderHolds(unticked, "EXPORTS")).toBe(true);
    // A programmateur given PRIX by the administrator.
    expect(holderHolds(session(["PROGRAMMATEUR"], ["PRIX", "EXPORTS"]), "PRIX")).toBe(true);
  });

  it("a role, a set of casquettes or an actor without privileges reads their standard", () => {
    for (const role of ROLES) {
      for (const privilege of PRIVILEGES) {
        expect(holderHolds(role, privilege), `${role} ${privilege}`).toBe(standardPrivileges(role).has(privilege));
      }
    }
    expect(holderHolds({ id: "x", via: ["ACHATS"] }, "EXPORTS")).toBe(true);
    // `roles` (every casquette of the person) wins over the request's `via` for the standard.
    expect(holderHolds({ id: "x", roles: ["COMPTABLE", "ACHATS"], via: ["ACHATS"] }, "PRIX")).toBe(true);
    expect(holderHolds(null, "EXPORTS")).toBe(false);
  });

  it("refuses in the lab's words, one message per privilege", () => {
    expect(privilegeRefusal(session(["GESTIONNAIRE"], ["PRIX"]), "FICHE_CLIENT")).toBe(
      "Votre profil n'est pas autorisé à créer ou modifier une fiche client."
    );
    expect(privilegeRefusal(session(["GESTIONNAIRE"], ["PRIX", "FICHE_CLIENT"]), "FICHE_CLIENT")).toBeNull();
    expect(new Set(Object.values(PRIVILEGE_REFUSALS)).size).toBe(PRIVILEGES.length);
    for (const message of Object.values(PRIVILEGE_REFUSALS)) expect(message).toMatch(/^Votre profil n'est pas autorisé à /);
  });
});

describe("backward compatibility — every legacy account keeps exactly what its role allowed", () => {
  it("prices: the migrated session sees them exactly when its role was a billing role", () => {
    for (const role of PRE_LOT9_ROLES) {
      const before = (BILLING_ROLES as readonly Role[]).includes(role);
      expect(seesBilling(migrated(role)), role).toBe(before);
      expect(seesBilling(role), role).toBe(before);
      expect(seesAdvance(migrated(role)), role).toBe((ADVANCE_ROLES as readonly Role[]).includes(role));
      expect(heldInvoiceFor(HELD, migrated(role)), role).toEqual({ number: before ? HELD.number : null, issued: true });
      expect("invoice" in billingAnswer(HELD, migrated(role)), role).toBe(before);
      expect("billedFor" in clientForRole({ id: "c", billedFor: null }, migrated(role)), role).toBe(before);
      expect("billingClient" in siteForRole({ id: "s", billingClient: null }, migrated(role)), role).toBe(before);
    }
  });

  it("the report sends: the migrated session sends exactly when its role sent", () => {
    for (const role of PRE_LOT9_ROLES) {
      expect(sendsReports(migrated(role)), role).toBe((SEND_REPORT_ROLES as readonly Role[]).includes(role));
      expect(serieActionRefusal("send", migrated(role)), role).toBe(serieActionRefusal("send", role));
      for (const sent of [true, false]) {
        expect(canResendReport(migrated(role), "VALIDE", false, sent), `${role} ${sent}`).toBe(canResendReport(role, "VALIDE", false, sent));
      }
    }
  });

  it("client records and exports: the standard of each legacy role is the migration's", () => {
    const CLIENT_RECORDS: Role[] = ["PRELEVEUR", "RECEPTIONNISTE", "GESTIONNAIRE", "ADMIN"];
    const EXPORTERS: Role[] = ["RECEPTIONNISTE", "PROGRAMMATEUR", "VALIDATEUR", "DIRECTION", "GESTIONNAIRE", "COMPTABLE", "MAGASINIER", "ADMIN"];
    for (const role of PRE_LOT9_ROLES) {
      expect(holdsClientRecords(migrated(role)), role).toBe(CLIENT_RECORDS.includes(role));
      expect(holdsExports(migrated(role)), role).toBe(EXPORTERS.includes(role));
    }
  });
});

describe("PRIX — « Voir les prix et tarifs »", () => {
  it("follows the administrator's tick on the circuit's screens", () => {
    // A Direction account whose PRIX was unticked: no catalogue price, no invoice number.
    const direction = session(["DIRECTION", "QUALITE"], ["ENVOI_RAPPORTS", "EXPORTS"]);
    expect(seesBilling(direction)).toBe(false);
    expect(heldInvoiceFor(HELD, direction)).toEqual({ number: null, issued: true });
    expect(billingAnswer(HELD, direction)).not.toHaveProperty("invoice");
    // A responsable des paramètres given PRIX: section 7 and the invoice number.
    const programmateur = session(["PROGRAMMATEUR"], ["PRIX", "EXPORTS"]);
    expect(seesBilling(programmateur)).toBe(true);
    expect(heldInvoiceFor(HELD, programmateur).number).toBe(HELD.number);
  });

  it("never on the blind bench, whatever is ticked", () => {
    expect(holdsPrices(session(["TECHNICIEN"], ["PRIX"]))).toBe(false);
    // The bench narrows a Technicien + Validateur to the technician (`benchActor`).
    expect(holdsPrices(session(["TECHNICIEN", "VALIDATEUR"], ["PRIX"], ["TECHNICIEN"]))).toBe(false);
    // Elsewhere the validateur's screen admits them through VALIDATEUR.
    expect(holdsPrices(session(["TECHNICIEN", "VALIDATEUR"], ["PRIX"], ["TECHNICIEN", "VALIDATEUR"]))).toBe(true);
  });

  it("the counter's advance stays the réception's, through its casquette, whatever its PRIX box says", () => {
    expect(seesAdvance(session(["RECEPTIONNISTE"], []))).toBe(true);
    expect(seesAdvance(session(["PROGRAMMATEUR"], []))).toBe(false);
    expect(seesAdvance(session(["PROGRAMMATEUR"], ["PRIX"]))).toBe(true);
  });
});

describe("ENVOI_RAPPORTS — « Envoyer / renvoyer les rapports validés par e-mail »", () => {
  const report = { sentAt: new Date("2026-12-01T10:00:00Z"), amendedAt: null, amendmentPending: false };

  it("a validateur whose box is unticked signs, but never sends", () => {
    const validateur = session(["VALIDATEUR"], ["EXPORTS"]);
    expect(sendsReports(validateur)).toBe(false);
    expect(reportSendRefusal(validateur, report)).toBe(PRIVILEGE_REFUSALS.ENVOI_RAPPORTS);
    expect(canResendReport(validateur, "VALIDE", false, false)).toBe(false);
    expect(canResendReport(validateur, "VALIDE", false, true)).toBe(false);
    // « Valider » is still offered: the step-2 rights are not the send's.
    expect(serieActionRefusal("approve", session(["DIRECTION"], []))).toBeNull();
    expect(serieActionRefusal("send", validateur)).toBe(PRIVILEGE_REFUSALS.ENVOI_RAPPORTS);
  });

  it("the privilege alone opens nothing: a casquette that sends is needed", () => {
    const comptable = session(["COMPTABLE"], ["PRIX", "ENVOI_RAPPORTS"]);
    expect(sendsReports(comptable)).toBe(false);
    expect(reportSendRefusal(comptable, report)).toBe("Votre profil n'est pas autorisé à envoyer les rapports.");
    expect(serieActionRefusal("send", comptable)).toBe("Votre profil n'est pas autorisé à envoyer les rapports.");
  });

  it("the gestionnaire's resend: the switch stays authoritative (décision du 04/11)", () => {
    const gestionnaire = session(["GESTIONNAIRE"], ["PRIX", "FICHE_CLIENT", "ENVOI_RAPPORTS", "EXPORTS"]);
    // Switch off (today): refused even with the privilege.
    expect(reportSendRefusal(gestionnaire, report, false)).toBe("Votre profil n'est pas autorisé à envoyer les rapports.");
    expect(canResendReport(gestionnaire, "VALIDE", false, true, false)).toBe(false);
    // Switch on: a version already sent, with the privilege only.
    expect(reportSendRefusal(gestionnaire, report, true)).toBeNull();
    expect(canResendReport(gestionnaire, "VALIDE", false, true, true)).toBe(true);
    const unticked = session(["GESTIONNAIRE"], ["PRIX"]);
    expect(reportSendRefusal(unticked, report, true)).toBe(PRIVILEGE_REFUSALS.ENVOI_RAPPORTS);
    expect(canResendReport(unticked, "VALIDE", false, true, true)).toBe(false);
  });

  it("the lab's example « Resp. Technique & Qualité » = Validateur + Qualité + Envoi e-mail sends", () => {
    expect(sendsReports(session(["VALIDATEUR", "QUALITE"], ["ENVOI_RAPPORTS"]))).toBe(true);
  });
});

describe("FICHE_CLIENT and EXPORTS", () => {
  it("follow the administrator's tick", () => {
    expect(holdsClientRecords(session(["RECEPTIONNISTE", "PROGRAMMATEUR"], ["FICHE_CLIENT", "EXPORTS"]))).toBe(true);
    expect(holdsClientRecords(session(["RECEPTIONNISTE"], ["EXPORTS"]))).toBe(false);
    expect(holdsExports(session(["COMPTABLE", "ACHATS"], ["PRIX", "EXPORTS"]))).toBe(true);
    expect(holdsExports(session(["COMPTABLE"], ["PRIX"]))).toBe(false);
  });

  it("the administrator holds all four by force", () => {
    const admin = session(["ADMIN"], effectivePrivileges(["ADMIN"], { privPrices: false, privClientRecords: false, privReportSend: false, privExports: false }));
    expect(holdsPrices(admin)).toBe(true);
    expect(holdsClientRecords(admin)).toBe(true);
    expect(holdsReportSend(admin)).toBe(true);
    expect(holdsExports(admin)).toBe(true);
  });
});
