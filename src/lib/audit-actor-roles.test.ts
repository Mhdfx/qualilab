import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Lot 9 — ISO (e) (ROLES-MULTI-CASQUETTES.md §4 e): every journal entry
 * records the casquettes its actor held at that moment (`AuditLog.actorRoles`),
 * the journal prints them — « non enregistrées (avant le lot 9) » for older
 * entries, never the actor's role of today — and a change of habilitations
 * reads before → after. The database is stubbed; invented accounts only.
 */

const stubs = vi.hoisted(() => ({
  prisma: {
    auditLog: { create: vi.fn() },
    userRole: { findMany: vi.fn() },
    user: { findUnique: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: stubs.prisma }));

import { actorRolesOf, actorRolesValue, logAudit, readActorRoles } from "./audit";
import { actorRolesCaption, habilitationJournalLines, habilitationsAudit } from "./habilitations-admin";
import type { Habilitations } from "./habilitations-server";

const written = () => stubs.prisma.auditLog.create.mock.calls.map(([args]) => args.data);

beforeEach(() => {
  vi.clearAllMocks();
  stubs.prisma.auditLog.create.mockResolvedValue({});
  stubs.prisma.userRole.findMany.mockResolvedValue([]);
  stubs.prisma.user.findUnique.mockResolvedValue(null);
});

describe("actorRoles — the value stored", () => {
  it("the casquettes in pôle order, comma-joined; null for none", () => {
    expect(actorRolesValue(["QUALITE", "VALIDATEUR"])).toBe("VALIDATEUR,QUALITE");
    expect(actorRolesValue("ADMIN")).toBe("ADMIN");
    expect(actorRolesValue([])).toBeNull();
    expect(actorRolesValue(undefined)).toBeNull();
  });

  it("read back for the journal: unknown values dropped, null before lot 9", () => {
    expect(actorRolesOf("VALIDATEUR,QUALITE")).toEqual(["VALIDATEUR", "QUALITE"]);
    expect(actorRolesOf("CHEF,ADMIN")).toEqual(["ADMIN"]);
    expect(actorRolesOf(null)).toBeNull();
    expect(actorRolesOf("")).toBeNull();
  });
});

describe("logAudit — fills actorRoles", () => {
  it("from the caller's session when given (no extra read)", async () => {
    await logAudit({ actorId: "u-1", action: "X", entity: "User", actorRoles: ["RECEPTIONNISTE", "PROGRAMMATEUR"] });
    expect(written()[0]).toMatchObject({ actorId: "u-1", actorRoles: "RECEPTIONNISTE,PROGRAMMATEUR" });
    expect(stubs.prisma.userRole.findMany).not.toHaveBeenCalled();
  });

  it("otherwise from the actor's rows in force (one read of the account with its rows), else its role's legacy bundle", async () => {
    stubs.prisma.user.findUnique.mockResolvedValueOnce({
      role: "DIRECTION",
      habilitationsRole: "DIRECTION",
      roleGrants: [{ role: "DIRECTION" }, { role: "QUALITE" }],
    });
    await logAudit({ actorId: "u-2", action: "X", entity: "Sample" });
    expect(stubs.prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: "u-2" },
      select: { role: true, habilitationsRole: true, roleGrants: { select: { role: true } } },
    });
    expect(written()[0].actorRoles).toBe("DIRECTION,QUALITE");

    stubs.prisma.user.findUnique.mockResolvedValueOnce({ role: "MAGASINIER", habilitationsRole: null, roleGrants: [] });
    await logAudit({ actorId: "u-3", action: "X", entity: "Sample" });
    expect(written()[1].actorRoles).toBe("ACHATS,MAGASINIER");

    // Rows written for DIRECTION, role changed to VALIDATEUR by the previous version.
    stubs.prisma.user.findUnique.mockResolvedValueOnce({
      role: "VALIDATEUR",
      habilitationsRole: "DIRECTION",
      roleGrants: [{ role: "DIRECTION" }, { role: "QUALITE" }],
    });
    await logAudit({ actorId: "u-5", action: "X", entity: "Sample" });
    expect(written()[2].actorRoles).toBe("VALIDATEUR,QUALITE");
    expect(stubs.prisma.userRole.findMany).not.toHaveBeenCalled();
  });

  it("no actor (the system) or a failed read: the entry is still written, without casquettes", async () => {
    await logAudit({ actorId: null, action: "X", entity: "Sample" });
    expect(written()[0]).not.toHaveProperty("actorRoles");
    stubs.prisma.user.findUnique.mockRejectedValueOnce(new Error("down"));
    expect(await logAudit({ actorId: "u-4", action: "X", entity: "Sample" })).toBe(true);
    expect(written()[1]).not.toHaveProperty("actorRoles");
    expect(await readActorRoles(null)).toBeNull();
  });
});

