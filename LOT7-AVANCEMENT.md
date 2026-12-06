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
| 7A | A1 `computedDueDay` / `dueBadge` + migration `lot7_echeance` ; A2 routes (calcul serveur, dérogation) ; A3 formulaire, colonne, badge, tri, bandeau ; A4 « Échéances du mois » (route, page, export, paiement) | ⬜ | | |
| 7B | B1 cellules d'origine (lecteur typé, migration `lot7_journal_cellules`, import) ; B2 « Rattacher les cellules d'origine » ; B3 « Journal des achats » au format du fichier ; B4 « Journal détaillé » ; B5 aller-retour (synthétique + vrai fichier) | ⬜ | | |
| 7C | C1 migration `lot7_fournisseurs_paiements` ; C2 retenue + réponse Oui / Non obligatoire ; C3 type de fournisseur + proposition « factures en devise » ; C4 « Renseigner l'attestation », paiement bloqué ; C5 paiements en devise ; C6 vue « Paiements fournisseurs » | ⬜ | | |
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
