import { describe, expect, it } from "vitest";
import { disableConfirmation, elevatedRoleWarning, grantsElevatedRole, roleChangeSummary, roleLabel } from "./account-confirmations";

describe("account confirmations (/admin/utilisateurs, lot 9)", () => {
  it("names the account and both roles of a change", () => {
    expect(roleChangeSummary({ name: "Compte Test", username: "test.l9" }, "RECEPTIONNISTE", "PROGRAMMATEUR")).toBe(
      "Rôle de Compte Test (test.l9) : Réceptionniste → Responsable des paramètres."
    );
    expect(roleChangeSummary({ name: "Compte Test" }, null, "ADMIN")).toBe("Rôle de Compte Test : aucun rôle → Administrateur.");
  });
  it("flags a change that grants the administration or the Direction", () => {
    expect(grantsElevatedRole("RECEPTIONNISTE", "ADMIN")).toBe(true);
    expect(grantsElevatedRole("TECHNICIEN", "DIRECTION")).toBe(true);
    expect(grantsElevatedRole("ADMIN", "ADMIN")).toBe(false);
    expect(grantsElevatedRole("ADMIN", "TECHNICIEN")).toBe(false);
    expect(elevatedRoleWarning("ADMIN")).toMatch(/administration du système/);
    expect(elevatedRoleWarning("DIRECTION")).toMatch(/validation administrative/);
  });
  it("names the account and says its sessions close before a disabling", () => {
    expect(disableConfirmation({ name: "Compte Test", username: "test.l9" })).toBe(
      "Désactiver le compte de Compte Test (test.l9) ? Ses sessions seront fermées immédiatement ; « Réactiver » lui rendra l'accès."
    );
  });
  it("reads an unknown stored role as it is", () => {
    expect(roleLabel("ANCIEN_ROLE")).toBe("ANCIEN_ROLE");
  });
});
