# Message du laboratoire du 06/12 (journal des achats) — plan du lot 7

> **État au 06/12 : analysé, lot 7 planifié — rien construit, aucun code
> touché ; production `b375783` non touchée** (branche `lot2-retour-16-10`
> = `master` = `origin` `5448da7`, même code que la production).
> Le 06/12, le laboratoire a envoyé (par le propriétaire) quatre points et un
> NB sur le **journal des achats** — la suite directe du lot 6B
> (`RETOUR-LABO-25-11.md` §2, §6 ; `LOT6-AVANCEMENT.md`). Le message et les
> décisions du propriétaire sont hors dépôt
> (`backups/retour-labo-06-12/message-laboratoire.md`, ignoré par git) ; ils
> sont **paraphrasés** ici.
>
> Le fichier « Journal Achat 2026 » du 25/11
> (`backups/fichiers-labo-25-11/`, ignoré) a été relu le 06/12 cellule par
> cellule (Python `xlrd` sur le `.xls` d'origine, `openpyxl` sur la copie
> `.xlsx` ; lecture seule) pour fixer **la forme exacte** que l'export doit
> reproduire (§2). **Dépôt public** : aucune valeur du fichier n'est
> recopiée ici — ni fournisseur, ni numéro, ni montant, ni date de facture,
> ni référence bancaire : seulement les en-têtes, les formats, la mise en
> page, les mots génériques des colonnes « Statut » / « Mode de paiement » et
> des comptes de lignes. Les tests du lot 7 utilisent des données inventées ;
> le fichier réel n'est lu qu'à l'exécution, depuis `backups/`.
>
> - **Lot 7** = trois parties : **7A** (échéance calculée et visible, fenêtre
>   « Échéances du mois » — points 1 et 3), **7B** (le journal exporté = le
>   fichier initial — point 2), **7C** (fournisseurs nationaux /
>   internationaux, suivi des paiements, attestation obligatoire par facture
>   — point 4 et NB). Chaque partie : construction, relecture hostile,
>   contrôles (`tsc`, `eslint`, `vitest`), commit ; puis audit complet,
>   vérification, déploiement et recette (décision du propriétaire).
> - Suivi pas à pas : `LOT7-AVANCEMENT.md`.

## 0. Le message, en clair

Le laboratoire préfère avancer **point par point**, chaque point examiné et
amélioré à son tour.

| Point | Ce que le laboratoire demande (paraphrase) | Partie |
|---|---|---|
| 1 | L'**échéance** d'une facture fournisseur doit être **calculée automatiquement** et **affichée clairement** sur la page des factures fournisseurs. | 7A |
| 2 | Le **journal des achats exporté** ne doit contenir **que les données du fichier initial**, sans rien ajouter ni modifier. | 7B |
| 3 | Une **fenêtre** pour sélectionner les factures dont l'**échéance tombe dans un mois donné**, pour suivre et anticiper les règlements. | 7A |
| 4 | **Enregistrer et suivre les paiements fournisseurs**, nationaux comme internationaux, en **distinguant les deux types** de fournisseurs. | 7C |
| NB | L'**attestation de régularité fiscale** doit être fournie par le fournisseur **avec chaque facture**, pour appliquer correctement la retenue à la source. | 7C |

### Décisions du propriétaire (06/12)

- **Point 2** : **deux exports**. « **Journal des achats** » = exactement les
  13 colonnes du fichier initial ; « **Journal détaillé** » = avec nos
  colonnes en plus (usage interne).
- **Point 4 + NB** : retenue **seulement** pour les fournisseurs
  **nationaux** cochés « soumis à la retenue » ; sur **chaque** facture de
  ces fournisseurs, « attestation fournie avec la facture : Oui / Non »
  **obligatoire** ; **Oui = 75 % de la TVA**, **Non = 100 % de la TVA**.
  Fournisseurs **internationaux** : **aucune retenue**, montants en devise +
  taux de change.
- **Audit** : fonctionnel et technique complet (tous les rôles, toutes les
  pages, navigateur, performances, erreurs, cohérence des données, bases de
  sécurité) ; corriger tout ce qui ne demande pas de décision du
  laboratoire ; déployer ; retester.
- **PDF** pour le laboratoire, en français ; captures avec les comptes de
  démonstration et le client « TEST UI » autant que possible ; les données
  réelles visibles (factures importées) restent visibles — ce document est
  réservé au laboratoire et n'entre pas dans le dépôt.

## 1. Ce qui existe aujourd'hui (lots 3D et 6B)

- **Modèle** (`prisma/schema.prisma`) : `Supplier` (nom unique,
  `paymentTermDays` défaut 30, `withholdingSubject`, attestation du
  fournisseur `taxCertificateDate` / `taxCertificateValidUntil`) ;
  `PurchaseInvoice` (`amount` = TTC en DH, `amountHT`, `vatRate`,
  `vatAmount`, `currency` / `amountForeign` / `exchangeRate`, `dueDate`,
  `status` A_PAYER / PAYEE / ANNULEE, `paidAt`, `paymentMethod` /
  `paymentReference`, `taxCertificateProvided` **booléen toujours écrit**
  (case à cocher, `false` par défaut — **ne distingue pas « Non » de « pas
  répondu »**), retenue figée `withholdingRate` / `withholdingAmount` /
  `withholdingBase` / `taxCertificateState`, `importedFrom`, `importKey`) ;
  `PurchasePayment` (`paidOn`, `amount` en DH, `method`, `reference`) ;
  `PaymentMode` ESPECES / CHEQUE / VIREMENT / CARTE / EFFET / AUTRE.
- **Échéance** : champ date du formulaire ; **vide** = date + délai du
  fournisseur, calculé par la route (`dueDateFor`, `src/lib/stock.ts`, en
  heure locale) ; rien ne la recalcule quand la date ou le fournisseur
  change à l'écran ; la liste (`/magasin/factures`) a une colonne
  « Échéance » et un badge `dueState` (RETARD / BIENTOT ≤ 7 j / OK).
