/**
 * Lot 9 — the rules of the « Modifier les habilitations » editor
 * (ROLES-MULTI-CASQUETTES.md §5), pure so they are tested without a
 * browser: which boxes are ticked, greyed and why, the accueil choices, the
 * « Pré-cocher les droits standards » button, the models, the ISO band and
 * the body sent to the server.
 *
 * The editor only helps: the server checks every rule again at save time
 * (`writeHabilitations`, D2, the portal, the last administrator) and its
 * refusal is what the administrator reads.
 */
import {
  CASQUETTES,
  ESPACE_LABELS,
  ESPACE_OF,
  FORBIDDEN_PAIRS,
  combinationRefusal,
  combinationWarnings,
  espacesOf,
  homesOf,
  inPoleOrder,
  principalRoleFor,
} from "@/lib/casquettes";
import type { HabilitationPreset } from "@/lib/habilitation-presets";
import {
  PRIVILEGES,
  forcedPrivileges,
  inertPrivileges,
  standardPrivileges,
  type Privilege,
  type PrivilegeSwitches,
} from "@/lib/privileges";
import { ROLE_HOME, ROLE_LABELS, isRole, type Role } from "@/lib/roles";

/**
 * « standard »: the privileges follow the casquettes (the boxes move when a
 * casquette is ticked); « manuel »: the administrator ticked a privilege
 * himself — the journal says which (`source`).
 */
export type PrivilegeMode = "standard" | "manuel";

export type EditorState = {
  /** The casquettes ticked, in pôle order. */
  roles: Role[];
  /** The privileges ticked in « manuel » mode (ignored in « standard »). */
  privileges: Privilege[];
  mode: PrivilegeMode;
  /** « Accueil principal après connexion »; null = the principal casquette's home. */
  homeRole: Role | null;
};

/** What an account holds today, as the list and the edit page read it. */
export type HeldHabilitations = {
  roles: readonly string[];
  privileges: readonly string[];
  homeRole: string | null;
};

function samePrivileges(a: Iterable<Privilege>, b: Iterable<Privilege>): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((privilege) => right.has(privilege));
}

function ordered(privileges: Iterable<Privilege>): Privilege[] {
  const held = new Set(privileges);
  return PRIVILEGES.filter((privilege) => held.has(privilege));
}

/** The editor's state for an account: « standard » when its privileges are its casquettes' standard. */
export function initialEditorState(held: HeldHabilitations): EditorState {
  const roles = inPoleOrder(held.roles.filter(isRole));
  const privileges = ordered(held.privileges.filter((p): p is Privilege => (PRIVILEGES as readonly string[]).includes(p)));
  const homeRole = isRole(held.homeRole) && roles.includes(held.homeRole) ? held.homeRole : null;
  const mode: PrivilegeMode = samePrivileges(privileges, standardPrivileges(roles)) ? "standard" : "manuel";
  return { roles, privileges, mode, homeRole };
}

/** The editor's state of a new account: no casquette yet. */
export const EMPTY_EDITOR_STATE: EditorState = { roles: [], privileges: [], mode: "standard", homeRole: null };

/** The privileges the boxes show ticked: the standard or the manual choice, plus the forced ones. */
export function shownPrivileges(state: EditorState): Set<Privilege> {
  if (state.roles.includes("CLIENT") || state.roles.length === 0) return new Set();
  const out = state.mode === "standard" ? standardPrivileges(state.roles) : new Set(state.privileges);
  for (const privilege of forcedPrivileges(state.roles)) out.add(privilege);
  return out;
}

export const INCLUDED_IN_DIRECTION = "inclus dans Direction";

/** How a casquette's box is drawn. */
export type CasquetteBox = {
  checked: boolean;
  disabled: boolean;
  /** Why it is greyed (or included), shown as visible text and as the title. */
  reason: string | null;
};

