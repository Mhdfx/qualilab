# Lot 7 — avancement (message du laboratoire du 06/12 : journal des achats)

> Journal de reprise. **À lire en premier si le travail s'est arrêté.** Spécification :
> `RETOUR-LABO-06-12.md` — §2 (forme exacte du fichier « Journal Achat 2026 »), §3 (lot 7A :
> échéance calculée et visible, « Échéances du mois » — points 1 et 3), §4 (lot 7B : export
> « Journal des achats » = le fichier initial, « Journal détaillé », aller-retour — point 2),
> §5 (lot 7C : fournisseurs nationaux / internationaux, paiements, attestation obligatoire —
> point 4 + NB), §6 (migrations), §8 (interrupteurs), §9 (gestes du propriétaire), §10
> (questions F-1 … F-11).
> **Objectif** : répondre aux quatre points et au NB du 06/12 selon les décisions du
> propriétaire (deux exports ; retenue des seuls nationaux soumis, attestation Oui / Non
> obligatoire par facture, 75 % / 100 % de la TVA ; internationaux sans retenue, en devise),
> puis audit complet, déploiement, recette, PDF pour le laboratoire.
> Production : **`b375783`** (même code que `5448da7`) — non touchée par le lot 7 tant que la
> ligne « Production » ci-dessous n'est pas cochée.
> Branche : `lot2-retour-16-10`, arbre principal `C:\laragon\www\qualilab proto`. Le parent pousse.
> Fichiers du laboratoire : `backups/fichiers-labo-25-11/` et `backups/retour-labo-06-12/`
> (ignorés par git) ; **dépôt public** : aucune valeur de ces fichiers dans le code, les tests,
> les documents ni ce journal (en-têtes, formats et comptes de lignes seulement).

## État

| Étape | Contenu | Statut | Contrôles (tsc / eslint / vitest) | Commit |
|---|---|---|---|---|
| Plan | `RETOUR-LABO-06-12.md`, ce journal | ✅ 06/12 | — (documents seulement) | « Lot 7 : plan (retour labo 06/12 — journal des achats) » |
| 7A | A1 `computedDueDay` / `dueBadge` + migration `lot7_echeance` ; A2 routes (calcul serveur, dérogation) ; A3 formulaire, colonne, badge, tri, bandeau ; A4 « Échéances du mois » (route, page, export, paiement) | ✅ 06/12 | tsc 0 · eslint 0 · vitest 226 fichiers / 4 098 tests · e2e local V25 46/46 | « Lot 7A : échéance automatique et visible, fenêtre « Échéances du mois » » |
| 7B | B1 cellules d'origine (lecteur typé, migration `lot7_journal_cellules`, import) ; B2 « Rattacher les cellules d'origine » ; B3 « Journal des achats » au format du fichier ; B4 « Journal détaillé » ; B5 aller-retour (synthétique + vrai fichier) | ✅ 06/12 | tsc 0 · eslint 0 · vitest 230 fichiers / 4 128 tests · aller-retour local V25 19/19 (0 différence avec le .xls) · écrans V25 24/24 | « Lot 7B : export du journal des achats au format du fichier initial + journal détaillé » |
| 7C | C1 migration `lot7_fournisseurs_paiements` ; C2 retenue + réponse Oui / Non obligatoire ; C3 type de fournisseur + proposition « factures en devise » ; C4 « Renseigner l'attestation », paiement bloqué ; C5 paiements en devise ; C6 vue « Paiements fournisseurs » | ✅ 06/12 | tsc 0 · eslint 0 · vitest 235 fichiers / 4 178 tests · e2e local V25 7C 58/58 (7A 46/46, 7B aller-retour 19/19, 7B écrans 24/24) | « Lot 7C : fournisseurs nationaux / internationaux, paiements, attestation fiscale par facture » |
| Relecture | relecture hostile de 7A / 7B / 7C (et de ses correctifs), corrections | ⬜ | | |
| Audit | fonctionnel + technique complet (tous rôles, toutes pages, navigateur, performances, erreurs, cohérence, sécurité), corrections sans décision du laboratoire | ⬜ | | |
| Vérification | contrôles, `npm run build`, recette locale V25 (synthétique + vrai fichier), régressions, documents (HANDOFF §8, TESTPLAN, DEPLOY « Lot 7 ») | ⬜ | | |
| Production | tag de retour, dump, trois migrations, déploiement, recette « TEST UI », gestes §9, PDF | ⬜ | | |

