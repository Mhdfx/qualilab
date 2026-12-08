import { describe, expect, it } from "vitest";
import { FORBIDDEN_PAIRS, PORTAL_EXCLUSIVE_MESSAGE } from "@/lib/casquettes";
import {
  HABILITATION_PRESETS,
  LAB_EXAMPLE_PRESETS,
  LEGACY_ROLE_PRESETS,
  presetById,
} from "@/lib/habilitation-presets";
import { standardPrivileges } from "@/lib/privileges";
import { LEGACY_CASQUETTES, PRE_LOT9_ROLES } from "@/lib/roles";
import {
  EMPTY_EDITOR_STATE,
  INCLUDED_IN_DIRECTION,
  applyPreset,
  applyStandard,
  casquetteBox,
  casquetteChips,
  chooseHome,
  editorChanged,
  editorRefusal,
  editorWarnings,
  homeOptions,
  initialEditorState,
  isPortalAccount,
  isoChips,
  openSpacesLabel,
  payloadOf,
  privilegeBox,
  saveBlocker,
  selectedHome,
  shownPrivileges,
  toggleCasquette,
  togglePrivilege,
  type EditorState,
} from "./habilitations-editor-logic";

/**
 * Lot 9 — the rules of the « Modifier les habilitations » editor
 * (ROLES-MULTI-CASQUETTES.md §5): what is ticked, greyed and why, the
 * accueil, « Pré-cocher les droits standards », the models, the ISO band
 * and the body sent. The server checks everything again; these rules make
 * the screen say it before « Enregistrer ».
 */

const SWITCHES = { commercialResendsReports: false };
const tick = (state: EditorState, ...roles: Parameters<typeof toggleCasquette>[1][]) =>
  roles.reduce((current, role) => toggleCasquette(current, role, true), state);

describe("casquettes — D2, the portal, Direction", () => {
  it("D2: once Technicien is ticked, Réceptionniste and Gestionnaire commercial are greyed with the decision's wording", () => {
    const state = tick(EMPTY_EDITOR_STATE, "TECHNICIEN");
    expect(casquetteBox(state, "RECEPTIONNISTE")).toEqual({ checked: false, disabled: true, reason: FORBIDDEN_PAIRS[0].message });
    expect(casquetteBox(state, "GESTIONNAIRE")).toEqual({ checked: false, disabled: true, reason: FORBIDDEN_PAIRS[1].message });
    // A greyed box changes nothing.
    expect(toggleCasquette(state, "RECEPTIONNISTE", true)).toBe(state);
    // And the other way round.
    const reception = tick(EMPTY_EDITOR_STATE, "RECEPTIONNISTE");
    expect(casquetteBox(reception, "TECHNICIEN").disabled).toBe(true);
    // Allowed neighbours stay free.
    expect(casquetteBox(state, "VALIDATEUR").disabled).toBe(false);
  });

  it("Portail client is exclusive both ways", () => {
    const lab = tick(EMPTY_EDITOR_STATE, "RECEPTIONNISTE", "PROGRAMMATEUR");
    const portal = toggleCasquette(lab, "CLIENT", true);
    expect(portal.roles).toEqual(["CLIENT"]);
    expect(portal.homeRole).toBeNull();
    expect(shownPrivileges(portal).size).toBe(0);
    const back = toggleCasquette(portal, "PRELEVEUR", true);
    expect(back.roles).toEqual(["PRELEVEUR"]);
  });

  it("Direction includes Validateur technique: shown ticked, disabled, « inclus »", () => {
    const state = tick(EMPTY_EDITOR_STATE, "VALIDATEUR", "DIRECTION");
    expect(state.roles).toEqual(["DIRECTION"]);
    expect(casquetteBox(state, "VALIDATEUR")).toEqual({ checked: true, disabled: true, reason: INCLUDED_IN_DIRECTION });
    // An account holding both (migrated or a script) keeps both: nothing is lost on save.
    const held = initialEditorState({ roles: ["DIRECTION", "VALIDATEUR", "QUALITE"], privileges: [], homeRole: null });
    expect(payloadOf(held).roles).toEqual(["VALIDATEUR", "DIRECTION", "QUALITE"]);
  });

  it("the refusal before « Enregistrer » is the server's wording; the portal also needs its client", () => {
    expect(editorRefusal(EMPTY_EDITOR_STATE)).toBe("Cochez au moins une casquette.");
    expect(editorRefusal({ ...EMPTY_EDITOR_STATE, roles: ["CLIENT", "ADMIN"] })).toBe(PORTAL_EXCLUSIVE_MESSAGE);
    expect(saveBlocker({ ...EMPTY_EDITOR_STATE, roles: ["CLIENT"] }, { clientChosen: false })).toContain("client");
    expect(saveBlocker({ ...EMPTY_EDITOR_STATE, roles: ["CLIENT"] }, { clientChosen: true })).toBeNull();
  });

  it("warnings never block: Technicien + Validateur says the self-validation is blocked by the server", () => {
    const state = tick(EMPTY_EDITOR_STATE, "TECHNICIEN", "VALIDATEUR");
    expect(editorRefusal(state)).toBeNull();
    expect(editorWarnings(state).join(" ")).toContain("Auto-validation bloquée par le serveur");
    const chip = isoChips(state).find((c) => c.key === "double");
    expect(chip).toMatchObject({ tone: "attention", note: "auto-validation bloquée par le serveur" });
  });
});