/**
 * One casquette's box: Validateur technique is « inclus » once Direction is
 * ticked (Direction signs the technical validation too, 12/10); a D2
 * partner of a ticked casquette is greyed with the decision's wording.
 * Portail client is never greyed: ticking it unticks the rest (exclusive).
 */
export function casquetteBox(state: EditorState, role: Role): CasquetteBox {
  const held = state.roles;
  if (role === "VALIDATEUR" && held.includes("DIRECTION")) {
    return { checked: true, disabled: true, reason: INCLUDED_IN_DIRECTION };
  }
  const checked = held.includes(role);
  if (!checked) {
    for (const pair of FORBIDDEN_PAIRS) {
      const partner = pair.a === role ? pair.b : pair.b === role ? pair.a : null;
      if (partner && held.includes(partner)) return { checked: false, disabled: true, reason: pair.message };
    }
  }
  return { checked, disabled: false, reason: null };
}

/**
 * When the casquettes change in « manuel » mode, a privilege that was
 * forced and no longer is goes back to the new standard — removing the
 * Administrateur casquette must not leave its four privileges behind.
 */
function carriedPrivileges(state: EditorState, roles: Role[]): Privilege[] {
  if (state.mode === "standard") return state.privileges;
  const before = forcedPrivileges(state.roles);
  const after = forcedPrivileges(roles);
  const standard = standardPrivileges(roles);
  const out = new Set(state.privileges);
  for (const privilege of before) {
    if (after.has(privilege)) continue;
    if (standard.has(privilege)) out.add(privilege);
    else out.delete(privilege);
  }
  return ordered(out);
}

function withRoles(state: EditorState, roles: Role[]): EditorState {
  const next = inPoleOrder(roles);
  const homeRole = state.homeRole && next.includes(state.homeRole) ? state.homeRole : null;
  return { ...state, roles: next, privileges: carriedPrivileges(state, next), homeRole };
}

/**
 * Ticks or unticks a casquette. Portail client is exclusive both ways;
 * Direction includes Validateur technique (the separate box goes); a greyed
 * box (D2) changes nothing.
 */
export function toggleCasquette(state: EditorState, role: Role, on: boolean): EditorState {
  const box = casquetteBox(state, role);
  if (box.disabled) return state;
  if (!on) return withRoles(state, state.roles.filter((held) => held !== role));
  if (state.roles.includes(role)) return state;
  if (role === "CLIENT") return { roles: ["CLIENT"], privileges: [], mode: "standard", homeRole: null };
  let roles = state.roles.filter((held) => held !== "CLIENT");
  if (role === "DIRECTION") roles = roles.filter((held) => held !== "VALIDATEUR");
  return withRoles(state, [...roles, role]);
}

/** How a privilege's box is drawn. */
export type PrivilegeBox = {
  checked: boolean;
  disabled: boolean;
  /** « inclus » for a forced one, the reason for an inert one. */
  reason: string | null;
};

/** One privilege's box: forced ⇒ ticked and disabled « inclus »; inert ⇒ greyed with the reason. */
export function privilegeBox(state: EditorState, privilege: Privilege, switches: PrivilegeSwitches): PrivilegeBox {
  const shown = shownPrivileges(state);
  if (forcedPrivileges(state.roles).has(privilege)) {
    const by = inPoleOrder(state.roles).filter((role) => forcedPrivileges([role]).has(privilege));
    return { checked: true, disabled: true, reason: `inclus (${by.map((role) => ROLE_LABELS[role]).join(", ")})` };
  }
  const inert = inertPrivileges(state.roles, switches).get(privilege);
  if (inert) return { checked: shown.has(privilege), disabled: true, reason: inert };
  return { checked: shown.has(privilege), disabled: state.roles.length === 0, reason: null };
}

/** Ticks or unticks a privilege: the editor goes « manuel ». A forced or inert box changes nothing. */
export function togglePrivilege(
  state: EditorState,
  privilege: Privilege,
  on: boolean,
  switches: PrivilegeSwitches
): EditorState {
  if (privilegeBox(state, privilege, switches).disabled) return state;
  const next = shownPrivileges(state);
  if (on) next.add(privilege);
  else next.delete(privilege);
  return { ...state, privileges: ordered(next), mode: "manuel" };
}

