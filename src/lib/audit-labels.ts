import type { AuditAction } from "./audit";

/**
 * Plain French for every action the journal records (/admin/journal) — the
 * one source for the entries' wording and for the « Action » filter.
 *
 * Pure and client-safe. A code written by `logAudit()` that is missing here
 * shows up raw in the journal: `audit-labels.test.ts` scans the sources for
 * the codes passed to `logAudit()` and fails on an unlabelled one.
 */

/**
 * FACTURATION.md, AMENDEMENT.md, PORTAIL.md — typed against `AUDIT_ACTIONS`,
 * so a new action of those slices cannot reach the journal unlabelled.
 */
const SLICE_ACTION_LABELS = {
  INVOICE_DRAFT_CREATED: "Brouillon de facture enregistré",
  INVOICE_DRAFT_UPDATED: "Brouillon de facture modifié",
  INVOICE_DRAFT_DELETED: "Brouillon de facture supprimé",
  INVOICE_ISSUED: "Facture émise",
  INVOICE_CANCELLED: "Facture annulée",
  CREDIT_NOTE_ISSUED: "Avoir émis",
  PAYMENT_RECORDED: "Règlement enregistré",
  PAYMENT_DELETED: "Règlement supprimé",
  REPORT_REOPENED: "Rapport rouvert pour amendement",
  REPORT_AMENDED: "Rapport amendé validé",
  REPORT_CORRECTED_BEFORE_SEND: "Rapport rouvert pour correction avant envoi",
  REPORT_CORRECTION_ISSUED: "Rapport corrigé avant envoi émis (même numéro)",
  REPORT_DUPLICATE: "Duplicata de rapport édité",
  PORTAL_LOGIN: "Connexion au portail client",
  // Lot 8 (A3) — « Corriger l'entrée » (prix, quantité, lot, péremption, unité) avec motif.
  STOCK_MOVEMENT_CORRECTED: "Entrée de stock corrigée",
  // Lot 8, B1 — « Photos du prélèvement ».
  SAMPLE_PHOTO_ADDED: "Photo du prélèvement ajoutée",
  SAMPLE_PHOTO_VIEWED: "Photo du prélèvement consultée",
  SAMPLE_PHOTO_DELETED: "Photo du prélèvement supprimée",
} satisfies Record<AuditAction, string>;