describe("the bulk journal writers fill it too (factcheck §7)", () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

  it("reclassify, family split, legacy catalogue", () => {
    expect(source("../app/api/parameters/reclassify/route.ts")).toContain("actorRoles: actorRolesValue(session.roles)");
    const split = source("../app/api/product-types/[id]/split/route.ts");
    expect(split).toContain("const actorRoles = actorRolesValue(session.roles);");
    expect(split.match(/actorId: session\.id, actorRoles, action:/g)).toHaveLength(3);
    const legacy = source("./legacy-catalogue-import.ts");
    expect(legacy).toContain("const actorRoles = await readActorRoles(actorId);");
    expect(legacy).toMatch(/actorId,\s+\/\/[^\n]*\n\s+actorRoles,/);
  });

  it("the journal page prints the casquettes of the entry, never the actor's role of today", () => {
    const page = source("../app/admin/journal/page.tsx");
    expect(page).toContain("actorRoles: true");
    expect(page).toContain("actorRolesCaption(actorRoles)");
    expect(page).not.toContain("entry.actor?.role");
  });
});

describe("before → after of a change of habilitations", () => {
  const before: Habilitations = { roles: ["RECEPTIONNISTE"], homeRole: null, role: "RECEPTIONNISTE", privileges: ["FICHE_CLIENT", "EXPORTS"] };

  it("casquettes and privileges are two entries, each only when it moved", () => {
    const after: Habilitations = {
      roles: ["RECEPTIONNISTE", "PROGRAMMATEUR"],
      homeRole: "PROGRAMMATEUR",
      role: "PROGRAMMATEUR",
      privileges: ["PRIX", "FICHE_CLIENT", "EXPORTS"],
    };
    const audit = habilitationsAudit("l9.recep", before, after, "manuel");
    expect(audit.roles).toEqual({
      username: "l9.recep",
      before: { roles: ["RECEPTIONNISTE"], homeRole: null, role: "RECEPTIONNISTE" },
      after: { roles: ["RECEPTIONNISTE", "PROGRAMMATEUR"], homeRole: "PROGRAMMATEUR", role: "PROGRAMMATEUR" },
      added: ["PROGRAMMATEUR"],
      removed: [],
    });
    expect(audit.privileges).toMatchObject({ added: ["PRIX"], removed: [], source: "manuel", before: { PRIX: false }, after: { PRIX: true } });
    expect(habilitationsAudit("l9.recep", before, before, "standard")).toEqual({ roles: null, privileges: null });
  });

  it("the journal reads « Avant … → Après … », the privileges added and removed", () => {
    expect(
      habilitationJournalLines("USER_ROLES_CHANGED", {
        before: { roles: ["RECEPTIONNISTE"], homeRole: null },
        after: { roles: ["RECEPTIONNISTE", "PROGRAMMATEUR"], homeRole: "PROGRAMMATEUR" },
      })
    ).toEqual(["Avant : Réceptionniste → Après : Réceptionniste, Responsable des paramètres", "Accueil principal : /programmation"]);
    // Locks tester, defect 3: the whole list of the 4 privileges before → after.
    expect(
      habilitationJournalLines("USER_PRIVILEGES_CHANGED", {
        before: { PRIX: false, FICHE_CLIENT: true, ENVOI_RAPPORTS: false, EXPORTS: true },
        after: { PRIX: true, FICHE_CLIENT: true, ENVOI_RAPPORTS: false, EXPORTS: false },
        added: ["PRIX"],
        removed: ["EXPORTS"],
        source: "manuel",
      })[0]
    ).toBe(
      "Avant : Créer / modifier une fiche client ou un site, Exporter les journaux et récapitulatifs Excel → Après : Voir les prix et tarifs, Créer / modifier une fiche client ou un site"
    );
    expect(habilitationJournalLines("USER_PRIVILEGES_CHANGED", { added: ["PRIX"], removed: ["EXPORTS"], source: "manuel" })).toEqual([
      "Ajoutés : Voir les prix et tarifs",
      "Retirés : Exporter les journaux et récapitulatifs Excel",
    ]);
    expect(habilitationJournalLines("SAMPLE_RECEIVED", {})).toEqual([]);
    expect(actorRolesCaption(null)).toBe("casquettes non enregistrées (avant le lot 9)");
    expect(actorRolesCaption(["ADMIN"])).toBe("Administrateur");
  });
});