/**
 * « Pré-cocher les droits standards »: only the privileges go back to the
 * casquettes' standard. The accueil the administrator chose stays (it was
 * silently moved to the first casquette before — a person could then land
 * on the wrong home page).
 */
export function applyStandard(state: EditorState): EditorState {
  const roles = inPoleOrder(state.roles);
  const homeRole = state.homeRole && roles.includes(state.homeRole) ? state.homeRole : null;
  return { roles, privileges: [], mode: "standard", homeRole };
}

/** A model (« Modèles ») replaces the casquettes, the privileges and the accueil. */
export function applyPreset(preset: HabilitationPreset): EditorState {
  const roles = inPoleOrder(preset.roles);
  const privileges = ordered(preset.privileges);
  const mode: PrivilegeMode = samePrivileges(privileges, standardPrivileges(roles)) ? "standard" : "manuel";
  return { roles, privileges: mode === "standard" ? [] : privileges, mode, homeRole: preset.homeRole };
}

/** One choice of « Accueil principal après connexion ». */
export type HomeOption = { role: Role; href: string; label: string };

/** The distinct homes of the ticked casquettes (Validateur and Direction share /validation). */
export function homeOptions(state: EditorState): HomeOption[] {
  return homesOf(state.roles).map(({ role, href }) => ({ role, href, label: ESPACE_LABELS[ESPACE_OF[role]] }));
}

/** The casquette whose home is selected: the chosen one, else the principal's (where the account lands today). */
export function selectedHome(state: EditorState): Role | null {
  if (state.roles.length === 0) return null;
  const home = state.homeRole ?? principalRoleFor(state.roles, null);
  const href = ROLE_HOME[home];
  return homeOptions(state).find((option) => option.href === href)?.role ?? null;
}

/** Picks the accueil; a value outside the ticked casquettes changes nothing. */
export function chooseHome(state: EditorState, role: string): EditorState {
  if (!isRole(role) || !state.roles.includes(role)) return state;
  if (selectedHome(state) === role) return state;
  return { ...state, homeRole: role };
}

export type BandTone = "ok" | "attention";

/** One chip of « Contrôles ISO/IEC 17025 ». */
export type IsoChip = { key: "compte" | "double" | "portail"; label: string; tone: BandTone; note: string | null };

/**
 * « Contrôles ISO/IEC 17025 : Compte unique · Double validation protégée ·
 * Portail isolé » — green, amber with the reason when a point needs the
 * administrator's eye (never a refusal: refusals are `combinationRefusal`).
 */
export function isoChips(state: EditorState, options: { duplicateName?: boolean } = {}): IsoChip[] {
  const held = state.roles;
  const benchSigner = held.includes("TECHNICIEN") && (held.includes("VALIDATEUR") || held.includes("DIRECTION"));
  return [
    {
      key: "compte",
      label: "Compte unique",
      tone: options.duplicateName ? "attention" : "ok",
      note: options.duplicateName ? "un autre compte actif porte déjà ce nom" : null,
    },
    {
      key: "double",
      label: "Double validation protégée",
      tone: benchSigner ? "attention" : "ok",
      note: benchSigner ? "auto-validation bloquée par le serveur" : null,
    },
    {
      key: "portail",
      label: "Portail isolé",
      tone: "ok",
      note: held.includes("CLIENT") ? "compte exclusif, rattaché à un seul client" : null,
    },
  ];
}

/** « Menu unifié : N espaces ouverts ». */
export function openSpacesLabel(state: EditorState): string {
  const count = espacesOf(state.roles).length;
  return `Menu unifié : ${count} espace${count > 1 ? "s" : ""} ouvert${count > 1 ? "s" : ""}`;
}

/** Why the editor cannot be saved (the server's own wording), or null. */
export function editorRefusal(state: EditorState): string | null {
  return combinationRefusal(state.roles);
}