- **Retenue** (`src/lib/withholding.ts`) : champ d'application, base et deux
  taux **dans les réglages** (`AchatStockSettings`, `/magasin/reglages`) ;
  le taux dépend de la **validité** d'une attestation (celle donnée avec la
  facture, sinon la dernière du fournisseur) ; net à payer = TTC − retenue
  (`purchaseBalance`, `src/lib/purchase-invoice.ts`). Interrupteur
  `PAYMENT_REQUIRES_TAX_CERTIFICATE` OFF (avertir sans bloquer).
  Production (S13, 21/11) : fournisseurs soumis, base TVA, 75 % avec, 100 %
  sans. **En local** les taux valent autre chose (0 / 75) : à aligner pour
  la recette (§7C, C2), sans toucher la production.
- **Export** (`GET /api/purchase-invoices/export`, `src/lib/purchase-journal.ts`) :
  une feuille « Journal des achats » de **25 colonnes** (les 13 du
  laboratoire **réécrites à notre façon** — « TVA » au lieu de « TVA 20% »,
  « Mois » en toutes lettres, statut « À payer / En retard / Partiellement
  payée », mode « Virement » …, puis 12 colonnes à nous), une ligne de
  **totaux**, plus deux feuilles « Retenues à la source » et « Paiements ».
  C'est ce que le point 2 refuse comme journal par défaut.