describe("privileges — standard, manual, forced, inert", () => {
  it("standard follows the casquettes; a manual tick switches to « manuel »", () => {
    const state = tick(EMPTY_EDITOR_STATE, "RECEPTIONNISTE");
    expect([...shownPrivileges(state)].sort()).toEqual(["EXPORTS", "FICHE_CLIENT"]);
    const manual = togglePrivilege(state, "PRIX", true, SWITCHES);
    expect(manual.mode).toBe("manuel");
    expect(payloadOf(manual).privileges).toEqual({ PRIX: true, FICHE_CLIENT: true, ENVOI_RAPPORTS: false, EXPORTS: true });
    expect(payloadOf(state).privileges).toBe("standard");
  });

  it("a forced privilege is ticked, disabled « inclus », and cannot be unticked", () => {
    const state = tick(EMPTY_EDITOR_STATE, "COMPTABLE");
    const box = privilegeBox(state, "PRIX", SWITCHES);
    expect(box).toMatchObject({ checked: true, disabled: true });
    expect(box.reason).toContain("inclus");
    expect(togglePrivilege(state, "PRIX", false, SWITCHES)).toBe(state);
  });

  it("inert privileges are greyed with the reason (blind bench, no report sender)", () => {
    const bench = tick(EMPTY_EDITOR_STATE, "TECHNICIEN");
    expect(privilegeBox(bench, "PRIX", SWITCHES)).toMatchObject({ disabled: true, reason: "sans effet : la paillasse est aveugle" });
    expect(privilegeBox(tick(EMPTY_EDITOR_STATE, "GESTIONNAIRE"), "ENVOI_RAPPORTS", SWITCHES).disabled).toBe(true);
  });

  it("removing Administrateur in manual mode does not leave its four forced privileges behind", () => {
    const admin = togglePrivilege(tick(EMPTY_EDITOR_STATE, "ADMIN", "TECHNICIEN"), "PRIX", true, SWITCHES);
    const manual = { ...admin, mode: "manuel" as const };
    const without = toggleCasquette(manual, "ADMIN", false);
    expect([...shownPrivileges(without)]).toEqual([]);
  });

  // Behaviour changed after the mobile tester's defect 1 (08/12): the accueil
  // the administrator chose is kept — it used to move to the first casquette.
  it("« Pré-cocher les droits standards »: only the privileges go back to the standard, the chosen accueil stays", () => {
    const state = togglePrivilege(tick(EMPTY_EDITOR_STATE, "PROGRAMMATEUR", "RECEPTIONNISTE"), "PRIX", true, SWITCHES);
    const standard = applyStandard({ ...state, homeRole: "PROGRAMMATEUR" });
    expect(standard).toEqual({ roles: ["RECEPTIONNISTE", "PROGRAMMATEUR"], privileges: [], mode: "standard", homeRole: "PROGRAMMATEUR" });
    // No accueil chosen: none is invented (the principal's home applies).
    expect(applyStandard({ ...state, homeRole: null }).homeRole).toBeNull();
  });
});

describe("accueil principal après connexion", () => {
  it("offers the distinct homes of the ticked casquettes (Validateur and Direction share /validation)", () => {
    const state = tick(EMPTY_EDITOR_STATE, "VALIDATEUR", "QUALITE");
    expect(homeOptions(state).map((o) => o.href)).toEqual(["/validation", "/qualite"]);
    const direction = { ...EMPTY_EDITOR_STATE, roles: ["VALIDATEUR", "DIRECTION"] as EditorState["roles"] };
    expect(homeOptions(direction).map((o) => o.href)).toEqual(["/validation"]);
  });

  it("defaults to where the account lands today (its principal), re-filters when a casquette goes", () => {
    let state = tick(EMPTY_EDITOR_STATE, "RECEPTIONNISTE", "PROGRAMMATEUR");
    expect(selectedHome(state)).toBe("RECEPTIONNISTE");
    state = chooseHome(state, "PROGRAMMATEUR");
    expect(state.homeRole).toBe("PROGRAMMATEUR");
    expect(chooseHome(state, "ADMIN")).toBe(state);
    state = toggleCasquette(state, "PROGRAMMATEUR", false);
    expect(state.homeRole).toBeNull();
    expect(selectedHome(state)).toBe("RECEPTIONNISTE");
  });
});

