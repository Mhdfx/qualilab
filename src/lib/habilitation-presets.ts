/**
 * Lot 9 — the « Modèles » of the « Modifier les habilitations » screen
 * (ROLES-MULTI-CASQUETTES.md §5): one quick pick per role of before lot 9
 * (its casquettes, `LEGACY_CASQUETTES`, with their standard privileges — the
 * account then has exactly what that role had), and the lab's 4 examples of
 * its PDF of 06/12.
 *
 * A model only pre-fills the editor: the administrator can still untick or
 * tick anything before « Enregistrer », and the server checks every rule
 * again (writeHabilitations). Pure and client-safe.
 */
import { inPoleOrder } from "@/lib/casquettes";
import { PRIVILEGES, standardPrivileges, type Privilege } from "@/lib/privileges";
import { LEGACY_CASQUETTES, PRE_LOT9_ROLES, ROLE_LABELS, type Role } from "@/lib/roles";

export type HabilitationPreset = {
  /** Stable key (the editor's option value). */
  id: string;
  label: string;
  /** One line: what the person does with it. */
  description: string;
  roles: readonly Role[];
  /** The privileges ticked: the standard of the casquettes plus the lab's extras. */
  privileges: readonly Privilege[];
  /** « Accueil principal après connexion ». */
  homeRole: Role;
  /** « Exemples du laboratoire » (PDF of 06/12) or « Un rôle d'avant » (one per legacy role). */
  group: "exemple" | "role";
};

function preset(
  id: string,
  label: string,
  description: string,
  roles: readonly Role[],
  extras: readonly Privilege[],
  group: HabilitationPreset["group"],
  homeRole?: Role
): HabilitationPreset {
  const ordered = inPoleOrder(roles);
  const privileges = standardPrivileges(ordered);
  for (const privilege of extras) privileges.add(privilege);
  return {
    id,
    label,
    description,
    roles: ordered,
    privileges: PRIVILEGES.filter((privilege) => privileges.has(privilege)),
    homeRole: homeRole ?? ordered[0],
    group,
  };
}

/**
 * The lab's 4 examples (PDF of 06/12). « Direction / Suppléant » lists
 * « Direction + Validateur » there: Direction already signs the technical
 * validation (roles.ts, decision of 12/10), so the model holds Direction
 * alone and the editor shows « Validateur technique » as « inclus ».
 */
export const LAB_EXAMPLE_PRESETS: readonly HabilitationPreset[] = [
  preset(
    "accueil-programmation",
    "Accueil & Programmation",
    "Réception et programmation des analyses, création des fiches clients.",
    ["RECEPTIONNISTE", "PROGRAMMATEUR"],
    ["FICHE_CLIENT"],
    "exemple"
  ),
  preset(
    "comptabilite-generale",
    "Comptabilité générale",
    "Ventes et achats fournisseurs, avec les prix et les exports.",
    ["COMPTABLE", "ACHATS"],
    ["PRIX", "EXPORTS"],
    "exemple"
  ),
  preset(
    "technique-qualite",
    "Resp. Technique & Qualité",
    "Validation technique, qualité et reporting ONSSA, envoi des rapports.",
    ["VALIDATEUR", "QUALITE"],
    ["ENVOI_RAPPORTS"],
    "exemple"
  ),
  preset(
    "direction-suppleant",
    "Direction / Suppléant",
    "Première ou seconde validation selon le dossier (jamais les deux sur un même échantillon), qualité, prix.",
    ["DIRECTION", "QUALITE"],
    ["PRIX"],
    "exemple"
  ),
];

/** One model per role of before lot 9: exactly today's accesses of that role. */
export const LEGACY_ROLE_PRESETS: readonly HabilitationPreset[] = PRE_LOT9_ROLES.filter(
  (role) => role !== "CLIENT"
).map((role) =>
  preset(`role-${role.toLowerCase()}`, ROLE_LABELS[role], "Les accès de ce rôle avant le lot 9.", LEGACY_CASQUETTES[role], [], "role", role)
);

export const HABILITATION_PRESETS: readonly HabilitationPreset[] = [...LAB_EXAMPLE_PRESETS, ...LEGACY_ROLE_PRESETS];

export function presetById(id: string): HabilitationPreset | null {
  return HABILITATION_PRESETS.find((candidate) => candidate.id === id) ?? null;
}