- **Import du journal** (lot 6B, `src/lib/purchase-import.ts`,
  `purchase-import-server.ts`) — **ce qu'il garde par ligne** :
  - écrit : fournisseur (rattaché par nom normalisé — si le fournisseur
    existait, **son nom à lui**, pas l'orthographe du fichier ; espaces de
    bord retirés), numéro (rogné ; **« SN-AAAA-MM-JJ-k » généré** pour les
    lignes sans numéro), `issueDate`, `dueDate` (celle du fichier si
    utilisable, sinon date + délai **calculée**), HT / TVA **arrondis au
    centime**, TTC = HT + TVA **recalculé**, euros (`amountForeign`) et
    taux, statut PAYEE / A_PAYER, paiements (`PurchasePayment`) ou
    `paidAt`, mode **normalisé** en `PaymentMode` (+ référence pour les
    codes bancaires et les textes inconnus), `importedFrom`, `importKey` ;
  - **non gardé** : le texte d'origine de chaque cellule — l'orthographe du
    fournisseur, le **« Délai de paiement » de la ligne**, le **« Mois »**
    (un nombre, seulement comparé à la date), les cellules **vides**
    (échéance, TTC, numéro), le **mot exact** de « Statut » et de « Mode
    de paiement », les **dates de paiement écrites en texte**, les
    décimales au-delà du centime, le **rang de la ligne** dans le fichier.
  - En production : 486 factures importées sur les lignes du fichier (les
    11 lignes de modèle ignorées ; les autres non importées : euros sans
    montant en DH faute de taux saisi, doublons « à trancher », etc. — liste
    de l'analyse du lot 6B).

**Conséquence pour le point 2** : aujourd'hui l'application **ne peut pas**
reproduire le fichier à l'identique à partir de ce qu'elle a gardé. Il faut
garder les cellules d'origine (7B, B1) et les rattacher aux factures déjà
importées en production par un geste explicite (7B, B2).

## 2. Le fichier initial « Journal Achat 2026 » — la forme exacte

Relevé le 06/12 sur le `.xls` d'origine (BIFF8) et sa copie `.xlsx`.

### 2.1 Classeur, feuille, mise en page

- **Une feuille**, nommée « `Journal` » **suivi de deux espaces**.
- **En-tête ligne 1**, données à partir de la ligne 2, **aucune ligne de
  totaux**, aucune autre feuille, aucun nom défini, aucune mise en forme
  conditionnelle, aucune validation de données.
- **Filtre automatique** sur `A1:M<dernière ligne>` ; l'enregistrement du
  laboratoire avait un **filtre actif** (« Mois » = 10 : les lignes des
  autres mois masquées) — un état de consultation, pas une donnée.
- **Volet** : **fractionné** (« split », pas figé) sous la ligne 1
  (hauteur de fractionnement 1 500 twips, volet actif en bas) ; zoom 120 % ;
  mise en page paysage.
- **Plage utilisée** démesurée (≈ 7 600 lignes × 253 colonnes, mise en forme
  étendue) ; **580 lignes** de 2 à 581 portent quelque chose, dont **11
  lignes de modèle** en fin (sans fournisseur ni numéro : « Mois » à 11,
  TVA et TTC à 0, échéance à la date 0, mode « Virement » pré-rempli).
- **Hors des 13 colonnes** : une cellule fusionnée vide `N1:O1` dans
  l'en-tête et **un nombre isolé** en colonne O d'une ligne (sans titre).
- **Ordre des lignes** : groupé par « Mois » (croissant) ; **14
  inversions** de date à l'intérieur d'un mois (lignes non triées par date).
- **Largeurs de colonnes** (caractères) : A 29,57 · B 7,71 · C 24,71 ·
  D 10,43 · E 16 · F 14,71 · G 16,14 · H 13,14 · I 16,86 · J 10 · K 11,71 ·
  L 17,29 · M 25,71.
- **En-tête** : hauteur 50,25 pt ; police Aptos Narrow 10 (B1 en 8 avec
  retour à la ligne) ; texte **blanc**, non gras ; centré horizontalement et
  verticalement ; bordures fines ; fond **plein** en deux couleurs —
  **bordeaux** (`800000`) en A, B, D, F, I, M et **bleu marine** (`000080`)
  en C, E, G, H, J, K, L.
- **Corps** : police Aptos Narrow 10, centré, bordures fines ; fond
  **rose** (`FF8080`) sous les colonnes bordeaux et **bleu clair**
  (`99CCFF`) sous les colonnes marine.

### 2.2 Les 13 en-têtes, exactement (ordre A → M)

Les espaces de fin font partie du texte des cellules.

| Col. | En-tête exact | Type des cellules (lignes 2–581) | Format de nombre |
|---|---|---|---|
| A | `Fournisseurs` | texte (vide sur les 11 lignes de modèle) ; **la plupart des noms finissent par un espace** | Standard |
| B | `Délai de paiement ` | **nombre** entier de jours (0 = comptant) ou **vide** (≈ 40 % des lignes) | Standard |
| C | `N° Facture` | texte (même les numéros tout en chiffres), quelques-uns avec zéros de tête ou espaces de bord ; **vide** sur ≈ 28 lignes | `@` (texte) |
| D | `Mois` | **nombre** 1 à 12 (le mois), partout ; 2 lignes où il diffère du mois de la date | Standard (affiche « 10 ») |
| E | `Date` | **date** (numéro de série Excel, jour entier, tout en 2026) ; vide sur les 11 lignes de modèle et une autre | `[$-40C]d\-mmm;@` (« 5-janv. ») |
| F | `Echéance ` (**sans accent sur le E**) | **date** ou vide ; **formule** `=Date+Délai` (≈ 390 lignes) ou `=Date+<nombre de jours écrit dans la formule>` (≈ 140) ; quelques échéances en 2027 ; la date 0 sur les lignes de modèle | `[$-40C]d\-mmm;@` |
| G | `Montant HT` | nombre ou vide | `#,##0.00\ _€` |
| H | `TVA 20%` | nombre (formule `=HT*20%` sur ≈ 445 lignes, **non arrondie** : ≈ 57 valeurs à plus de 2 décimales) ; 0 sur 46 lignes (exonérées) | `#,##0.00\ _€` |
| I | `Montant TTC` | nombre (formule `=HT+TVA` sur ≈ 420 lignes, ≈ 58 valeurs à plus de 2 décimales) ; **vide sur 62 lignes en euros** | `#,##0.00\ _€` |
| J | `Euro` | nombre (72 lignes) ou vide | `#,##0.00\ _€` |
| K | `Statut ` | texte : « `Payée ` » (avec l'espace), « `Prèlevement ` » (accent grave, 2 lignes) ou **vide** (= pas encore payée, 105 lignes) | `@` |
| L | `Date paiement ` | **date** (340), **texte** (4 : plusieurs paiements « jj/mm/aaaa+jj/mm/aaaa », ou dates suivies de montants) ou vide | `[$-40C]d\-mmm\-yy;@` (« 5-janv.-26 ») |
| M | `Mode de paiement ` | texte : « `Virement ` » (avec l'espace, la grande majorité), « `Prélevement ` » (accent aigu), « `CAISSE` » / « `Caisse ` », « `ESPECE` », « `chèque` », « `Carte …` », « `Versement compte` », des **références bancaires** (« TRF… » et deux autres familles de codes), quelques notes libres ; ou vide | `@` |

- **Dates** : système 1900, jours entiers (aucune heure).
- **Montants** : nombres, aucun en texte, aucun négatif.
- **Formules** : le fichier calcule lui-même TVA, TTC et Échéance ; les
  valeurs en cache sont celles que lit l'application (et que l'export
  écrira, §7B).

## 3. Lot 7A — l'échéance (points 1 et 3)

### 3.1 Point 1 — échéance calculée automatiquement, affichée clairement

**Règle** : échéance = **date de la facture + délai de paiement du
fournisseur** (jours **calendaires** — c'est la formule du fichier
`=Date+Délai` ; question F-1 pour « fin de mois »). Le calcul se fait sur le
**jour** (chaînes « AAAA-MM-JJ », comme `addDays` de `purchase-import.ts`),
jamais en heure locale (le changement d'heure du ramadan ne doit pas
décaler un jour) — une fonction pure `computedDueDay(issueDay, termDays)`.

- **Formulaire** (création et correction, `PurchaseInvoicesManager.tsx`) :
  l'échéance n'est plus un champ vide « = délai » mais une **valeur
  affichée et recalculée en direct** quand la date ou le fournisseur
  change : « Échéance : 05/03/2026 — calculée (date + 60 j, délai du
  fournisseur) ». Un bouton **« Modifier l'échéance »** rend le champ
  saisissable (**dérogation explicite**, signalée « saisie à la main ») ;
  « Revenir au calcul » l'annule. Une échéance avant la date reste refusée
  (règle actuelle).
- **Serveur** (routes `POST /api/purchase-invoices`, `PATCH …/[id]`) : sans
  dérogation, **la route recalcule elle-même** (elle ne croit pas le
  navigateur) ; avec dérogation, la date saisie est validée et gardée. Le
  journal d'audit note la dérogation.
- **Migration additive** (7A) sur `PurchaseInvoice` :
  `paymentTermDays Int?` (le délai **utilisé** pour l'échéance, figé — un
  changement ultérieur du délai du fournisseur ne réécrit rien) et
  `dueDateManual Boolean?` (vrai = dérogation, faux = calculée ; nul = avant
  le lot 7, inconnu).
- **Factures importées / anciennes** : leur échéance **n'est jamais
  réécrite**. L'écran calcule « date + délai du fournisseur » à côté ; s'il
  diffère, un repère **« écart »** (« échéance reprise du fichier :
  12/03/2026 — calculée : 10/03/2026, écart 2 j ») dans le détail et une
  petite pastille dans la liste. Seule une **correction** (geste de
  l'utilisateur, facture à payer sans paiement — règle actuelle) peut la
  changer, et le formulaire propose alors « Appliquer l'échéance calculée »
  sans l'imposer.
- **Changer le délai d'un fournisseur** : les factures déjà saisies gardent
  leur échéance ; la fiche fournisseur le dit.
- **Page des factures fournisseurs** (`/magasin/factures`) :
  - colonne **« Échéance »** mise en avant (deuxième colonne, date en gras)
    avec un **badge d'état** : « **En retard de N j** » (rouge),
    « **Échue aujourd'hui** » (orange), « **Dans N j** » (ambre si ≤ 7 j,
    neutre au-delà), « **Payée** » (vert), « Annulée » (gris) ; une facture
    partiellement payée garde le badge de son échéance ;
  - **tri** : par échéance (croissante par défaut, décroissante), par date de
    facture ; la pagination par curseur suit le tri choisi ;
  - **bandeau de synthèse** au-dessus de la liste, sur toutes les factures
    non annulées (pas seulement la page affichée) : **en retard** (nombre,
    reste à payer), **à échoir sous 7 jours** (nombre, reste),
    **total à payer** (reste) — et, après 7C, **attestations à renseigner**
    (nombre) ; chaque case est un lien qui filtre la liste.
  - Le badge se calcule sur le **jour du laboratoire** (`labDayOf`) par une
    fonction pure `dueBadge(dueDay, today, statut)` ; le `dueState` du
    tableau de bord et ses alertes **ne changent pas**.

### 3.2 Point 3 — « Échéances du mois »

Une **sous-page** `/magasin/factures/echeances` (lien bien visible
« Échéances du mois » sur la page des factures ; une sous-page plutôt qu'une
boîte de dialogue : adresse partageable, imprimable, bouton « retour »).

- **Choix du mois** (défaut : le mois en cours du laboratoire), flèches mois
  précédent / suivant.
- **Liste** : les factures **non annulées** dont l'échéance tombe dans ce
  mois et **pas entièrement payées** (à payer, partiellement payées) ;
  options : **« inclure les factures payées »** (celles de ce mois),
  **« inclure les retards des mois précédents »** (à payer, échéance avant
  le 1er du mois).
- **Colonnes** : Fournisseur (avec National / International après 7C) · N° ·
  Date · Échéance (+ badge) · TTC · Retenue · **Net à payer** · Déjà payé ·
  **Reste** · Statut ; pour une facture en devise, le montant en devise sous
  le TTC.
- **Totaux** en bas : TTC, retenue, net à payer, déjà payé, reste (en DH) ;
  après 7C, le reste par devise pour les factures internationales.
- **Export Excel** de la liste affichée (mêmes colonnes, mêmes options,
  totaux) : « echeances-AAAA-MM.xlsx ».
- **Action par ligne « Enregistrer un paiement »** : la même boîte de
  paiement que la page des factures (composant extrait et partagé), la ligne
  se met à jour après l'enregistrement. Après 7C, une facture « attestation à
  renseigner » montre à la place « Renseigner l'attestation ».
- **Même net à payer partout** : `purchaseBalance` (TTC − retenue) — page,
  fenêtre, exports, tableau de bord.
- **Route** : `GET /api/purchase-invoices/echeances?mois=AAAA-MM&payees=1&retards=1`
  (JSON) et `…&format=xlsx` ; garde `requireApiRole("MAGASINIER", "ADMIN")`
  comme les autres routes des factures ; export journalisé
  (`PURCHASE_DUE_LIST_EXPORTED`).

### 3.3 Tests 7A

`computedDueDay` (fin de mois, 29/02, délai 0 = comptant, délai 365),
`dueBadge` (hier / aujourd'hui / dans 7 / dans 8 / payée / annulée /
partielle en retard), routes (calcul serveur sans dérogation, dérogation
gardée, échéance avant la date refusée), sélection du mois (bornes, options,
annulées exclues), totaux au centime, export ; garde ajoutée aux tests de
gardes qui énumèrent les routes (`price-access-guards.test.ts`, etc.).

## 4. Lot 7B — le journal exporté = le fichier initial (point 2)

### 4.1 Deux exports

| Export | Contenu | Pour qui |
|---|---|---|
| **« Journal des achats »** (défaut, `?format=journal` ou rien) | **Exactement** les 13 colonnes du §2.2 : mêmes en-têtes (espaces compris), même ordre, **une seule feuille** « `Journal` » + deux espaces, même mise en page (§2.1) ; **rien d'ajouté** : pas de ligne de totaux, pas de feuille « Retenues », pas de feuille « Paiements », pas de colonne à nous | le laboratoire (son fichier) |
| **« Journal détaillé »** (`?format=detaille`) | L'export d'aujourd'hui **inchangé** : 25 colonnes (13 + 12), totaux, feuilles « Retenues à la source » et « Paiements » ; les colonnes ajoutées par 7A / 7C (échéance calculée / écart, type de fournisseur, réponse « attestation fournie ») viennent **après** les 25, sans déplacer les existantes | usage interne |

La période (mois, année, du … au, sur la date de facture) se choisit comme
aujourd'hui pour les deux. Deux boutons sur `/magasin/factures`
(« Journal des achats » en premier, « Journal détaillé » ensuite).
Interrupteur `PURCHASE_JOURNAL_LAB_LAYOUT` (ON = défaut au format du
laboratoire ; OFF = l'export d'aujourd'hui par défaut).

### 4.2 Les valeurs de chaque cellule

**Facture importée dont on a les cellules d'origine** (B1, B2) : les 13
cellules **telles quelles** — même type (texte / nombre / date / vide),
même texte (espaces de bord compris), mêmes nombres (non arrondis), mêmes
dates ; les cellules vides restent vides (échéance, TTC des lignes en
euros, numéro des lignes sans numéro — pas de « SN-… »). Exceptions, pour
que le journal reste vrai :

- **paiement enregistré dans l'application après l'import** (ou statut
  changé) : les colonnes **Statut / Date paiement / Mode de paiement** sont
  écrites selon les conventions ci-dessous (les 10 autres restent celles du
  fichier) ;
- **facture corrigée** après l'import (`correctedAt` postérieur) : les
  colonnes corrigées sont écrites depuis l'application (conventions
  ci-dessous) ;
- **facture annulée** (« Annuler la saisie ») : absente, comme aujourd'hui.

**Facture saisie dans l'application** (ou importée avant le lot 7 sans
cellules rattachées) : écrite **dans les conventions du fichier** :

| Colonne | Valeur écrite |
|---|---|
| Fournisseurs | le nom du fournisseur (texte) |
| Délai de paiement | le délai **utilisé** (`PurchaseInvoice.paymentTermDays`, sinon celui du fournisseur) — **nombre** de jours |
| N° Facture | le numéro, en **texte** ; vide pour un numéro « SN-… » généré par l'import |
| Mois | le **numéro** du mois de la date (nombre) |
| Date, Échéance | **dates** (jour entier), formats du §2.2 |
| Montant HT, TVA 20%, Montant TTC | **nombres** (TVA : le montant de TVA de la facture, quel que soit son taux) ; vide quand l'application ne l'a pas (facture « TTC seul ») |
| Euro | le montant en euros d'une facture en EUR ; vide sinon (une autre devise ne s'écrit que dans le journal détaillé) |
| Statut | « `Payée ` » (le mot du fichier, avec son espace) quand payée ; **vide** sinon (la convention du fichier : vide = à payer — pas de « En retard », pas de « Partiellement payée ») |
| Date paiement | un paiement : sa **date** ; plusieurs : le texte « jj/mm/aaaa montant + jj/mm/aaaa montant » (la forme que le fichier emploie déjà et que l'import du lot 6B relit) ; aucun : vide (`paidAt` seul : sa date) |
| Mode de paiement | le mot du fichier : VIREMENT → « `Virement ` », VIREMENT avec la référence « Prélèvement » → « `Prélevement ` », ESPECES → « `ESPECE` », CHEQUE → « `chèque` », CARTE → « `Carte` », EFFET → « `Effet` », AUTRE → la référence gardée (le texte repris) ; vide sans paiement — mots génériques, à confirmer (F-4) |

Les formats, largeurs, couleurs et le volet sont ceux du §2.1 – §2.2 pour
toutes les lignes. **Ordre des lignes** : par mois (« Mois » d'origine pour
une ligne importée, mois de la date sinon), puis rang dans le fichier
(`importedLine`) pour les lignes importées, puis date, puis saisie — ce qui
redonne exactement l'ordre du fichier pour les lignes importées.

### 4.3 Garder les cellules d'origine

- **B1 — Migration additive** (7B) sur `PurchaseInvoice` :
  `importedCells Json?` (les 13 cellules d'origine de la ligne :
  `[{ t: "s" | "n" | "d" | "e", v }]`, texte non rogné, nombre non arrondi,
  date en « AAAA-MM-JJ », plus l'en-tête lu) et `importedLine Int?` (le rang
  de la ligne dans le fichier). Le lecteur (`readImportFile`) garde déjà le
  texte non rogné ; il doit en plus dire **quelles cellules étaient des
  dates** (aujourd'hui une date devient une chaîne « AAAA-MM-JJ »,
  indiscernable d'un texte) : une sortie typée à côté des lignes actuelles,
  sans changer ce que lisent les autres imports. L'import du lot 6B écrit
  ces deux colonnes pour toute **nouvelle** facture importée.
- **B2 — « Rattacher les cellules d'origine »** (pour les 486 factures déjà
  importées en production, qui n'ont pas ces cellules) : sur
  `/magasin/import`, à côté de la reprise du journal ; on redonne **le même
  fichier** ; **analyse** d'abord (lignes reconnues par `importKey` — la
  même empreinte que le lot 6B —, déjà rattachées, introuvables, refusées),
  puis **rattachement** sur confirmation. N'écrit **que**
  `importedCells` / `importedLine` sur des factures importées
  (`importedFrom` non nul) qui ne les ont pas encore : **aucune autre colonne
  n'est touchée**, aucune facture créée ; idempotent (un second passage
  écrit 0) ; journalisé (`PURCHASE_IMPORT_CELLS_ATTACHED`). Mode de la route
  d'import existante (`POST /api/purchase-invoices/import`, `mode=cellules`)
  ou route sœur — dans les deux cas ajoutée aux tests de gardes.