Interrupteurs prévus (défaut) : `PURCHASE_DUE_AUTO` ON, `PURCHASE_JOURNAL_LAB_LAYOUT` ON,
`WITHHOLDING_ANSWER_PER_INVOICE` ON.

## Journal des étapes

- 06/12 — **plan** : message du 06/12 et décisions du propriétaire lus ; code des lots 3D / 6B relu
  (`purchase-journal.ts`, `withholding.ts`, `purchase-invoice.ts`, `purchase-import*.ts`,
  `purchase-invoices-server.ts`, routes `api/purchase-invoices/**`, `api/suppliers/**`, écrans du
  magasin) ; « Journal Achat 2026 » relevé cellule par cellule (`.xls` d'origine via `xlrd`, copie
  `.xlsx` via `openpyxl`, lecture seule) : une feuille, 13 en-têtes exacts (espaces de fin compris),
  formats, couleurs, largeurs, volet fractionné, filtre, 580 lignes dont 11 de modèle, formules
  TVA / TTC / Échéance. Constat : l'import du lot 6B ne garde pas les cellules d'origine → 7B
  prévoit `importedCells` / `importedLine` et un rattachement explicite pour les factures déjà
  importées. `RETOUR-LABO-06-12.md` et ce journal écrits. **Rien construit, aucun code touché,
  production non touchée.** Prochaine étape : 7A (A1).
