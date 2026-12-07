# Volet C — Canevas ONSSA 2026

> Lot 8, C2 (`LOT8-AVANCEMENT.md` §3). Ce que l'application produit pour le
> **rapport mensuel d'activité ONSSA** au format du canevas reçu le 25/11
> (« NV CANEVAS RA LABO.xlsx », lot 6C), ce qui reste à remplir à la main, les
> écarts connus, le préalable **S22** et les questions ouvertes. Document à
> reprendre tel quel dans la réponse au laboratoire (« Volet C » de sa fiche
> d'arbitrage du 06/12). **Dépôt public : aucune donnée du laboratoire ici**
> (ni chiffre, ni nom de client, de fournisseur ou de famille propre à un
> client) — la proposition S22 nominative est un fichier hors dépôt
> (`backups/lot8/s22-proposition.md` / `.xlsx`).

## 1. Où, qui, quoi

| | |
|---|---|
| Écran | **Rapport ONSSA** (`/qualite/onssa`) : les chiffres du mois, l'aperçu des sections III, le téléchargement |
| Fichier | « Télécharger le canevas ONSSA » → `rapport-activite-onssa-AAAA-MM.xlsx` : les **7 feuilles du canevas** (mêmes noms, même ordre, mêmes en-têtes, fusions, largeurs, zones d'impression) + une 8e feuille **« Notes Qualilab »** (explications, **à ne pas envoyer**) |
| Qui | Validateur, Direction, Administrateur (garde unique ; chaque téléchargement est journalisé `ONSSA_REPORT_EXPORTED`) |
| Mois compté | par **date de réception** des échantillons (`ONSSA_COUNT_BY`) ; un échantillon reçu dans le mois mais pas encore validé n'est pas compté (l'écran le signale) |
| Ancien format | le lien « l'autre format » donne encore l'extrait de 2025 (Feuil1–3) |

## 2. Rempli automatiquement, feuille par feuille

| Feuille | Ce que l'application écrit |
|---|---|
| **P,Garde** | le nom du laboratoire et « Mois Année » ; le reste (textes fixes) comme le canevas |
| Plan, TUTORIEL | textes fixes du canevas, inchangés |
| **I-AGL** (synthèse) | nombre d'échantillons (valeurs) ; analyses, conformes et non conformes en **formules** vers « II-AT » (microbiologie alimentaire, microbiologie des eaux, chimie) ; conformes = analyses − non conformes dans les trois colonnes |
| **II-1** (cadre et origine, dans « II-AT ») | par groupe de produits : les lignes **contrôle officiel** (organisme préleveur, établissement, origine) et **autocontrôle** (origine) côte à côte, « RàS » quand il n'y a rien ; total du groupe = formule vers II-2 ; ligne « Total » |
| **II-2** (analyses par produit et paramètre, dans « II-AT ») | une ligne « Réalisées » et une ligne « NC » par **groupe de produits** × les 23 germes du canevas + « chimie alimentaires » (en-têtes et normes du canevas) ; la chimie sur sa propre ligne « Chimie alimentaire » ; totaux de ligne et de colonne sur **toutes** les colonnes. **Jamais de nom de client** (« l'identité du client n'est pas demandée ») |
| **III-1** (dans « III-AD ») | les **essais interlaboratoires (EIL)** commencés dans l'année jusqu'à la fin du mois, ou non clôturés : portée (sinon nom), organisateur, date (sinon statut), résultat (sinon statut) |
| **III-5** | les **germes sensibles** détectés dans les échantillons déclarés du mois : jour de réception, germe, famille (sinon type d'analyse), ville du site (sinon « Non précisée ») |
| **III-6-1** | les **textes réglementaires** retenus pour interpréter les échantillons déclarés, avec leur nombre |
| **III-6-3** | les **non-conformités de réception** du mois par motif, puis les rejets et destructions à la réception |

## 3. Reste à remplir à la main

| Section | Contenu attendu par le canevas | Pourquoi l'application ne le remplit pas |
|---|---|---|
| **III-2** | accréditation et audits | aucune donnée de ce type dans l'application |
| **III-3** | formations | idem |
| **III-4** | participations (réunions, groupes de travail…) | idem |
| **III-6-2** | critères d'acceptation des prélèvements | texte du laboratoire |
| **III-6-4** | réclamations | pas de module réclamations |
| **IV** — Autres informations | analyses hors portée / non accréditées | laissée vide ; un interrupteur (`ONSSA_IV_NON_ACCREDITED`, **coupé**) peut y lister les paramètres « non accrédité » — question E-7 |

Le rapport **annuel** n'est pas construit (question E-8) ; s'il est demandé :
le même classeur, les douze mois additionnés (≈ ½ journée).

## 4. Les 9 différences connues avec le canevas reçu

1. En-têtes de II-2 sans l'espace final que portent 6 cellules du canevas — mêmes mots.
2. Les lignes de II-2 sont les **groupes actifs** de l'administrateur : un ancien groupe encore actif s'imprime avant ceux du canevas (à archiver — voir S22).
3. L'ordre de II-1 suit celui de II-2 (le canevas reçu range II-1 autrement).
4. II-1 : une ligne « Total » sous le tableau (le canevas met sa somme hors tableau) ; le nombre par ligne est dans « Notes Qualilab », comme le canevas qui n'en a pas.
5. **Formules corrigées, volontairement** : totaux de ligne de II-2 sur toutes les colonnes (le canevas en oublie), seconde ligne des eaux et de la chimie titrée « NC » (le canevas : « Réalisées »), total de II-2 par somme conditionnelle, « Conformes » de I-AGL = analyses − NC dans les trois colonnes (le canevas n'enlève pas les NC de la chimie), eaux de I-AGL = lignes des eaux de II-2.
6. Positions : II-2 commence juste après II-1 (sa ligne dépend du nombre de lignes de II-1) ; III-AD rangé à la suite ; zones d'impression ajustées.
7. III-2, III-3, III-4, III-6-2, III-6-4 et IV restent à remplir (§3) ; III-1 n'a ni « Méthode utilisée » ni « Validation de la méthode » (absentes de la fiche EIL).
8. Styles simplifiés (Calibri, bordures fines, trois teintes) au lieu du mélange de polices et de bordures du canevas.
9. Une 8e feuille « Notes Qualilab », hors canevas — **à supprimer avant l'envoi**.

## 5. Préalable S22 — groupes de produits et correspondances

**Sans S22, le canevas se télécharge avec des zéros partout** : un échantillon
n'est compté que si sa **famille** (ou, à défaut, son **type d'analyse**) est
rattachée à un **groupe de produits**, et une analyse que si son **paramètre**
est rattaché à une **colonne** du canevas. En production, au 06/12 : **aucun
groupe** (`OnssaProductGroup` vide — ni les groupes du canevas ni les anciens),
donc tous les comptes valent 0.

Proposition préparée (non appliquée) : les 5 groupes du canevas, le groupe
proposé pour chaque type d'analyse et chaque famille, la colonne proposée pour
chaque paramètre — fichier hors dépôt `backups/lot8/s22-proposition.md` (et
`.xlsx`, une feuille par tableau, colonne « validation » à remplir), **à faire
valider par le laboratoire avant de la régler**.

### Chemin exact (administrateur, après validation du laboratoire)

1. Menu **Système → Correspondances ONSSA** (`/admin/onssa`).
2. Carte **« Groupes de produits »** : cliquer **« Groupes du nouveau canevas (5) »**
   (encadré bleu). Les 5 groupes sont créés dans l'ordre du canevas, journal
   `ONSSA_GROUP_CREATED`.
   ⚠️ **Ne pas cliquer « Créer la liste proposée (9 groupes) »** (encadré
   pointillé, visible tant qu'il n'y a aucun groupe) : c'est l'ancienne liste du
   lot 3E ; ses groupes s'imprimeraient dans II-2 avant ceux du canevas
   (différence 2).
3. Carte **« Types d'analyse »** : pour chaque type, choisir le groupe validé
   dans la liste déroulante (enregistré aussitôt, journal
   `ONSSA_MAPPING_UPDATED`). Surfaces, air, nettoyage, cosmétiques : laisser
   « non déclaré ».
4. Carte **« Familles de produits »** (la famille l'emporte sur son type
   d'analyse) : filtrer par **Type d'analyse**, cocher **« Sans groupe
   seulement »**, taper un mot dans **Rechercher** (par exemple « poisson »,
   « fromage », « viande ») puis **« Classer les N familles trouvées sans groupe
   dans » → choisir le groupe → « Classer »** ; finir famille par famille avec
   la liste déroulante de chaque ligne. Cocher **« Familles archivées »** quand
   la case apparaît : une famille archivée qui porte encore des échantillons est
   comptée, il faut la classer aussi.
5. Carte **« Paramètres → colonnes du canevas »** : filtre **« Avec une
   proposition »**, vérifier, puis **« Appliquer les N propositions »** ; classer
   à la main les germes sans proposition (ou les laisser « non déclaré »).
6. **Rapport ONSSA** (`/qualite/onssa`) : ouvrir le mois précédent, vérifier les
   chiffres et la liste « non déclarés » de l'écran, **télécharger le canevas**
   et l'envoyer au laboratoire pour contrôle avec les questions E-6 / E-7.
7. Plus tard, quand plus rien ne les nomme : archiver (jamais supprimer) un
   groupe devenu inutile depuis la même carte.

Si l'écran se révèle trop long (≈ 180 familles), un script hors dépôt
(`backups/lot8/s22-appliquer.mts`, **essai à blanc par défaut**) applique la
proposition validée en une transaction avec les mêmes entrées de journal ;
il ne s'exécute en écriture qu'avec `--apply --confirm-host <hôte> --actor
<admin>`.

## 6. Questions ouvertes au laboratoire

| # | Question | Défaut construit |
|---|---|---|
| **E-6** | « Origine » = domaine d'activité (Agro-alimentaire, Élevage…, comme le tutoriel) ou Local / Importé ? La chimie seulement sur sa propre ligne ? Les totaux du canevas : sur toutes les colonnes (ses formules en oublient) ? | origine vide imprimée « Agro-alimentaire » (`ONSSA_EMPTY_ORIGIN_AGRO`) ; chimie sur sa ligne (`ONSSA_CHEMISTRY_OWN_ROW`) ; totaux sur toutes les colonnes |
| **E-7** | Qui remplit les sections III et IV ? La partie IV = vos analyses hors portée / non accréditées ? | III-1, III-5, III-6-1, III-6-3 proposés par l'application (`ONSSA_SECTIONS_FROM_APP`), le reste à la main ; IV vide |
| **E-8** | Faut-il aussi le rapport **annuel** ? | non construit |
| **S22** | Validez-vous le classement proposé (groupes des types d'analyse, des familles, colonnes des paramètres) ? Les eaux de piscine / de rejet et la légionelle se déclarent-elles dans « Eaux d'élevage ou d'agro-industrie » ? Les plats composés : « Produits alimentaires et dérivés » ou le groupe de leur ingrédient principal ? | rien n'est appliqué avant votre réponse |

Les interrupteurs cités sont dans `src/lib/lab-proposals.ts` (section
« Lot 6C ») ; chacun se repasse dans l'autre sens sans migration.