- Sans rattachement, une facture importée s'écrit selon les conventions du
  §4.2 (écarts visibles : espaces de bord, orthographe du fournisseur
  existant, décimales, mots du statut et du mode).

### 4.4 Aller-retour avec le vrai fichier (test)

- **Test pur** (vitest, données inventées) : en-têtes exacts (espaces
  compris), ordre, une seule feuille, aucun total, types et formats des
  cellules, couleurs et largeurs, cellules vides gardées vides, conventions
  des lignes saisies, ordre des lignes.
- **Test du vrai fichier** (vitest, **sauté** si
  `backups/fichiers-labo-25-11/Journal Achat 2026.xlsx` est absent — donc
  jamais en CI publique) : lecture → analyse lot 6B → factures en mémoire
  avec leurs cellules → export → relecture → comparaison **cellule par
  cellule** des 13 colonnes (valeur **et** type) pour chaque ligne importée
  → **0 différence** hors la liste ci-dessous ; le test n'affiche que des
  comptes.
- **Répétition locale de bout en bout** (`.ui-tests/v25-lot7-*-local.mjs`,
  non suivis) : import ou rattachement dans `qualilab_local` par les routes,
  téléchargement de l'export, comparaison avec le fichier.

**Différences attendues et justifiées** (seules admises) :