describe("« Modèles »", () => {
  it("one model per role of before lot 9: exactly that role's casquettes and standard privileges", () => {
    expect(LEGACY_ROLE_PRESETS.map((p) => p.homeRole)).toEqual(PRE_LOT9_ROLES.filter((r) => r !== "CLIENT"));
    for (const preset of LEGACY_ROLE_PRESETS) {
      expect([...preset.roles].sort(), preset.id).toEqual([...LEGACY_CASQUETTES[preset.homeRole]].sort());
      expect([...preset.privileges].sort(), preset.id).toEqual([...standardPrivileges(preset.roles)].sort());
      expect(applyPreset(preset).mode, preset.id).toBe("standard");
    }
  });

  it("the lab's 4 examples of 06/12", () => {
    expect(LAB_EXAMPLE_PRESETS.map((p) => [p.label, [...p.roles], [...p.privileges]])).toEqual([
      ["Accueil & Programmation", ["RECEPTIONNISTE", "PROGRAMMATEUR"], ["FICHE_CLIENT", "EXPORTS"]],
      ["Comptabilité générale", ["COMPTABLE", "ACHATS"], ["PRIX", "EXPORTS"]],
      ["Resp. Technique & Qualité", ["VALIDATEUR", "QUALITE"], ["ENVOI_RAPPORTS", "EXPORTS"]],
      ["Direction / Suppléant", ["DIRECTION", "QUALITE"], ["PRIX", "ENVOI_RAPPORTS", "EXPORTS"]],
    ]);
    // Every model passes the server's rules.
    for (const preset of HABILITATION_PRESETS) expect(editorRefusal(applyPreset(preset)), preset.id).toBeNull();
    expect(presetById("accueil-programmation")?.homeRole).toBe("RECEPTIONNISTE");
    expect(presetById("nope")).toBeNull();
  });
});

describe("band, changes, list chips", () => {
  it("« Menu unifié : N espaces ouverts »", () => {
    expect(openSpacesLabel(EMPTY_EDITOR_STATE)).toBe("Menu unifié : 0 espace ouvert");
    expect(openSpacesLabel(tick(EMPTY_EDITOR_STATE, "VALIDATEUR", "DIRECTION", "QUALITE"))).toBe("Menu unifié : 2 espaces ouverts");
    expect(isoChips(EMPTY_EDITOR_STATE, { duplicateName: true })[0]).toMatchObject({ key: "compte", tone: "attention" });
  });

  it("« Enregistrer » only when something differs from what the account holds", () => {
    const initial = initialEditorState({ roles: ["RECEPTIONNISTE"], privileges: ["FICHE_CLIENT", "EXPORTS"], homeRole: null });
    expect(initial.mode).toBe("standard");
    expect(editorChanged(initial, initial)).toBe(false);
    expect(editorChanged(initial, applyStandard(initial))).toBe(false);
    expect(editorChanged(initial, tick(initial, "PROGRAMMATEUR"))).toBe(true);
    expect(editorChanged(initial, togglePrivilege(initial, "EXPORTS", false, SWITCHES))).toBe(true);
    const custom = initialEditorState({ roles: ["RECEPTIONNISTE"], privileges: ["FICHE_CLIENT"], homeRole: null });
    expect(custom.mode).toBe("manuel");
  });

  it("the list shows the landing casquette first, then the others in pôle order", () => {
    expect(
      casquetteChips({ role: "RECEPTIONNISTE", roles: ["RECEPTIONNISTE", "PROGRAMMATEUR"], homeRole: "PROGRAMMATEUR" }).map((c) => [
        c.role,
        c.principal,
      ])
    ).toEqual([
      ["PROGRAMMATEUR", true],
      ["RECEPTIONNISTE", false],
    ]);
    // An older caller without the casquettes: the role alone.
    expect(casquetteChips({ role: "TECHNICIEN" }).map((c) => c.label)).toEqual(["Technicien (paillasse)"]);
    expect(isPortalAccount({ role: "CLIENT" })).toBe(true);
    expect(isPortalAccount({ role: "ADMIN", roles: ["ADMIN"] })).toBe(false);
  });
});