- 06/12 — **7A construit** (local, non poussé, production non touchée) : `src/lib/purchase-due.ts` (pur :
  `computedDueDay` en jours calendaires sur le jour, `resolveDueDay` — la route recalcule elle-même, la
  dérogation `dueDateManual` seule garde un jour saisi —, `dueGap`, `dueBadge`, `dueSummary`, fenêtre du mois
  `inDueWindow` / `dueWindowTotals`), `purchase-due-workbook.ts` (export « echeances-AAAA-MM.xlsx ») ; migration
  additive `20261206010000_lot7_echeance` (`PurchaseInvoice.paymentTermDays`, `dueDateManual`, NULL pour
  l'existant — aucune échéance importée réécrite, l'écart est seulement affiché) ; interrupteur
  `PURCHASE_DUE_AUTO` ON ; routes `POST /api/purchase-invoices` et `PUT …/[id]` (calcul serveur, dérogation
  journalisée), `GET /api/purchase-invoices` (`tri`, vues `en_retard` / `sous_7j`, bandeau `due`), nouvelle
  `GET /api/purchase-invoices/echeances` (JSON + `format=xlsx`, journalisé `PURCHASE_DUE_LIST_EXPORTED`, garde
  MAGASINIER / ADMIN) ; pages `/magasin/factures` (échéance en 2e colonne en gras + badge, écart, tri, bandeau
  cliquable, lien) et `/magasin/factures/echeances` (mois, options, totaux, export, paiement par ligne — formulaire
  de paiement partagé `purchase-shared.tsx`) ; entrée de menu « Échéances du mois ». Tests : `purchase-due.test.ts`,
  `purchase-due-route.test.ts`, `lab-proposals-7-back.test.ts` ; gardes : route et page ajoutées à
  `price-access-guards.test.ts` (et l'entrée de menu à la liste épinglée du magasinier). Recette locale
  `.ui-tests/v25-lot7a-local.mjs` (non suivi) 46/46. Non fait exprès : l'import du lot 6B n'écrit pas encore
  `paymentTermDays` / `dueDateManual` (reste NULL = « reprise », affichée avec l'écart) — 7B. Prochaine étape : 7B.
- 06/12 — **7B construit** (local, non poussé, production non touchée) : lecteur typé (`stock-import-file.ts` :
  `dateCells` = cellules lues d'une date, `zeroCells` = formules au résultat 0 qu'exceljs perd dans `cell.value` —
  les lignes lues restent celles d'avant, aucun import ne change) ; `purchase-journal-lab.ts` (pur : 13 en-têtes exacts,
  cellules `{t, v}`, stockage des nombres en texte exact — le JSON de MySQL ne garde que 15 chiffres —, instantané de
  ce que l'import a écrit, conventions du §4.2, réécriture des seules colonnes changées depuis : correction, paiement —
  D8 —, ordre « Mois » puis ligne) et `purchase-journal-lab-workbook.ts` (feuille « Journal  », couleurs, largeurs,
  formats, filtre, volet fractionné, zoom 120, paysage) ; migration additive `20261206020000_lot7_journal_cellules`
  (`importedCells` JSON, `importedLine`, NULL pour l'existant) ; l'import du lot 6B écrit les cellules de toute
  nouvelle facture ; « Rattacher les cellules d'origine » = modes `cellules` / `cellules-commit` de la route d'import
  existante (même clé `importKey`, n'écrit que les deux colonnes, idempotent, journalisé
  `PURCHASE_IMPORT_CELLS_ATTACHED`), section sur /magasin/import ; export : `?format=journal` (défaut, interrupteur
  `PURCHASE_JOURNAL_LAB_LAYOUT` ON) / `?format=detaille` (les 25 colonnes d'avant, inchangées, fichier
  « journal-des-achats-detaille-… ») ; deux boutons sur /magasin/factures. **Rattachement local fait par la route** avec
  le vrai fichier : 486 rattachées, second passage 0, rien d'autre changé (empreintes factures / paiements / fournisseurs) ;
  export 2026 comparé au **.xls d'origine** cellule par cellule (xlrd) : **0 différence** sur 486 lignes × 13
  (`.ui-tests/v25-lot7b-roundtrip-local.mjs` + `v25-lot7b-compare.py`, non suivis). Tests : `purchase-journal-lab.test.ts`,
  `purchase-journal-lab-workbook.test.ts` (aller-retour inventé), `purchase-journal-lab-real.test.ts` (vrai fichier,
  sauté s'il est absent, comptes seulement), `lab-proposals-7b-back.test.ts`, `stock-import-file.test.ts` (contrat du
  lecteur). DEPLOY « Lot 7 » : geste du propriétaire en production (analyse → rattachement → second passage 0).
  Écarts au plan : l'en-tête lu n'est pas stocké par ligne (les 13 colonnes sont rangées dans l'ordre du fichier à la
  lecture) ; le rattachement est un mode de la route d'import, pas une route sœur (aucune route nouvelle). Prochaine
  étape : 7C.
- 06/12 — **7C construit** (local, non poussé, production non touchée) : migration additive
  `20261206030000_lot7_fournisseurs_paiements` (`Supplier.kind` NATIONAL par défaut + `currency`,
  `PurchaseInvoice.taxCertificateAnswer` / `taxCertificateAnsweredAt` NULL, `PurchasePayment.currency /
  amountForeign / exchangeRate` NULL — aucune ligne réécrite, `taxCertificateProvided` jamais relu comme réponse) ;
  interrupteur `WITHHOLDING_ANSWER_PER_INVOICE` ON. Règle (`withholding.ts` : `answerRuleApplies`, `answerRate`,
  `withholdingFromAnswer`, `invoiceWithholding`, `certificateAnswerMissing`) : retenue seulement national + soumis
  (portée ≠ « Aucune » ; « Tous » se lit comme « soumis »), Oui = taux avec (75 %), Non = taux sans (100 %), taux
  plus saisissable (F-11), international jamais ; routes `POST`/`PUT /api/purchase-invoices` refusent sans réponse
  (400 « Répondez : … ») ; « attestation à renseigner » (badge, vue `vue=attestation`, bandeau `due.toAnswer`), paiement
  409 tant qu'elle manque ; `PATCH /api/purchase-invoices/[id]/attestation` (`purchase-certificate-answer.ts` : à payer =
  retenue recalculée, refus si net < payé ou HT manquant ; payée = réponse seule, F-7 ; journalisé
  `PURCHASE_CERTIFICATE_ANSWERED`) ; `PAYMENT_REQUIRES_TAX_CERTIFICATE` n'agit plus que sous OFF. Fournisseurs : type +
  devise (fiche, liste, filtre), international « soumis » refusé par la route, « À vérifier — factures en devise » +
  « Marquer international » (confirmation, `SUPPLIER_KIND_CHANGED`) ; l'import 6B ne retient rien pour un fournisseur
  déjà international (sinon inchangé). Paiements en devise (`purchase-invoice.ts` : `paysInCurrency`,
  `foreignBalance`, solde mesuré en devise, équivalent DH = montant × taux au centime, « écart de change »
  information). Vue « Paiements fournisseurs » `/magasin/paiements` + `GET /api/purchase-payments` (+ `format=xlsx`,
  `PURCHASE_PAYMENTS_EXPORTED`) : filtres type / fournisseur / mois ou du-au / mode, totaux par type et par devise,
  note des factures « payées » sans paiement détaillé ; entrée de menu. Net à payer partout (liste, fenêtre du mois,
  journal détaillé + colonnes « Type de fournisseur » / « Attestation avec la facture » ; le « Journal des achats »
  garde ses 13 colonnes). Tests : `withholding.test.ts` (étendu), `purchase-currency.test.ts`,
  `purchase-certificate-answer.test.ts`, `supplier-payments.test.ts`, `purchase-7c-route.test.ts`,
  `lab-proposals-7c-back.test.ts`, `purchase-import.test.ts` (+1), `purchase-journal.test.ts` (+1) ; tests mis à jour
  exprès : `lab-proposals-3d.test.ts` / `purchase-invoice.test.ts` (le blocage par validité n'agit que sous OFF) ;
  gardes : `api/purchase-payments/` ajouté à `price-access-guards` (module magasin + routes épinglées : attestation,
  paiements, page), `direction-guards`, `technician-guards`. Réglages locaux alignés (soumis, TVA, 75 / 100) par la
  recette `.ui-tests/v25-lot7c-local.mjs` (non suivi) 58/58 ; scripts 7B ajustés (27 colonnes du journal détaillé,
  imports synthétiques « TEST UI » exclus du contrôle « aucune cellule ailleurs »). Prochaine étape : relecture hostile.
- 06/12 — **relecture hostile appliquée** (local, non poussé, production non touchée ; aucune migration) : (1) rattachement
  des cellules : une ligne dont date / échéance (si le fichier en a une) / HT / TVA / TTC / euros diffèrent de la facture
  jamais corrigée n'est plus rattachée (`attachMismatch`, `mismatch[]` dans la réponse, le journal et l'écran ; essai à
  blanc sur la base locale avec le vrai fichier : 486 rattachables, 0 écart) ; (2) DEPLOY « Lot 7 » complété (migration
  7C, contrôles en lecture, réglages de la retenue + étape admin, comptage « attestation à renseigner », factures en
  devise payées en devise, 27 colonnes) ; (3) correction sans `dueDateManual` : l'échéance non calculée est gardée
  (`correctionDueInput`) ; (4) `paysInCurrency` sans le type : décision documentée (code, switch, HANDOFF §8, DEPLOY) ;
  (5) statut sur le jour du labo (`dueStateOn`) ; (6) message 409 sous « Aucune retenue » ; (7) note des paiements
  bornée en jours du labo (`labInstantBounds`) ; (8) « Délai de paiement » réécrit avec le fournisseur / une échéance
  « date + délai » corrigée ; (10) note du journal détaillé (Payé + Reste ≠ net en devise) ; (11) commentaire du script
  7B. Non fait : (9) bandeau — borné par les factures à payer, à revoir si le volume croît. Questions au propriétaire :
  « Tous » sous le switch, filtre par type actuel. Tests : `lot7-relecture.test.ts` (24). Recettes locales 7A 46/46,
  7B UI 24/24, 7B aller-retour 19/19 (+ contrôle `mismatch` = 0), 7C 58/58, relecture 4/4 (`.ui-tests/v25-lot7-relecture-local.mjs`).