| # | Différence | Pourquoi |
|---|---|---|
| D1 | Les **11 lignes de modèle** de fin de fichier ne sont pas exportées | ce ne sont pas des factures (aucune facture dans l'application) |
| D2 | Les **lignes non importées** au lot 6B (euros sans montant en DH faute de taux, doublons « à trancher », lignes refusées) sont absentes | l'export ne contient que des factures de l'application ; elles sont listées par l'analyse de l'import et peuvent être reprises (question F-3) |
| D3 | Les **formules** (TVA, TTC, Échéance) deviennent leurs **valeurs** | l'export écrit les valeurs que le fichier affichait ; une formule n'est juste que pour une TVA à 20 % (question F-6) |
| D4 | Rien **hors des 13 colonnes** (cellule fusionnée vide `N1:O1`, nombre isolé de la colonne O) | pas une donnée du journal |
| D5 | Le **filtre actif** (« Mois » = 10, lignes masquées) n'est pas reproduit : filtre posé, rien de masqué | un état de consultation de l'utilisateur, pas une donnée |
| D6 | Le fichier produit est un **`.xlsx`**, pas un `.xls` 97–2003 | format d'aujourd'hui ; aucune dépendance `.xls` (décision du lot 6, §2.4 de `RETOUR-LABO-25-11.md`) |
| D7 | Un export **par mois** suit la **date** de la facture : les 2 lignes dont « Mois » ≠ mois de la date sortent dans le mois de leur date | la période se choisit sur la date ; l'export de l'année entière n'a pas cet écart |
| D8 | Statut / Date paiement / Mode **réécrits** pour une facture payée (ou payée en partie) **dans l'application** après l'import ; colonnes corrigées d'une facture **corrigée** | sinon le journal mentirait (§4.2) — absent de l'aller-retour pur |

Tout autre écart trouvé par le test est un défaut à corriger, pas une
ligne à ajouter à ce tableau sans décision.

## 5. Lot 7C — fournisseurs nationaux / internationaux, paiements, attestation (point 4 + NB)

### 5.1 Type de fournisseur

- **Migration additive** (7C) : `enum SupplierKind { NATIONAL
  INTERNATIONAL }`, `Supplier.kind SupplierKind @default(NATIONAL)`,
  `Supplier.currency String?` (devise habituelle d'un fournisseur
  international, pour pré-remplir ses factures).
- **Fiche fournisseur** (`SuppliersManager.tsx`, `PATCH /api/suppliers/[id]`) :
  « Type : National / International » ; « Soumis à la retenue » **seulement
  pour un national** (un international coché « soumis » est refusé par la
  route). Passer un fournisseur soumis en international : la boîte de
  confirmation dit que « soumis » sera décoché ; ses factures déjà saisies
  **gardent** leur retenue (règle figée du 01/11).
- **Proposition, jamais automatique** : les fournisseurs nationaux qui ont
  au moins une facture en devise sont listés « **à vérifier — factures en
  devise** » sur `/magasin/fournisseurs`, chacun avec **« Marquer
  international »** (confirmation explicite, journalisée
  `SUPPLIER_KIND_CHANGED`). Aucun passage silencieux, ni à la migration ni à
  l'import.
- Liste des fournisseurs : colonne / filtre Type. L'import du lot 6B crée
  toujours des fournisseurs nationaux (et les signale « à vérifier » s'ils
  ont des euros).

### 5.2 La retenue et l'attestation (décision du propriétaire)

- **Champ d'application** : la retenue s'applique à une facture si le
  fournisseur est **national** **et** coché « soumis à la retenue » (et le
  champ d'application des réglages n'est pas « Aucune retenue »).
  **International : jamais de retenue**, quel que soit le réglage.
- **Migration additive** (7C) : `enum TaxCertificateAnswer { OUI NON }`,
  `PurchaseInvoice.taxCertificateAnswer TaxCertificateAnswer?` (+
  `taxCertificateAnsweredAt DateTime?`) — **nul = pas répondu**. L'ancien
  `taxCertificateProvided` (case à cocher, `false` par défaut, donc
  ambigu) **n'est pas réinterprété** ni réécrit : il reste l'historique.
- **Formulaire** : pour une facture d'un fournisseur national soumis, la
  question **« Attestation de régularité fiscale fournie avec cette facture :
  Oui / Non »** (deux boutons radio, **aucun choisi par défaut**) est
  **obligatoire** : la route refuse d'enregistrer une facture nouvelle sans
  réponse (« Répondez : l'attestation est-elle fournie avec cette facture ? »).
- **Taux** : **Oui → 75 % de la TVA**, **Non → 100 % de la TVA**. Les
  nombres restent **dans les réglages** (`AchatStockSettings` : base TVA,
  taux avec / sans) comme depuis le lot 3D — aucun taux écrit dans le code ;
  la production les a déjà à 75 / 100 / TVA (S13, à revérifier au
  déploiement) ; **le local est aligné pour la recette**. Le taux découle de
  la réponse et **n'est plus saisissable** à la main (sinon la règle se
  contourne — question F-11). La validité de l'attestation du fournisseur
  (dates) reste affichée **pour information**, sans effet sur le taux.
- **Net à payer = TTC − retenue** (inchangé, `purchaseBalance`) ; les
  exports, la fenêtre du mois et le bandeau lisent le même.
- **Factures existantes / importées sans réponse** (fournisseur national
  soumis, facture à payer) : badge **« attestation à renseigner »** dans la
  liste, compté dans le bandeau ; **aucun paiement ne peut être enregistré**
  tant que la réponse manque (route des paiements : 409 avec le message, et
  l'écran propose « Renseigner l'attestation »).
- **« Renseigner l'attestation »** (`PATCH /api/purchase-invoices/[id]/attestation`,
  `{ answer: "OUI" | "NON" }`, journalisé `PURCHASE_CERTIFICATE_ANSWERED`
  avec avant / après) : sur une facture **à payer**, la retenue est
  **recalculée** (geste explicite de l'utilisateur) — refusé si le nouveau
  net à payer devient inférieur à ce qui est déjà payé, ou si la facture n'a
  pas de HT / TVA (« saisissez d'abord le montant HT » — correction,
  règle actuelle) ; sur une facture **payée**, la réponse est gardée, la
  retenue **n'est pas recalculée** (ce qui est payé est l'histoire — F-7).
  Changer une réponse déjà donnée : seulement tant que la facture est à
  payer sans paiement.
