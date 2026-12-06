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
| Relecture | relecture hostile de 7A / 7B / 7C (et de ses correctifs), corrections | ✅ 06/12 | voir le journal | « Lot 7 : corrections de la relecture » |
| Audit | fonctionnel + technique complet (tous rôles, toutes pages, navigateur, performances, erreurs, cohérence, sécurité), corrections sans décision du laboratoire | ✅ 06/12 | vitest 4 214 | `1a4feb5` `8e08bc1` `5ec6511` `19526d8` `dd4b520` |
| Vérification | contrôles, `npm run build`, recette locale V25 (synthétique + vrai fichier), régressions, documents (HANDOFF §8, TESTPLAN, DEPLOY « Lot 7 ») | ✅ 06/12 | tsc 0 · eslint 0 · vitest 237 / 4 214 · build OK · e2e V25 + régressions tout vert | « Lot 7 : vérification finale, DEPLOY « Lot 7 » » |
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
- 06/12 — Audit complet, tranche Validateur + Direction : fait (scripts .ui-tests/audit-0612/vd/, non suivis) ; constats remis au correcteur ; aucun fichier source modifié ; v23-lot5-local 74/74.
- 06/12 — **audit complet, tranche Admin + Magasinier** (local, aucune modification du code, rien poussé) : balayage navigateur 37 pages × 2 largeurs (1440 / 390), liens, gardes pages + API, parcours magasin à l'écran (fournisseur, facture, attestation Oui/Non, paiement, exports labo + détaillé, Échéances du mois, paiements, stock), réglages, comptes, connexion / panneau de démonstration ; scripts jetables `.ui-tests/audit-0612/` (non suivis) ; données « TEST UI AUD » supprimées. Constats remis au correcteur (tableau de bord /magasin non borné et lent, carte « attestations » sur l'ancien modèle, textes des réglages de la retenue périmés, mois 9999-12 → 500, date de facture future acceptée par l'API, etc.).
- 06/12 — Audit complet, tranche TECHNIQUE (sécurité, perf, erreurs, cohérence base, dépendances) : fait, lecture seule (aucun fichier suivi modifié) ; scripts jetables dans .ui-tests/audit-0612/ (route-scan.py, guard-probe.mjs 847 appels 0 écart, ba-admin-probe.mjs, browser-guards.mjs, page-timing.mjs, consistency.sql) ; constats remis au correcteur.
- 06/12 — Audit complet, tranche Technicien + Paramétrage (tech1/tech2, param1) : fait, lecture seule (aucun fichier suivi modifié, rien commité) ; scripts jetables .ui-tests/audit-0612/tp/ (non suivis) ; parcours navigateur prise en charge / saisie / soumission / libération, feuille de paillasse, températures, recherche, programme (famille, brouillon, confirmation), familles & critères, gardes (0 écart), 691 liens sans erreur ; v23-lot5-local 74/74 ; données « TEST UI AUDIT0612 » annulées / famille désactivée. Constats remis au correcteur.
- 06/12 — Audit complet, tranche Préleveur + Réception (pre1, recep1, /recherche) : fait, lecture seule (aucun fichier source modifié, rien commité) ; scripts jetables .ui-tests/audit-0612/prerecep/ (non suivis) ; parcours navigateur visite (création, PDF, arrivée, photo, Retour, double-clic), réception (conforme, non conforme, attente client, destruction, libération, accord client, correction, annulation), dépôt comptoir (bon, avance, étiquettes), historique, recherche + exports, gardes 96 pages × rôles (0 écart), mobile 390 px ; v24-refresh-back-local R2 3/3 ; échantillons « TEST UI » annulés. Constats remis au correcteur (T° glacière / fin modifiables par le préleveur après réception, « Corriger la fiche » réception sans type → analyses introuvables, file limitée à 100 sans accès aux suivantes).
- 06/12 — Audit complet, tranche Commercial + Comptable + Portail : fait par l'auditeur (scripts .ui-tests/audit-0612/ccp/, non suivis ; ligne ajoutée par le correcteur, l'auditeur n'ayant pas écrit dans ce fichier) ; v20-prix-local 99/99, local-v17-clients-h2-h3 31/31.
- 06/12 — **corrections de l'audit** (local, non poussé, production non touchée, aucune migration) : commits `1a4feb5` (réception, préleveur, technicien, validation), `8e08bc1` (magasin, facturation, commercial, portail, technique), `5ec6511` (dépendances : next 16.4.6, mariadb), puis ce suivi. Tableau constat → suite ci-dessous (« Audit 06/12 »). Dépendances : seul le fichier de verrouillage est mis à jour dans l'arbre principal (le serveur de dev tient `node_modules`, encore en next 16.2.9) — vérifié dans une copie de travail séparée : `npm ci` + tsc 0 + eslint 0 + vitest (4213, 1 ignoré faute des fichiers réels) + `next build` OK en next 16.4.6 ; nouvelle règle eslint (navigation relative par `location.assign`) satisfaite dans `DepositForm.tsx` (URL absolue, même comportement). À faire avant la recette locale suivante : `npm ci` quand le serveur de dev peut être arrêté. Tests : `audit-0612.test.ts` (nouveau), `quality.test.ts`, `purchase-invoice.test.ts`, `purchase-due.test.ts`, `circuit-views.test.ts` (vues du préleveur sur l'horloge du labo, « à envoyer » par 50), `direction-guards.test.ts` (lien de la réception vers la série — garde voulue). Vérifs locales : `.ui-tests/audit-0612/fix/` (non suivi) — 13 pages sans erreur console, verrou préleveur (400 T° / fin), type → analyses 200, `/_next/image` 404.
- 06/12 — **vérification finale** (local, non poussé, production non touchée, aucune modification du code) : tsc 0, eslint 0, vitest 237 fichiers / 4 214, `npm run build` OK (next 16.2.9 dans l'arbre principal) ; recette locale V25 : 7a 46/46, 7b écrans 24/24, aller-retour réel 19/19, 7c 58/58, relecture 4/4 ; régressions : login-all 19/19, v16-1 64/64, v17 78/78, v19 73/73, v19-serie 50/50, v20-prix 99/99, v21-lot3 127/127, v22-lot4 93/93, v23-lot5 74/74, v24-refresh-back 29/29, v24-lot6 51/51, v24-lot6c 19/19 — scripts adaptés aux seuls changements voulus (TESTPLAN « Checkpoint V25 ») ; next 16.4.6 (ce que la production installera) vérifié dans une copie de travail jetable : build + `next start` (port 3221) 7a 46/46, 7c 58/58, v23-lot5 74/74 ; script de recette production `.ui-tests/v25-lot7-prod.mjs` (panneau de démonstration, « TEST UI Fournisseur national / international », données réelles comparées avant / après, nettoyage) répété localement 38/38 deux fois — non lancé sur la production. DEPLOY « Lot 7 » complété (tag `v1.12-avant-lot7`, dump, migrations, gestes 7C / 7B, recette, retour arrière), HANDOFF §8, TESTPLAN V25. **Reprise** : prochaine étape = Production (poussée et déploiement par le parent), puis `npm ci` dans l'arbre principal quand le serveur de dev peut être arrêté.

## Audit 06/12

Six auditeurs (Préleveur + Réception, Technicien + Paramétrage, Validateur + Direction, Commercial + Comptable +
Portail, Admin + Magasinier, Technique). Corrigé = commit ; rejeté = raison ; décision = question ci-dessous.

### Constats → suite

| Tranche · n° | Constat | Suite |
|---|---|---|
| PR 1 | Préleveur change T° glacière / fin après réception | corrigé `1a4feb5` (route + écran, journal avant / après) |
| PR 2 | « Corriger la fiche » (réception) : analyses introuvables | corrigé `1a4feb5` (`type` dans `SERIE_LAB_SELECT`) |
| PR 3 | File de réception bornée à 100, séries récentes inaccessibles | corrigé `1a4feb5` (« Afficher les N suivants », lien série depuis /recherche pour la réception) |
| PR 4 | « Imprimer les étiquettes » sans étiquette ; titre « déjà réceptionnée » | corrigé `1a4feb5` |
| PR 5 / 6 / 7 | id en double ; débordement mobile ; avertissement scroll-behavior | corrigés `1a4feb5` |
| PR 8 | Tuiles du préleveur sur minuit de l'appareil | corrigé `1a4feb5` (horloge du labo) |
| PR 9 / TP 8 | « Page introuvable » servie en 200 | rejeté : comportement de Next avec `loading.tsx` (page déjà en flux) ; aucune donnée exposée, l'API répond 404 |
| PR 10a | « …rechargez la page » dans les messages de la règle 1 | rejeté : voulu — un formulaire ouvert avant une mise à jour n'a pas les boutons « Exploitable » |
| PR 10b | « Photo illisible » sans les formats | corrigé `1a4feb5` |
| PR 10c | Nom d'un paramètre importé mal orthographié | décision D1 |
| PR 11 | PROGRAMMATEUR : liste des séries oui, détail 403 | rejeté : aucun écran ne l'utilise ; élargir une garde n'est pas une correction d'audit |
| TP 1 | 500 rare sur « Prendre en charge » | corrigé `1a4feb5` (maxWait 10 s / timeout 15 s, 503 « réessayez ») |
| TP 2 | « abc » accepté sur un paramètre sans critère | décision D2 |
| TP 3 / 4 | Relevés de température : mise en page, mots longs | corrigés `1a4feb5` |
| TP 5 | Pages /technicien, /programmation, familles lourdes (700 Ko) | non fait : listes déjà rendues par 100 ; à mesurer sur `next start` avec les données de production avant de réduire |
| TP 6 | Ordre de « Mes analyses » (prise récente en fin) | décision D3 |
| TP 9 | Case « créer quand même » 14 px ; « Désactiver » sans confirmation | case corrigée `1a4feb5` ; confirmation non ajoutée (réversible par « Réactiver ») |
| TP 10 | Script v19-paillasse périmé | corrigé (script local non suivi) |
| TP 11 | Annulation refusée au rôle en 409 | corrigé `1a4feb5` (403) |
| VD 1 | « Validés — à envoyer » 1,3 Mo | corrigé `1a4feb5` (50 lignes, lien vers la recherche) |
| VD 2 | Boutons réactivés avant le rafraîchissement | corrigé `1a4feb5` (ValidationPanel, renvoi) ; dialogues de ReportActions inchangés (rafraîchissement épinglé, ils quittent la page) |
| VD 3 / 4 | Archivage d'équipement sans confirmation ni restauration ; date d'étalonnage vide | corrigés `1a4feb5` |
| VD 5 / 6 | Motif d'annulation non vérifié ; statut EIL inconnu → « Prévue » | corrigés `1a4feb5` |
| VD 7 | Débordement (données de fuzz locales) | coupure des mots longs `1a4feb5` ; données locales laissées |
| VD 8 / 9 / 10 | Titres de réglementation importés ; III-5 ONSSA ; textes fixes du rapport | décisions D4, D5, D6 |
| VD 11 | Avertissement d'hydratation non reproduit | rejeté : non reproduit (3 essais propres) |
| CCP 1 | Liste des factures bornée à 100 sans le dire | corrigé `8e08bc1` (compteur « N plus récentes affichées ») ; pas de pagination ajoutée |
| CCP 2 | Premier prix propre inaccessible | corrigé `8e08bc1` |
| CCP 3 | Fiche client lourde (sites inactifs) ; /commercial envoie tous les clients | sites inactifs repliés `8e08bc1` ; liste /commercial non touchée (à mesurer sur `next start`) |
| CCP 4 / 5 / 6 / 8 / 9 / 11 | Annulées non exportées ; page portail vide ; libellés ; badge + accords ; noValidate ; archivage client | corrigés `8e08bc1` |
| CCP 10 | Facture pour un client archivé (API) | décision D7 |
| AM 1 / 2 | /magasin non borné et lent ; carte « attestations » sur l'ancienne règle | corrigés `8e08bc1` (10 lignes, comptes par requêtes ; règle Oui / Non du 06/12) |
| AM 2 bis | Badge « Sans attestation » / avertissement du paiement pour non-soumis | corrigé `8e08bc1` (règle de l'interrupteur) |
| AM 3 | Textes des réglages de la retenue périmés | corrigé `8e08bc1` |
| AM 4 | Saisie d'une facture internationale | case « Fournie avec cette facture » masquée `8e08bc1` ; le reste : décision D8 |
| AM 5 / 6 / 7 / 8 | Facture créée invisible ; mois 9999 → 500 ; date future ; message date vide | corrigés `8e08bc1` (l'import n'est pas touché) |
| AM 9 | « Statut » d'une facture partiellement payée dans le journal au format labo | décision D9 |
| AM 10 | Exports pleine période lents (6–11 s) | non fait : bornés par la période ; à mesurer sur la production |
| T 1 | Dépendances avec avis de sécurité | corrigé `5ec6511` (next 16.4.6, mariadb) + `images.unoptimized` `8e08bc1` ; better-auth 1.7 / prisma : voir D10 |
| T 2 | Production en HTTP ; panneau de démonstration | décision D11 |
| T 4 | Facture en devise : DH ≠ montant × taux accepté | décision D12 |
| T 5 | Build : tout le projet tracé | corrigé `8e08bc1` (`turbopackIgnore`) |
| T 6 | Sessions expirées jamais supprimées | script `scripts/purge-expired-sessions.sh` `8e08bc1` ; la tâche cron est une étape du propriétaire (DEPLOY « Audit 06/12 ») |
| T 7 | .env.example incomplet ; IP de production dans des docs publiques | .env.example corrigé `8e08bc1` ; IP : décision D13 |
| T 8 | Politique CSP minimale | non fait : à éprouver contre les scripts en ligne de Next, risque de casser les pages ; optionnel |
| T 9 | Imports sans clé / factures payées sans paiement | rien à faire (conception du lot 6, données de test) |

### Questions au laboratoire / au propriétaire

- **D1 (labo)** — Un paramètre importé de l'ancien logiciel porte un nom mal orthographié (streptocoques
  bêta-hémolytiques ; rapport de l'auditeur Préleveur + Réception) : le corriger ? *Pourquoi* : le nom s'imprime sur
  les rapports. *Par défaut* : rien n'est changé (donnée
  importée) ; l'administrateur le corrige après confirmation.
- **D2 (labo)** — Sur un paramètre sans critère, une saisie que le moteur ne lit pas (« abc ») doit-elle bloquer la
  soumission, ou le texte libre est-il permis ? *Pourquoi* : le texte s'imprime tel quel sur le rapport. *Par défaut* :
  inchangé (accepté) ; le plus sûr serait de bloquer sauf notations connues (« Absence », « < 10 »…).
- **D3 (labo)** — « Mes analyses » : garder l'ordre par n° de série (la prise la plus récente peut se retrouver après
  « Afficher les suivants ») ou mettre en tête les échantillons pris aujourd'hui ? *Par défaut* : ordre actuel
  (« Prendre en charge » ouvre déjà la fiche).
- **D4 (labo)** — Titres de réglementation importés avec fautes de frappe (legacyId 1805 et 1840–1845 : « santé »
  mal écrit, espace avant une virgule).
  *Pourquoi* : ils s'affichent dans la liste de la fiche de validation. *Par défaut* : inchangés ; correction par
  l'administrateur après confirmation du texte exact.
- **D5 (labo)** — Canevas ONSSA, section III-5 « Souches isolées » : lister les germes sensibles quel que soit le groupe
  de produit (aujourd'hui un échantillon sans groupe tombe sous « Non déclaré » et III-5 dit « RàS ») ? *Par défaut* :
  inchangé ; le plus sûr serait de les lister.
- **D6 (labo)** — Textes fixes du rapport (« sans tenir compte l'incertitude », « tel qu'ils ont été reçu »,
  « Paramètres non accrédité ») : copiés du modèle du laboratoire ? Corriger l'orthographe ? *Par défaut* : inchangés.
- **D7 (propriétaire)** — Facturer un client archivé (non fusionné) : l'API l'accepte (le formulaire ne le propose pas).
  Refuser ? *Par défaut* : inchangé ; le plus sûr serait de refuser comme pour un client fusionné.
- **D8 (labo)** — Facture d'un fournisseur international : montants saisis en devise + taux de change obligatoire à la
  saisie ? TVA pour un fournisseur étranger (aujourd'hui 20 % proposé) ? *Par défaut* : inchangé (montant DH requis,
  devise et taux en information) ; seule la case d'attestation a été retirée.
- **D9 (labo)** — Journal des achats au format du fichier : que doit dire « Statut » pour une facture partiellement
  payée (aujourd'hui vide, avec date et mode du paiement) ? *Par défaut* : inchangé.
- **D10 (propriétaire)** — better-auth 1.6 → 1.7 et prisma 7.8 → récent (avis sur des greffons non utilisés et des
  dépendances de l'outil prisma) : à faire dans un lot dédié avec recette complète de la connexion. *Par défaut* : non
  fait.
- **D11 (propriétaire)** — Production servie en HTTP (pas de domaine) : mots de passe en clair, cookie non « Secure »,
  pas de HSTS. Acheter le domaine et activer HTTPS ; confirmer que `NEXT_PUBLIC_DEMO_MODE=false` et les comptes de
  démonstration désactivés en production (le panneau connecte n'importe quel rôle). *Par défaut* : rien n'est touché
  en production depuis ce poste.
- **D12 (labo)** — Facture en devise dont le montant DH ≠ montant en devise × taux : avertir, ou refuser au-delà d'une
  tolérance ? *Par défaut* : inchangé (la devise est une information).
- **D13 (propriétaire)** — L'adresse IP de production figure dans des documents suivis d'un dépôt public (DEPLOY.md,
  PROGRESS.md, PLAN.md). La retirer ? *Par défaut* : inchangé.

- 06/12 — relecture hostile des corrections de l’audit (3 relecteurs + contre-vérification) : 5 défauts mineurs confirmés et corrigés — « Fermer » du renvoi de rapport bloqué seulement pendant l’envoi ; périodes des paiements et du journal des achats limitées aux années 2000–2100 (année 9999 → 500) ; lien « Prix propres » : « … » pendant le chargement et nouvel onglet (lignes non enregistrées gardées) ; champs verrouillés du préleveur : message honnête (« se signale à la réception »). Tests `review-0612.test.ts` ; vitest 4222/4222.

- 06/12 — **EN PRODUCTION** (`fd05616`, tag `v1.12-avant-lot7`, dump `qualilab_avant-lot7.sql.gz`) : 3 migrations, cellules rattachées 486/486 (second passage 0), export 2026 = fichier du laboratoire sur les 486 lignes reprises, recette 38/38, non-régression 11/11 + 15/15 + 114/114 + 61/61 + 105/105. Dockerfile : `.next/cache` à l’utilisateur `qualilab` (next 16.4). Guides PDF (rôles, magasinier) remis au propriétaire. Restent : questions D1–D13 et F-1…F-11.