export const ACTION_LABELS: Readonly<Record<string, string>> = {
  ...SLICE_ACTION_LABELS,
  SAMPLE_CREATED: "Échantillon créé",
  SERIE_CREATED: "Visite enregistrée",
  DEPOT_CREATED: "Dépôt enregistré",
  SERIE_UPDATED: "Visite complétée",
  SAMPLE_RECEIVED: "Échantillon réceptionné",
  SERIE_RECEIVED: "Série réceptionnée",
  SERIE_PHOTO_VIEWED: "Photo du protocole signé consultée",
  SAMPLE_CANCELLED: "Échantillon annulé",
  SAMPLE_AWAITING_CLIENT: "Échantillon en attente de l'avis du client",
  CLIENT_CONSULTED: "Accord du client enregistré",
  CLIENT_CONSULTATION_UPDATED: "Accord du client ajouté ou corrigé après la réception",
  PARAMETER_ACCREDITATION_UPDATED: "Accréditation des paramètres modifiée",
  // L5, extended to the reports by L6: « Copies internes (alertes et rapports) ».
  ALERT_COPY_CREATED: "Copie interne (alertes et rapports) ajoutée",
  ALERT_COPY_UPDATED: "Copie interne (alertes et rapports) modifiée",
  ALERT_COPY_DELETED: "Copie interne (alertes et rapports) retirée",
  EMAIL_SENDER_UPDATED: "Expéditeur des e-mails modifié",
  REPORT_IMAGES_UPDATED: "Logo d'accréditation ou cachet modifié",
  DUE_DELAYS_UPDATED: "Délais de rendu par type d'analyse modifiés",
  BACKUP_JOURNAL_DOWNLOADED: "Suivi des sauvegardes téléchargé",
  SAMPLES_EXPORTED: "Synthèse des analyses exportée (Excel)",
  DESTRUCTION_NOTIFIED: "Client informé d'une destruction ou d'un rejet",
  // Whatever the outcome (sent, simulated, failed, nobody to write to): the metadata's `status` says it.
  NOT_RECEIVED_NOTIFIED: "Avis « échantillon non reçu » au client",
  REGULATION_CREATED: "Réglementation créée",
  REGULATION_UPDATED: "Réglementation modifiée",
  SAMPLE_REGULATION_SET: "Réglementation choisie pour un échantillon",
  SAMPLE_REACTIVATED: "Échantillon réactivé",
  SAMPLE_INTAKE_CORRECTED: "Fiche d'échantillon corrigée",
  PROFILE_CREATED: "Profil d'analyses créé",
  PROFILE_UPDATED: "Profil d'analyses modifié",
  SITE_CREATED: "Site créé",
  SITE_UPDATED: "Site modifié",
  DOCUMENT_REFERENCE_UPDATED: "Cartouche de document modifiée",
  SAMPLE_PROGRAMMED: "Programme d'analyse confirmé",
  SAMPLE_PROGRAMME_UPDATED: "Programme d'analyse modifié",
  // Prise en charge libre (13/10): the bench take and give-back — not the
  // reception's « Libérer » (SAMPLE_RELEASED).
  SAMPLE_TAKEN: "Échantillon pris en charge",
  SAMPLE_UNTAKEN: "Échantillon remis dans « À prendre »",
  // « Reprendre » the sample a colleague holds (re-ask 2.13, C3).
  SAMPLE_TAKEN_OVER: "Échantillon repris à un collègue",
  SAMPLE_ANALYSIS_STARTED: "Analyse démarrée",
  RESULTS_SAVED: "Résultats enregistrés",
  RESULTS_SUBMITTED: "Résultats soumis à validation",
  SAMPLE_VALIDATED_TECHNICAL: "Validation technique",
  SAMPLE_APPROVED: "Validation administrative",
  SAMPLE_REJECTED: "Échantillon renvoyé au technicien",
  REPORT_SENT: "Rapport envoyé",
  REPORT_DOWNLOADED: "Rapport téléchargé",
  CONTAMINATION_ALERT_SENT: "Alerte de contamination envoyée",
  INVOICES_EXPORTED: "Export du journal des ventes",
  // Lot 3E — the ONSSA monthly report and its correspondences.
  ONSSA_REPORT_EXPORTED: "Rapport mensuel ONSSA exporté (Excel)",
  ONSSA_GROUP_CREATED: "Groupe de produits ONSSA créé",
  ONSSA_GROUP_UPDATED: "Groupe de produits ONSSA modifié",
  ONSSA_MAPPING_UPDATED: "Correspondances ONSSA modifiées",
  // Entries written before FACTURATION.md (kept readable in the journal).
  INVOICE_CREATED: "Facture émise (ancien circuit)",
  INVOICE_DOWNLOADED: "Facture téléchargée",
  INVOICE_PAID: "Facture encaissée (ancien circuit)",
  INVOICE_REOPENED: "Facture rouverte (ancien circuit)",
  PURCHASE_INVOICE_PAID: "Facture fournisseur payée",
  PURCHASE_INVOICE_REOPENED: "Facture fournisseur rouverte",
  CLIENT_CREATED: "Client créé",
  CLIENT_UPDATED: "Client modifié",
  CLIENT_ARCHIVED: "Client archivé",
  CLIENT_RESTORED: "Client réactivé",
  CLIENT_MERGED: "Clients en double fusionnés",
  CLIENT_ATTACHED_AS_SITE: "Client rattaché comme site d'un autre client",
  CLIENT_BILLED_FOR_SET: "Client facturé lié à un client principal",
  CLIENT_BILLED_FOR_CLEARED: "Lien de client facturé retiré",
  SITE_BILLING_CHANGED: "« Facturé à » d'un site modifié",
  PARAMETER_CREATED: "Paramètre créé",
  PARAMETER_UPDATED: "Paramètre modifié",
  CRITERIA_IMPORTED: "Critères importés",
  CLIENT_MEMORY_IMPORTED: "Mémoire client importée",
  LEGACY_CATALOGUE_IMPORTED: "Catalogue de l'ancien logiciel importé",
  LEGACY_CATALOGUE_REPRISE: "Famille reprise de l'ancien logiciel (type d'analyse, critères)",
  DEMO_DATA_PURGED: "Données de démonstration supprimées",
  COUNTER_SET: "Compteur de numérotation modifié",
  PRODUCT_TYPE_CREATED: "Famille de produits créée",
  PRODUCT_TYPE_UPDATED: "Famille de produits modifiée",
  CRITERIA_UPDATED: "Critères modifiés",
  NORM_UPDATED: "Norme modifiée",
  CONCLUSION_SCALE_UPDATED: "Échelle de conclusion modifiée",
  SAMPLE_RELEASED: "Échantillon débloqué pour l'analyse",
  CLIENTS_IMPORTED: "Clients de l'ancien logiciel importés",
  SITES_IMPORTED: "Sites de l'ancien logiciel rattachés",
  // Lot 4H, H5 (RETOUR-LABO-04-11.md): the prices proper to a client.
  CLIENT_PRICES_IMPORTED: "Prix clients de l'ancien logiciel importés",
  CLIENT_PRICE_SET: "Prix propre à un client enregistré",
  CLIENT_PRICE_DELETED: "Prix propre à un client retiré",
  // Lot 5B (RETOUR-LABO-20-11.md §6): the old software's history.
  LEGACY_HISTORY_CLIENTS_LINKED: "Clients de l'ancien logiciel rattachés (historique)",
  LEGACY_CLIENT_LINKED: "Client de l'ancien logiciel rattaché à la main (historique)",
  LEGACY_HISTORY_IMPORTED: "Historique de l'ancien logiciel importé (un mois)",
  COMPANY_UPDATED: "Coordonnées du laboratoire modifiées",
  LAB_SETTINGS_UPDATED: "Réglages du laboratoire modifiés",
  SERVICE_UPDATED: "Prestation du catalogue modifiée",
  USER_CREATED: "Utilisateur créé",
  // Before lot 9 (one role per account): kept for the old entries.
  USER_ROLE_CHANGED: "Rôle d'un utilisateur modifié",
  // Lot 9 (ROLES-MULTI-CASQUETTES.md §4 e): before → after of each change.
  USER_ROLES_CHANGED: "Casquettes d'un utilisateur modifiées",
  USER_PRIVILEGES_CHANGED: "Privilèges d'un utilisateur modifiés",
  USER_PASSWORD_RESET: "Mot de passe réinitialisé",
  USER_PASSWORD_CHANGED: "Mot de passe modifié par l'utilisateur",
  // Q81 (RETOUR-LABO-19-10.md H1): creation or reset by the administrator.
  USER_PASSWORD_CHANGE_REQUIRED: "Changement de mot de passe exigé",
  USER_CLIENT_CHANGED: "Client d'un compte portail modifié",
  // Lot 1b (RETOUR-LABO-16-10.md D5): « Technicien de QUALILAB 'I.NOM' ».
  USER_DOCUMENT_NAME_CHANGED: "Dénomination sur les documents modifiée",
  USER_DISABLED: "Compte désactivé",
  USER_ENABLED: "Compte réactivé",
  EQUIPMENT_CREATED: "Équipement créé",
  EQUIPMENT_UPDATED: "Équipement modifié",
  EQUIPMENT_ARCHIVED: "Équipement archivé",
  EQUIPMENT_RESTORED: "Équipement réactivé",
  TEMPERATURE_RECORDED: "Température relevée",
  TEMPERATURE_OUT_OF_RANGE: "Température hors limites relevée",
  CALIBRATION_RECORDED: "Étalonnage enregistré",
  EIL_CREATED: "Campagne EIL créée",
  EIL_UPDATED: "Campagne EIL modifiée",
  SUPPLIER_CREATED: "Fournisseur créé",
  SUPPLIER_UPDATED: "Fournisseur modifié",
  SUPPLIER_ARCHIVED: "Fournisseur archivé",
  SUPPLIER_RESTORED: "Fournisseur réactivé",
  PURCHASE_INVOICE_CREATED: "Facture fournisseur enregistrée",
  STOCK_ITEM_CREATED: "Article de stock créé",
  STOCK_ITEM_UPDATED: "Article de stock modifié",
  STOCK_ITEM_ARCHIVED: "Article de stock archivé",
  STOCK_ITEM_RESTORED: "Article de stock réactivé",
  STOCK_MOVEMENT: "Mouvement de stock",
  // Lot 3D — Achat & Stock (RETOUR-LABO-28-10.md M1–M8).
  PURCHASE_INVOICE_PARTLY_PAID: "Facture fournisseur payée en partie",
  PURCHASE_PAYMENT_CANCELLED: "Paiement d'une facture fournisseur annulé",
  PURCHASE_INVOICE_CORRECTED: "Facture fournisseur corrigée",
  PURCHASE_INVOICE_CANCELLED: "Saisie d'une facture fournisseur annulée",
  PURCHASE_JOURNAL_EXPORTED: "Journal des achats exporté",
  STOCK_JOURNAL_EXPORTED: "Journal du stock exporté",
  STOCK_IMPORTED: "Articles de stock importés",
  SUPPLIERS_IMPORTED: "Fournisseurs importés",
  PURCHASE_INVOICES_IMPORTED: "Factures fournisseurs importées (journal des achats)",
  ACHAT_SETTINGS_UPDATED: "Réglages Achat & Stock modifiés",
  // Lot 7A — « Échéances du mois » (RETOUR-LABO-06-12.md §3.2).
  PURCHASE_DUE_LIST_EXPORTED: "Échéances du mois exportées",
  PURCHASE_IMPORT_CELLS_ATTACHED: "Cellules d'origine rattachées (journal des achats)",
  // Lot 7C — fournisseurs nationaux / internationaux, attestation par facture, paiements (RETOUR-LABO-06-12.md §5).
  SUPPLIER_KIND_CHANGED: "Type de fournisseur changé (national / international)",
  PURCHASE_CERTIFICATE_ANSWERED: "Attestation fiscale renseignée sur une facture fournisseur",
  PURCHASE_PAYMENTS_EXPORTED: "Paiements fournisseurs exportés",
  // Lot 8, C1 — « Lignes non reprises » of the journal's import (LOT8-AVANCEMENT.md §3).
  PURCHASE_IMPORT_REFUSED_EXPORTED: "Lignes non reprises du journal des achats exportées (Excel)",
};

/** The French wording of an action; an unknown code is shown as it was written. */
export function actionLabel(action: string): string {
  return Object.prototype.hasOwnProperty.call(ACTION_LABELS, action) ? ACTION_LABELS[action] : action;
}

/** The « Action » filter's choices, in alphabetical order of their wording. */
export function actionChoices(): { value: string; label: string }[] {
  return Object.entries(ACTION_LABELS)
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr"));
}