- Interrupteur `WITHHOLDING_ANSWER_PER_INVOICE` (ON = la règle du
  propriétaire ci-dessus ; OFF = la règle d'aujourd'hui, validité de
  l'attestation, case à cocher). `PAYMENT_REQUIRES_TAX_CERTIFICATE` reste
  OFF et n'a d'effet que sous OFF.

### 5.3 Enregistrer et suivre les paiements

- **National** : comme aujourd'hui (montant en DH, date, mode, référence ;
  paiements partiels permis).
- **International** — **migration additive** (7C) sur `PurchasePayment` :
  `currency String?`, `amountForeign Decimal(12,2)?`,
  `exchangeRate Decimal(12,6)?`. La boîte de paiement d'une facture en
  devise demande le **montant en devise** et le **taux de change du jour du
  paiement** ; l'**équivalent en DH** (montant × taux, au centime) est
  calculé, affiché et gardé dans `amount`. Le solde d'une facture en devise
  se mesure **en devise** : elle est payée quand les montants en devise
  atteignent son montant en devise ; la différence entre le DH payé et le DH
  de la facture s'affiche « **écart de change** » (information, rien de
  comptabilisé — F-8). Une facture internationale saisie sans montant en
  devise se paie en DH.
- **Vue « Paiements fournisseurs »** (`/magasin/paiements`, entrée du menu
  magasin) : les paiements, filtres **type** (tous / national /
  international), **fournisseur**, **période** (mois ou du … au), **mode** ;
  colonnes Date · Fournisseur · Type · N° facture (lien) · Mode · Référence ·
  Montant en devise · Devise · Taux · **Montant DH** ; **totaux par type**
  (DH) et **par devise** ; export Excel de la liste filtrée. Les factures
  reprises « payées » sans paiement détaillé (`paidAt` seul) ne sont pas des
  paiements : une ligne de note les compte. Route
  `GET /api/purchase-payments` (+ `format=xlsx`), garde MAGASINIER / ADMIN,
  ajoutée aux tests de gardes.