/** The allowed but sensitive combinations, shown above « Enregistrer ». */
export function editorWarnings(state: EditorState): string[] {
  return combinationWarnings(state.roles);
}

/** The body of PUT /api/admin/users/[id]/habilitations (and of the creation). */
export type HabilitationsPayload = {
  roles: Role[];
  privileges: Record<Privilege, boolean> | "standard";
  homeRole: Role | null;
};

export function payloadOf(state: EditorState): HabilitationsPayload {
  const shown = shownPrivileges(state);
  return {
    roles: [...state.roles],
    privileges:
      state.mode === "standard"
        ? "standard"
        : (Object.fromEntries(PRIVILEGES.map((privilege) => [privilege, shown.has(privilege)])) as Record<Privilege, boolean>),
    homeRole: state.homeRole,
  };
}

/** Whether the editor differs from what the account holds (« Enregistrer » enabled). */
export function editorChanged(initial: EditorState, state: EditorState): boolean {
  const sameRoles = initial.roles.length === state.roles.length && initial.roles.every((role) => state.roles.includes(role));
  return (
    !sameRoles ||
    selectedHome(initial) !== selectedHome(state) ||
    !samePrivileges(shownPrivileges(initial), shownPrivileges(state))
  );
}

/** The casquettes of one pôle, for the editor's cards (Portail client: `pole` null). */
export function casquettesOfPole(pole: number | null) {
  return CASQUETTES.filter((casquette) => casquette.pole === pole);
}

/** The lab's wording of a casquette (the editor's boxes, the list's chips). */
export function casquetteLabel(role: Role): string {
  return CASQUETTES.find((casquette) => casquette.role === role)?.label ?? ROLE_LABELS[role];
}

/** The pôle of a casquette (null: Portail client) — the colour of its chip. */
export function poleOf(role: Role): number | null {
  return CASQUETTES.find((casquette) => casquette.role === role)?.pole ?? null;
}

/** One casquette chip of the user list. */
export type CasquetteChip = { role: Role; label: string; pole: number | null; principal: boolean };

/**
 * The chips of an account in the user list: its casquettes in pôle order,
 * the one whose home it lands on first (« principal », with the home icon).
 * An account read without casquettes (an older caller) shows its role.
 */
export function casquetteChips(account: { role: string | null; roles?: readonly string[]; homeRole?: string | null }): CasquetteChip[] {
  const roles = inPoleOrder((account.roles ?? [account.role]).filter(isRole));
  if (roles.length === 0) return [];
  const landing = isRole(account.homeRole) && roles.includes(account.homeRole)
    ? account.homeRole
    : isRole(account.role) && roles.includes(account.role)
      ? account.role
      : principalRoleFor(roles, null);
  const ordered = [landing, ...roles.filter((role) => role !== landing)];
  return ordered.map((role) => ({ role, label: casquetteLabel(role), pole: poleOf(role), principal: role === landing }));
}

/** The short names of the privileges, for the list's icons (their title and screen-reader text). */
export const PRIVILEGE_SHORT: Record<Privilege, string> = {
  PRIX: "Prix et tarifs",
  FICHE_CLIENT: "Fiches clients et sites",
  ENVOI_RAPPORTS: "Envoi des rapports",
  EXPORTS: "Exports Excel",
};

/** Whether an account (as the list reads it) is a portal account. */
export function isPortalAccount(account: { role: string | null; roles?: readonly string[] }): boolean {
  return (account.roles ?? [account.role]).includes("CLIENT");
}

/** What the editor needs before « Enregistrer » can be pressed, or null. */
export function saveBlocker(state: EditorState, options: { clientChosen: boolean }): string | null {
  const refusal = editorRefusal(state);
  if (refusal) return refusal;
  if (state.roles.length === 1 && state.roles[0] === "CLIENT" && !options.clientChosen) {
    return "Choisissez le client de ce compte Portail.";
  }
  return null;
}