### 5.4 Tests 7C

Règle de retenue (national soumis Oui / Non, national non soumis,
international, réglage « Aucune »), réponse obligatoire (route : refus sans
réponse), paiement refusé sans réponse, « Renseigner l'attestation »
(recalcul, refus net < payé, payée sans recalcul), fournisseur international
« soumis » refusé, proposition « factures en devise » sans écriture,
paiement en devise (équivalent DH, solde en devise, écart de change),
filtres et totaux de la vue des paiements ; tests de gardes étendus aux
nouvelles routes ; interrupteurs dans `lab-proposals-*.test.ts`.

## 6. Migrations (toutes additives, écrites à la main)

| Dossier | Contenu |
|---|---|
| `prisma/migrations/20261206010000_lot7_echeance` | `PurchaseInvoice.paymentTermDays INT NULL`, `PurchaseInvoice.dueDateManual BOOLEAN NULL` |
| `prisma/migrations/20261206020000_lot7_journal_cellules` | `PurchaseInvoice.importedCells JSON NULL`, `PurchaseInvoice.importedLine INT NULL` |
| `prisma/migrations/20261206030000_lot7_fournisseurs_paiements` | `Supplier.kind ENUM('NATIONAL','INTERNATIONAL') NOT NULL DEFAULT 'NATIONAL'`, `Supplier.currency VARCHAR NULL`, `PurchaseInvoice.taxCertificateAnswer ENUM('OUI','NON') NULL`, `PurchaseInvoice.taxCertificateAnsweredAt DATETIME(3) NULL`, `PurchasePayment.currency / amountForeign / exchangeRate NULL` |

Aucune colonne supprimée ni renommée, aucune ligne réécrite par une
migration. Appliquées en local (`npx prisma migrate deploy`, puis
`npx prisma generate`, puis `next.config.ts` touché si le serveur de dev
garde l'ancien client).

## 7. Ordre de construction

1. **7A** — A1 `computedDueDay` / `dueBadge` + migration ; A2 routes
   (calcul serveur, dérogation) ; A3 formulaire et liste (colonne, badge,
   tri, bandeau) ; A4 « Échéances du mois » (route, page, export, paiement).
2. **7B** — B1 cellules d'origine (lecteur typé, migration, import) ; B2
   « Rattacher les cellules d'origine » ; B3 export « Journal des achats »
   au format du fichier ; B4 « Journal détaillé » ; B5 tests d'aller-retour.
3. **7C** — C1 migration ; C2 règle de retenue + réponse obligatoire
   (réglages locaux alignés) ; C3 type de fournisseur et proposition ;
   C4 « Renseigner l'attestation » et blocage des paiements ; C5 paiements
   en devise ; C6 vue « Paiements fournisseurs ».
4. **Relecture hostile** de chaque partie (relire aussi les correctifs),
   corrections.
5. **Audit complet** (décision du propriétaire) : tous les rôles, toutes les
   pages, navigateur, performances, erreurs, cohérence des données, bases de
   sécurité ; corriger ce qui ne demande pas de décision du laboratoire.
6. **Vérification** : contrôles, `npm run build`, recette locale V25
   (synthétique + répétition avec le vrai fichier), régressions, documents
   (HANDOFF §8, TESTPLAN, DEPLOY « Lot 7 »).
7. **Production** (tag de retour, dump, migrations, déploiement), recette en
   production sur « TEST UI », puis les gestes du §9 ; PDF pour le
   laboratoire.

## 8. Interrupteurs (`src/lib/lab-proposals.ts`)

| Interrupteur | Défaut | ON | OFF |
|---|---|---|---|
| `PURCHASE_DUE_AUTO` | ON | échéance calculée en direct, dérogation explicite | le champ d'aujourd'hui (vide = délai) |
| `PURCHASE_JOURNAL_LAB_LAYOUT` | ON | « Journal des achats » au format du fichier par défaut, « Journal détaillé » à côté | l'export d'aujourd'hui par défaut |
| `WITHHOLDING_ANSWER_PER_INVOICE` | ON | règle du propriétaire (§5.2) | règle d'aujourd'hui (validité de l'attestation) |

Le type de fournisseur, la vue des paiements, les paiements en devise et la
fenêtre du mois sont des ajouts sans comportement antérieur à rétablir :
pas d'interrupteur.

## 9. Gestes du propriétaire en production (après le déploiement)

1. Vérifier les réglages de la retenue : fournisseurs soumis, base TVA,
   75 % avec attestation, 100 % sans.
2. « Rattacher les cellules d'origine » avec la copie `.xlsx` du même
   fichier : analyse, puis rattachement (attendu : les factures importées
   le 26/11 reconnues, 0 introuvable) ; second passage : 0.
3. `/magasin/fournisseurs` : passer en revue « à vérifier — factures en
   devise » et marquer les internationaux ; cocher les nationaux soumis que
   le laboratoire a nommés.
4. Renseigner l'attestation (Oui / Non) des factures à payer des
   fournisseurs soumis (le bandeau les compte).
5. Exporter « Journal des achats » de l'année et le comparer au fichier
   initial (les seuls écarts : §4.4).

## 10. Questions au laboratoire (aucune ne bloque : le défaut prudent est construit)

| # | Question | Défaut construit |
|---|---|---|
| F-1 | Le délai se compte-t-il en jours calendaires depuis la date de facture, ou parfois « fin de mois » ? | jours calendaires (= la formule du fichier) |
| F-2 | Les échéances du fichier qui diffèrent de date + délai (≈ 17 lignes) : à garder ou à aligner ? | gardées, « écart » affiché, alignement seulement par correction |
| F-3 | Les lignes du fichier non reprises (euros sans montant en DH, doublons « à trancher ») : quel taux, quelle facture garder ? | absentes de l'application et du journal, listées par l'analyse |
| F-4 | Les mots à écrire pour les factures saisies dans l'application : « ESPECE » ou « CAISSE » pour les espèces ? le code du virement à la place de « Virement » ? | tableau du §4.2 |
| F-5 | Une facture **payée en partie** : quel « Statut » dans le journal ? | vide, avec les paiements dans « Date paiement » |
| F-6 | Le journal exporté doit-il contenir les **formules** (TVA = HT × 20 %, TTC = HT + TVA, Échéance = Date + Délai) ou leurs valeurs ? | les valeurs |
| F-7 | Une attestation renseignée **après** le paiement d'une facture : recalculer la retenue ? | non (réponse gardée, retenue inchangée) |
| F-8 | L'écart de change entre la facture et le paiement en devise : à comptabiliser quelque part ? | affiché, non comptabilisé |
| F-9 | Le « prélèvement » doit-il devenir un mode de paiement à part ? | non : « Virement » + référence « Prélèvement » (comme le lot 6B) |
| F-10 | Quelles devises pour les fournisseurs internationaux (EUR, USD, autres) ? | liste ouverte de codes ISO, EUR proposé |
| F-11 | Le taux de retenue doit-il pouvoir être modifié à la main sur une facture ? | non : il découle de la réponse Oui / Non |

Ajouts du 07/12 (lot 8, `LOT8-AVANCEMENT.md` §3 C4) — points ouverts par la
fiche d'arbitrage du laboratoire du 06/12 qui ne figuraient pas encore
ci-dessus (ESPÈCE / CAISSE, statut partiel, formules, échéances, devises :
déjà F-2, F-4, F-5, F-6, F-10). Aucun montant ni nom réel ici : les lignes
concernées sont dans le fichier « Lignes non reprises » (bouton de l'analyse
de l'import, lot 8 C1), remis au laboratoire.

| # | Question | Défaut construit |
|---|---|---|
| F-12 | **Même fournisseur ?** Les deux noms de fournisseur que votre fiche d'arbitrage du 06/12 rapproche (son point « même fournisseur ? » ; noms dans la fiche, pas ici — dépôt public) : une seule société écrite de deux façons, ou deux fournisseurs ? | deux fournisseurs distincts, comme le fichier ; si c'est le même, regroupement à la main (factures réaffectées par correction, puis le doublon archivé) |
| F-13 | Les lignes **en euros sans montant en DH** : un seul taux EUR → DH pour tout le fichier, ou le taux du mois (ou du jour) de chaque facture ? | un taux par import (écran « Taux EUR → DH ») ; sans taux, les lignes restent hors de l'application, listées « Devise sans montant DH » |
| F-14 | Les **doublons à trancher** (même fournisseur, même numéro, lignes différentes) : quelle ligne garder — ou s'agit-il de factures distinctes portant le même numéro ? | aucune des lignes du groupe n'est reprise ; listées « Doublon à trancher » |
| F-15 | Les **anomalies** (HT + TVA ≠ TTC, montant manquant, date manquante) : pouvez-vous corriger ces lignes dans le fichier ? | un fichier corrigé, réimporté, ne crée que ce qui manque (les factures déjà reprises sont sautées) |
| F-16 | En attendant vos réponses, les lignes non reprises sont-elles **saisies à la main** par le magasinier, ou attend-on la réimportation ? | attendre la réimportation : une facture saisie à la main puis réimportée existerait **deux fois** (jamais les deux) |

## 11. Dépôt public

Ce document, `LOT7-AVANCEMENT.md`, le code, les tests et les fixtures ne
contiennent **aucune valeur** des fichiers du laboratoire : seulement les
en-têtes, les formats, la mise en page, les mots génériques des colonnes
« Statut » / « Mode de paiement » et des comptes. Les fichiers réels restent
dans `backups/` (ignoré) et ne sont lus qu'à l'exécution des tests locaux.
