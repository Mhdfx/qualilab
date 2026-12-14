# Lot 9 : tout ce qui ne dépend pas du laboratoire (07–08/12/2026)

> **DEPLOYED on production 14/12/2026 — `46f9ef1`** (sweep fixes + multi-casquettes), recette
> passed, hostile re-check PRÊT: §10.
>
> Tracker of lot 9. Status: ✅ done · 🟡 partial · ⛔ not fixed (reason given) · ⏳ to do.
> Rules that applied:
> - Everything in this lot ran **locally** (`qualilab_local` in the `qlab-local-db` container,
>   127.0.0.1:3317; server on http://localhost:3290). No ssh, no production access, no deploy.
> - Test data is named « TEST UI L9 … » and lives on TEST objects only.
> - No lab data in this public repo; the tests use invented data.
> - Times are the PC's clock.

## 0. Context

On **07/12 at 22:35** the owner asked to finish everything that needs **no answer from the
laboratory**: fix everything, test end to end in the browser and on the phone, then deploy and
send the documents. This file covers the code part: the sweep, the fixes, their integration and
the re-run. Deploy, PDFs and messages are separate steps (owner's request, not done here).

| Step | Workflow / place | When (PC) | Result |
|---|---|---|---|
| Shared local server for the sweep (prod build, Next 16.4.6) | `.ui-tests/l9-server.json` | 07/12 22:43–22:47 | up; `direction1` was missing locally and was created |
| Sweep: 10 parallel auditors, one per area | workflow `wf_88236033-d3c` | 07/12 22:50 → 23:33 | 10 160 checks OK / 144 KO → **55 findings** |
| Fixes: 4 builders in worktrees `qualilab-lot9-{A,B,C,D}` | branches `lot9-A` … `lot9-D` | 07/12 23:42 → 08/12 04:10 | 6 + 7 + 3 + 4 commits |
| Integration on `lot2-retour-16-10` (this file) | main checkout | 08/12 04:13 → 06:05 | 4 merges + 4 fixes, gates green, re-run below |

## 1. Sweep coverage (per area)

Profiles everywhere: desktop 1366×768, Android Pixel 7 (412×915, DPR 2.625, touch, Chrome
Android UA), « iPhone » (390×844, DPR 3, iOS 17 Safari UA). Real WebKit is not available on this
PC: the « iPhone » is the Chrome engine with iPhone metrics and user agent.

| Area | Checks OK / KO | Findings | What was covered |
|---|---|---|---|
| Accès (security, navigation, passwords, sessions) | 3 460 / 14 | 5 | 2 799-request role × route matrix (no leak), object-level checks (IDOR), two tabs, 498 page visits on 3 profiles for the 11 roles, password rules, session expiry (server and browser side) |
| Préleveur | 235 / 18 | 8 | new visit with 6 line kinds, photos (camera / gallery, 6 max, retry), draft in IndexedDB, recap, double click, offline then online, visit page, locks after reception, adverse values, permissions |
| Réception & programmation | 510 / 31 | 4 | 164 API checks (invalid inputs, races, C1 delay, non-conformity decisions, PDFs, cancel, photos, counter deposit, programme), 376 browser checks on 4 profiles |
| Paillasse (technicien) | 350 / 10 | 6 | blind bench (no client name anywhere), take / free / race, result entry formats, save / reload / back, permissions, bench sheet PDF, temperature readings |
| Validation & rapports | 200 / 5 | 5 | double signature (ADMIN too), order and roles, rejection, report PDF, sending and contamination alert, amendment, série plan, permissions |
| Commercial & portail | 332 / 4 | 4 | client pages, client API and races, rights of 10 roles, merge, report sending, portal isolation 33/33 and portal UI |
| Comptabilité (ventes) | 330 / 3 | 3 | client prices, drafts, issue, payments, credit notes, cancel, rounding, export, 199 permission checks, UI on 4 profiles |
| Magasin (achats & stock) | 204 / 7 | 3 | suppliers, invoices, retenue, payments (EUR too), imports, stock with lots and FIFO, ADMIN « Corriger », permissions, UI flows |
| Administration & qualité | 1 389 / 38 | 10 | 92 page visits on 4 devices, 713 API + 177 page permission checks, users, qualité, API fuzz, catalogue, ONSSA, journal, réglages |
| Transverse (rendu, a11y, perf, impressions) | 3 150 / 14 | 7 | 68 pages × 6 sizes = 660 loads, phone second pass, keyboard, page rights, performance, every main PDF checked (pypdf + MuPDF) |
| **Total** | **10 160 / 144** | **55** | 12 major, 38 minor, 5 cosmetic |

The KO that are not findings were checked one by one by the auditors and set aside: script
mistakes, design choices (e.g. compta1 reads `/api/series/[id]`, `roles.ts`), the « NaN »
equipment of a fuzz test (data), 429 from Better Auth's per-IP limit while ten auditors shared
127.0.0.1, timings measured under that shared load (every page under 3 s when measured alone).

## 2. Findings and their state

Commits are on `lot2-retour-16-10`. « A », « B », « C », « D » = the builder that fixed it.

### Accès (5)

| # | Sev. | Finding | State | Commit |
|---|---|---|---|---|
| 1 | major | Role changed by one arrow key on the « Rôle » list, no confirmation | ✅ the list saves nothing; « Appliquer le rôle » panel names old → new role, extra warning for Administrateur / Direction | `5192d3b` (D) |
| 2 | major | A password of 8 spaces accepted (creation, « Mon compte ») | ✅ one rule `passwordRuleError` (8 characters not counting outer spaces) for creation, reset and change | `5192d3b` (D) |
| 3 | minor | « Désactiver » acts on the first click | ✅ confirmation that names the account; confirmed → disabled, session closed, sign-in refused (checked again at integration, 6/6) | `5192d3b` (D) |
| 4 | minor | « Fermer le menu » 36×36 px on phones | ✅ 44×44 (and « Ouvrir le menu ») | `8f2a5e7` (D) |
| 5 | minor | Text-link actions 16–20 px on phones | ✅ /reception/historique (D), /recherche and /technicien (A), invoice period shortcuts (integration) | `8f2a5e7`, `3236854`, `396e2e6` |

### Préleveur (8)

| # | Sev. | Finding | State | Commit |
|---|---|---|---|---|
| 6 | major | An error on a sample scrolls to the middle of the analyses list | ✅ the faulty field gets the focus, on screen, message under it (also after a server refusal) | `60bf5d8` (A) |
| 7 | major | After reception the préleveur could still change the signed protocol photo, interlocutor, client reference, notes | ✅ 400 from the server, the visit page no longer offers them | `60bf5d8` (A) |
| 8 | minor | Unsent photo thumbnail squashed to a 15–37 px strip | ✅ 80×80 | `60bf5d8` (A) |
| 9 | minor | Long e-mail in the recap widens the phone page | ✅ wraps | `60bf5d8` (A) |
| 10 | minor | Step 1 lets through values the server refuses (« T° abc ») | ✅ step 1 runs the server's own `validateSerie` | `60bf5d8` (A) |
| 11 | minor | Draft photo removed in one tap | ✅ two taps (bin, then « Retirer ») | `60bf5d8` (A) |
| 12 | minor | Two tabs on « Nouvelle visite »: the draft silently overwritten | ✅ the stale tab writes nothing and says « Visite modifiée dans un autre onglet » | `60bf5d8` (A) |
| 13 | minor | Visit page on phone: « Mes visites » and « Protocole (PDF) » under 40 px | ✅ 44 px | `60bf5d8` (A) |

### Réception & programmation (4)

| # | Sev. | Finding | State | Commit |
|---|---|---|---|---|
| 14 | minor | Programme: a stale tab erases analyses saved in another tab | ✅ programme version checked under the row lock, stale save → 409 | `3a17c05` (A) |
| 15 | minor | Reception cards on phone: « Corriger la fiche » / « Annuler » 34×36 px, 4 px apart | ✅ 44×44, 8 px apart; back link, history and protocol links 44 px | `653b949` (A) |
| 16 | cosmetic | « Annuler l'échantillon »: the error stays after the reason changes | ✅ | `653b949` (A) |
| 17 | cosmetic | Families and criteria on phone: 36 px buttons, n / c fields 32×37 | ✅ « Désactiver / Réactiver » and form buttons, every grid field and list, back link at 44 px on phones | `841a891` (D), `396e2e6`, `fa0a2a1`, `2fe8905` |

### Paillasse (6)

| # | Sev. | Finding | State | Commit |
|---|---|---|---|---|
| 18 | major | Two tabs of the same technician: the stale tab erases a saved result | ✅ stale save → 409 « depuis un autre onglet… rien n'a été enregistré »; a sheet's own save is the basis of its next one | `3236854` (A) |
| 19 | major | A negative count (« -5 ») judged « Conforme » and submittable | ✅ unreadable, flagged on the line, save 400, submission blocked (also for a value saved before lot 9) | `3236854` (A) |
| 20 | minor | Temperature reading error shown at the top, off screen | ✅ in the card used (`InlineAlert`), scrolled into view | `3236854` (A) + `e42bd4b` (D), merged in `0753186` |
| 21 | minor | Technician touch targets under 40 px | ✅ quick entry, filter, sorting, « Tout afficher », back link, search paging at 44 px | `3236854` (A) |
| 22 | minor | Designation cut off on phones | ✅ wraps | `3236854` (A) |
| 23 | cosmetic | `/technicien/[id]` of a colleague / unknown answers 200 (soft 404) | ⛔ not fixed: this is how Next.js answers once `loading.tsx` starts streaming; the page shows « Page introuvable », is noindex and leaks nothing. Fixing it means removing the loading skeletons | — |

### Validation (5)

| # | Sev. | Finding | State | Commit |
|---|---|---|---|---|
| 24 | minor | Stale tab: « Transition impossible : « Validé » → « Validé » » and the panel keeps offering « Valider » | ✅ clear message « déjà été validé administrativement », the panel reloads on a 409 | `f029f97` (A) |
| 25 | minor | Phones: « Critère » and « Verdict » columns off-screen | ✅ criterion under the parameter, verdict on screen | `f029f97` (A) |
| 26 | minor | Phones: touch targets under 40 px (incl. « Annuler ») | ✅ 44 px | `f029f97` (A) |
| 27 | minor | Série « Valider et envoyer » runs every sample in one request (4–96 s) | ⛔ not fixed: the screen already splits the work into short requests (2 samples per request with sending, 10 without), each under the 60 s proxy limit; the slow case was the audit script posting the whole série at once | — |
| 28 | cosmetic | `/validation/<unknown id>` answers 200 (soft 404) | ⛔ not fixed: same reason as #23 | — |

### Commercial, portail, comptabilité (7)

| # | Sev. | Finding | State | Commit |
|---|---|---|---|---|
| 29 | minor | Client sheet saved in two tabs: the second erases the first | ✅ version fingerprint, 409 « modifiée entre-temps », nothing written | `a06bd88` (B) |
| 30 | minor | Portal « Mes échantillons » on phone: state and report link off-screen, link 16 px | ✅ one card per sample under md, 44 px link | `10e3063` (B) |
| 31 | minor | « N factures » counts drafts, cancelled invoices and credit notes | ✅ issued invoices only (« factures émises ») | `78a4558` (B) |
| 32 | cosmetic | Client sheet on phone: several targets under 40 px | ✅ 0 left on Android and iPhone | `4e275e9` (B) |
| 33 | major | Invoice sheet dates on the server clock (wrong day after 23:00 UTC, React #418) | ✅ lab clock (`formatDayShort`) | `5eace84` (B) |
| 34 | minor | Comptable's sample / série payloads carry rejection reason, technician, take and validation times | ✅ office view without bench / validation data | `dd62cdc` (B) |
| 35 | minor | Comptable's targets under 40 px | ✅ invoice, credit note, prices (B); period shortcuts and « Retour aux factures » (integration — B and D had each left them to the other) | `7e95950`, `396e2e6` |

### Magasin (3)

| # | Sev. | Finding | State | Commit |
|---|---|---|---|---|
| 36 | major | Stock workbook import: an entry refused for its date still lets the sheet's « Stock » set the level (counted twice) | ✅ such a row marks the article's « Stock » unreliable, no adjustment, message « Niveau de la fiche … non repris » | `5781db5` (C) |
| 37 | minor | Purchase journal import accepts an invoice dated in the future | ✅ refused (`date-futur`), also in « Lignes non reprises » | `b450233` (C) |
| 38 | minor | Achats / stock targets under 40 px | ✅ 44 px on phone (only the visually hidden file input remains; its 44 px label is what is tapped) | `2ecd7c5` (C) |

### Administration & qualité (10)

| # | Sev. | Finding | State | Commit |
|---|---|---|---|---|
| 39 | major | Journal does not say which account was created, disabled, … | ✅ identifiant shown, role change « ancien → nouveau », « Référence » finds the account | `5192d3b` (D) |
| 40 | major | One tap disables an account / grants Administrateur | ✅ (same fix as #1 and #3), plus confirmations on « Désactiver la famille » and the catalogue | `5192d3b`, `841a891` (D) |
| 41 | major | Largest family page 22.9 MB, 9–17 s | ✅ 2.0 MB, 0.2–0.7 s on the production build (full lists added when a list is used) | `841a891` (D) |
| 42 | major | Row-action errors at the top of long lists | ✅ `InlineAlert` in the row or card, scrolled into view | `5192d3b`, `e42bd4b` (D) |
| 43 | minor | Family names / units silently cut at 191 / 40 characters | ✅ refused with a message, `maxLength` on the fields | `841a891` (D) |
| 44 | minor | Long account name: generic error | ✅ « Le nom est trop long (191 caractères max). » | `5192d3b` (D) |
| 45 | minor | Criteria grid: unsaved edits lost without warning | 🟡 reload and tab close warn (`useUnsavedChanges`); an in-app link (« Familles de produits ») still leaves without asking | `841a891` (D) |
| 46 | minor | Calibration dated tomorrow accepted | ✅ compared with the lab's today, `max` on the field | `e42bd4b` (D) |
| 47 | minor | EIL « Prévue » with a verdict | ✅ verdict only with « Résultats reçus » / « Clôturée » | `e42bd4b` (D) |
| 48 | minor | Admin / qualité targets under 40 px | ✅ 44 px on phones (ONSSA « Appliquer », grid, réglages, paramètres, profils, qualité, users, catalogue, métrologie, EIL) | `841a891`, `e42bd4b` (D), `fa0a2a1` |

### Transverse (7)

| # | Sev. | Finding | State | Commit |
|---|---|---|---|---|
| 49 | minor | /admin rows not reachable by keyboard; panel ignores Échap | ✅ button on each row's code; the panel is a named dialog, takes focus, closes with Échap, gives focus back | `8f2a5e7` (D) |
| 50 | minor | /admin type filter without label, search named by its placeholder | ✅ labelled; « Rechercher… » | `8f2a5e7` (D) |
| 51 | minor | Contrast (WCAG AA) of secondary text | 🟡 `text-slate-400` now renders as slate-500 (4.76:1), sidebar small text 60 % white, « Payer » darker green, invoice banner / totals full opacity. Not changed: white subtitles on gradients (« à confirmer visuellement ») | `8f2a5e7` (D) |
| 52 | minor | Touch targets under 40 px across screens | ✅ by the four builders and the integration (see #5, #13, #15, #17, #21, #26, #32, #35, #38, #48). The sample code link on /technicien measures 54×20 but is stretched over the whole card (`after:inset-0`), so the real target is the card | several |
| 53 | minor | Phone drawer: focus does not enter it | ✅ dialog, focus inside, Tab trapped, Échap closes and returns focus, `aria-expanded` / `aria-controls` | `8f2a5e7` (D) |
| 54 | minor | Invoice sheet without h1; form jumps h1 → h3 | ✅ sr-only h1 « Facture N° … »; « Prestations » h2 | `8f2a5e7` (D) |
| 55 | minor | Heavy admin HTML documents | 🟡 /admin/onssa 2.4 MB → 0.87 MB (100 parameters at a time); /admin/parametres 2.0 → 1.5 MB (accreditation rows rendered when opened); /admin/utilisateurs (≈ 1.2 MB) not changed: it needs a search and pagination of the accounts, a design decision; paginating the parameter list changes « Tout cocher » and needs a decision too | `841a891` (D) |

**Tally: 49 fixed, 3 partly fixed (#45, #51, #55), 3 not fixed by design (#23, #27, #28).**

## 3. Integration (08/12, main checkout, branch `lot2-retour-16-10`)

- The sweep's shared server (PID 10436) was stopped first.
- **Merges** (`--no-ff`): `a914cf7` lot9-A, `84aaa22` lot9-B, `aed9b1a` lot9-C, `0753186` lot9-D.
  Conflicts only in the D merge, each resolved keeping both intents:
  - `TemperatureBoard.tsx`: A and D had both moved the error into the card → D's shared
    `InlineAlert` (scrolls into view) + A's 44 px buttons; one pair of `aria-*` kept.
  - `DueMonthView.tsx`, `PurchaseInvoicesManager.tsx` (« Payer »): D's darker green
    (`bg-emerald-700 hover:bg-emerald-800`) + C's `min-h-[44px] sm:min-h-[36px]`.
  - `reception/historique/page.tsx`: 44 px on phone, compact from `lg` (D's line).
  - Auto-merged and checked: `FactureDetail.tsx` (B's lab-clock dates + D's h1 / banner),
    `NouvelleFactureForm.tsx` (B's buttons + D's heading).
- **Gaps fixed at integration** (each builder had left them to another, none had done them):
  - `396e2e6`: export period shortcuts « Mois en cours / Mois précédent / Année en cours »,
    « Retour aux factures » on the invoice form, « File de programmation » back link,
    family « Désactiver / Réactiver » and the family form buttons → 44 px on phones.
  - `fa0a2a1`: criteria grid on phones (fields n, c, m, M, unité; germ / norm / limit-type lists;
    « Familles & critères » back link) → 44 px high; n and c columns wider. Also applies to
    /admin/types-produits/[id].
  - `2fe8905`: n and c fields at least 44 px wide on phones (they were 36 px wide inside the
    wider column); compact again from `sm`.
  - `34a55cd`: the last two 20 px links the re-run crawl found on phones — « Base clients » on
    /commercial/nouveau and « Voir la paillasse » on the /admin dashboard → 44 px on phones.
- No migration, no new environment variable in lot 9.

### Gates (HEAD `34a55cd`)

| Gate | Result |
|---|---|
| `npx prisma generate` + `prisma migrate deploy` (local DB) | OK, 61 migrations, none pending |
| `npx tsc --noEmit -p .` | 0 errors |
| `npx eslint .` | **0 problems in tracked code**. The 445 problems `eslint .` reports (14 errors, 431 warnings) are all in the git-ignored `.ui-tests/` and `backups/` folders (test scripts) |
| `npx vitest run` | **253 files, 4 444 tests passed**, 0 failed (re-run on the final HEAD). Twice, while the browser crawls ran in parallel, `report-number.race.test.ts` (60 simultaneous approvals on the local DB) hit the connection-pool timeout; without that load the full suite passes |
| `npm run build` | OK |
| `npm run scan:labo -- --range 2419a65..HEAD` | 0 lab values (571 texts, 588 numbers compared) |

## 4. Re-run on the integrated build (local, port 3290, production build)

The builders' check scripts were copied into `.ui-tests/l9-recheck-{A,B,C,D}/` (pointed at
3290); the auditors' scripts were run as they are. All logs: `.ui-tests/l9-integ-out/`.

**Builders' checks (the fixed findings):**

| Cluster | Result |
|---|---|
| A | préleveur 25/25 on Android, iPhone and desktop; visit page 6/6; locks after reception 4/4 + 5 refusals (400); programme two tabs 1/1; reception cancel 8/8; history links ≥ 44 px; results two tabs 4/4; negative reading 4/4 + legacy 1/1; temperatures 6/6 + 1/1; bench targets 6/6; queue 2/2; stale approval 3/3; validation table 6/6; validation targets 5/5 — **138/138** |
| B | two tabs: 409 « modifiée entre-temps », phone and ICE kept; recipients and site saved; portal cards 44 px with the PDF (Android, iPhone); invoice counter 29 = 29; client sheet 0 small target; invoice dates 0 error (stale tz); comptable payload without bench data (admin keeps it); compta permissions **199/199**; comptable targets: 0 left after `396e2e6` (before: period shortcuts and « Retour aux factures »); desktop / tablet 16 pages OK |
| C | stock import **45/45**; future invoice refused (`date-futur`); magasin targets 0 left (9 pages × 2 phones) and 0 in the 8 opened panels |
| D | passwords and long name: all refused (400 / 401); accounts and journal **41/41** (3 profiles); phone menu, /admin, métrologie, EIL, grid, targets **69/69**; invoice headings / sidebar / confirmations 7/7; largest family 2.0 MB in 0.4–0.7 s; confirmed deactivation really disables (new check `r-disable-confirm.mjs`) **6/6** |

**Auditors' scripts (same scripts as the sweep):**

| Script | Result | Notes |
|---|---|---|
| Security matrix `l9-acces-matrix` | 2 799 requests, **0 leak** | 2 technician refusals by design (`BLIND_BENCH_SCREENS`), 1 export at 3.8 s under load |
| `l9-adm-2-perms` | 713 API + 177 page checks, **0 leak** | |
| `l9-acces-idor`, `l9-acces-tabs`, `l9-acces-blankpwd` | as expected | portal / pre1 isolation held; tab B → /login, API 401; 8 spaces → 400 |
| Navigation `l9-acces-nav` | 11 roles × 3 profiles, 166 pages each (498 visits) | only flags: the « NaN » fuzz equipment (data) and 2 pages slow under the parallel load. Small-target counts went down on every role (iPhone admin 637 → 431, programmation 184 → 50, comptable 10 → 1, magasin 30 → 3, …); what is left is the 36–38 px admin controls the audit kept as a design choice and links stretched over cards |
| `l9-recep-api` | 141/144 | the 3 KO are the sweep's own script mistakes (compta reads the série by design, a visit prints the protocol, wrong column name) |
| `l9-recep-ui` | 316/340 | KO: the skip link « Aller au contenu », checkboxes inside full-width labels, hidden file inputs (all excluded by the audit), the tile read by the script; the families list and one family's grid → fixed in `fa0a2a1` + `2fe8905`, checked by `l9-integ-familles-targets.mjs` **4/4** (Android + iPhone, list + grid, 0 control under 40 px) |
| `l9-paillasse-api` | 228/231 | 2 script mistakes already in the sweep + « PUT -5 → 200 » now 400 (intended, #19) |
| `l9-paillasse-browser` (desktop) | 26/30 | the 4 KO are the steps that type « -5 » then expect the save to succeed — intended effect of #19 |
| `l9-valid-api` / `l9-valid-ui` | 114/115 / **83/83** | the KO: one request at 3.8 s while other suites ran |
| `l9-comm-3-api` / `l9-comm-6-ui` | 101/102 / **21/21** | KO: the script deletes a price with `?id=` instead of `?prix=` (route unchanged); comm-6 had 2 timing KO in the loaded run, 21/21 alone |
| `l9-comm-10-portal-table` | stops | it looks for the 960 px portal table on a phone; the table became cards (#30) — `l9b-2-portal` checks the new layout |
| `l9-compta-setup` + `l9-compta-api` / `l9-compta-ui` | 86/87 / **16/16** | KO E12b: inverted dates are swapped by design (`lab-day-range.ts`) |
| `l9-achats-api` / `l9-achats-ui-flows` | **66/66** / **45/45** | the first UI run failed I1 ×3 because an older regression script (V21) had left the retenue at 0 % / 75 % in the local settings; settings set back to 75 % / 100 % (as production), then 45/45 |
| `l9-adm-5-apifuzz` | 135/143 | the 8 KO are the no-op 200s on PUT lab-settings / due-delays the audit already set aside |
| `l9-adm-4c-caldate`, `l9-adm-8b-journal-users`, `l9-adm-9b-size` | as expected | tomorrow → 400; journal names the account; 2.04 MB in 222 ms |
| `l9-adm-3-users` | role / disable steps KO | the script dismisses the new confirmation, so nothing changes — that is the fix (#1, #3); the confirmed path is `r-disable-confirm` 6/6 and `r-ui1` « Appliquer saves » |
| `l9-transverse-menu-tab`, `l9-transverse-a11y` | drawer focus stays inside for every role; a11y 19/19 | |
| Transverse crawl `l9-transverse-crawl` (re-run, 11 accounts × 6 viewports: 360, 390, 412, 768, 1366, 1920; admin on the `fa0a2a1` build, the others on `2fe8905`) | 546 page loads, **0** error / non-200 / pageerror / 5xx / failed request, **0** horizontal overflow, **0** passive RSC request | Compared with the sweep (same accounts, 582 loads): inputs without a name 1 → 0, placeholder-only 1 → 0, unnamed buttons / links 7 → 5, heading problems 2 → 0, slow loads (TTFB > 1 s or load > 3 s) 11 → 4 (all under the parallel load), French typography 22 → 17, small phone targets (unique kinds) 102 → 29, then the 2 left 20 px links fixed in `34a55cd` (`l9-integ-lastlinks.mjs` **2/2**: 106×44 and 133×44 on Android). What is left: the technician queue's reference link is stretched over the whole card (the audit measures the text only), the checkboxes of /recherche inside their full-width labels, the 36–38 px admin filter chips kept by design. Contrast: every `text-slate-400` failure is gone (79 → 0); the 80 left are the white subtitles on the brand gradient (75 % / 90 % white, 3.7–4.0:1) — #51, owner's visual decision |
| `l9-preleveur-flow` (Android) | 37/38 | copy with the two-tap photo removal (#11): `l9-integ-preleveur-flow.mjs`; the KO is the sweep's known regex false negative (5.2) |

**Regression suites (earlier lots, local):** `v20-prix` 99/99 · `v21-lot3` 127/127 ·
`v22-lot4` 93/93 · `v23-lot5` 74/74 · `v24-lot6` 51/51 · `v24-lot6b` 26/27 (A5 looks for a
hand-typed invoice on the first pages of a list that now holds 4 770 invoices; the 198 typed ones
still have `importedFrom` null) · `v24-lot6c` 19/19 · `v24-refresh-back` 31/31 ·
`v25-lot7-relecture` 4/4 · `v25-lot7a` 46/46 · `v25-lot7c` 58/58 · `v26-photos` 49/49 ·
`v27-lot8-integration` 29/29. Not run: the scripts that need the laboratory's real files
(`v24-lot6-real`, `v24-lot6b-rate`, `v25-lot7b-*`) and the volume test.

**TESTPLAN §0 (regression suite before every demo)**, new script `.ui-tests/l9-testplan0.mjs`:
desktop **16/16**, Android **16/16** — admin signs in and out through the form, pre1 creates a
visit end to end (« Visite enregistrée », one série in the DB), admin opens an invoice and
downloads its PDF, login and préleveur form without horizontal overflow on the phone, no error
overlay, no pageerror, no 5xx. Run on every rebuild, last on the final build `34a55cd`: desktop
16/16, Android 16/16.

## 5. Left for the laboratory (and the owner)

Nothing in lot 9 waits for the laboratory. Still open from earlier lots (see HANDOFF « Still open »
and `RETOUR-LABO-*.md`):

- A non-conforming calibration still moves the due date and shows « OK » — the lab's rule is asked.
- The ONSSA canevas rows stay at zero until the lab validates the S22 groups.
- Stock import: an **exit** refused for its date (or an exit from a table counted in pieces) can
  still let the sheet's « Stock » apply it once more — changing it changes a lot 6 rule the lab
  validated: lab / owner decision.
- Owner decisions: /admin/utilisateurs search + pagination, paginating the parameter list
  (« Tout cocher »), the white subtitles on gradients (visual check), the 36–38 px admin controls.
- Not testable here: real Safari / WebKit, a real camera, real e-mail delivery (SIMULE).

## 6. Production data steps before deploying lot 9

The ordered procedure (with the exact SQL) is **`DEPLOY.md` « Lot 9 »** step 0; in short:

- **Negative readings** of a parameter **not** in °C now block the submission of their sample
  (since `9ca3dea` a reading in °C — `°C`, `degC`, « degré(s) Celsius » — may stay negative).
  Look for them on `Result.value` and on the per-unit readings (`ResultUnit.rawValue`).
- **EIL campaigns** with a verdict while « Prévue » or « En cours »: since `59d449e` the screen
  shows « verdict à revoir » and asks for an explicit choice (« Retirer le verdict », or status
  « Résultats reçus » / « Clôturée »); a status-only API PATCH still answers 400:
  `SELECT id, name, status, satisfactory FROM EilCampaign WHERE satisfactory IS NOT NULL AND status IN ('PREVUE','EN_COURS');`
- Passwords made only of spaces that already exist cannot be found (hashed); reset the accounts
  if in doubt.
- Behaviour changes to tell the users: two people saving the same client sheet → the second gets
  « modifiée entre-temps »; a role change and a deactivation now ask for confirmation; a sheet
  opened in two tabs refuses the stale save; after the reception the préleveur can still **add**
  a missing protocol photo, never replace or remove it.
- Global CSS: `.text-slate-400` now renders darker on every page — look at one screen after deploying.

## 7. Local state left for the reviewers (06:05, superseded by §8)

- The server of `34a55cd` on 3290 was stopped by the recheck (§8); the integration with the
  multi-casquettes branch restarts 3290 on the merged head (`.ui-tests/l9-final-server.json`).
- TEST data in `qualilab_local` only, all « TEST UI L9 … » (visits, clients, invoices, articles,
  accounts `tui-l9-*` / `testui-l9-*` left disabled or with their original role).
- `next dev` rewrites `AGENTS.md`; it was not run in the main checkout.

## 8. Hostile review and recheck (08/12 06:10 → 10:20)

Three hostile reviewers read `2419a65..34a55cd` (code, read-only probes on 3290, one refused
write on a TEST série): **correctness**, **security and roles**, **UI and phone**. **No blocking
or major finding.** 2 + 5 + 10 minor points; the recheck agent fixed them on
`lot2-retour-16-10` (8 commits, each with its tests). Its last gates run was cut by an internet
outage (~10:21); the gates were re-run at the integration with the multi-casquettes branch
(`HANDOFF.md` §8 « 2026-12-08 — lot 9 », `DEPLOY.md` « Lot 9 »).

| Review point | Fix | Commit |
|---|---|---|
| Correctness 1 — every negative reading refused, even « -17 » on a °C parameter (melting point, temperature) | units in degrees Celsius (`signedReadingUnit`) read the minus sign at save, at submission, in the interpretation and on the sheet; any other unit (count, content, °F) still refuses « -5 » | `9ca3dea` |
| Correctness 2 — after the reception nobody could add a missing protocol photo | the préleveur may **add** it while none is attached and the reception has not noted the paper protocol received; replacing / removing stays refused; journalled « ajoutée après la réception » | `8f51cde` |
| Security 2 — `SERIE_UPDATED` kept only the names of interlocutor / client reference / notes | before → after kept for the three (they are printed on the protocol) | `8f51cde` |
| Security 1 — the GESTIONNAIRE still received the bench / validation fields | `/api/samples` and `/api/series` give him the comptable's « bureau » payload (no technician, take-over, validation date, rejection reason); none of his screens read them — **owner to confirm** (reversible in `sample-select.ts` / `serie-select.ts`) | `8f51cde` |
| UI 9 — `<label>` without a control once the photo is locked | plain text | `8f51cde` |
| Correctness 3 — family name with double spaces: the grid kept asking « modifications non enregistrées » | compared as the server stores it (`productTypeName`), field reset to the stored name | `59d449e` |
| Correctness 4 — EIL campaigns with a verdict while « Prévue » / « En cours » lost it silently on save | warning in the form and the list, explicit choice « Retirer le verdict » or a status that admits a verdict; 44 px buttons on touch screens | `59d449e` |
| UI 3 — criteria grid: « Actif » / « Supprimer » 40 px, cells back to 34 px from `sm` (tablet) | 44 px up to `lg` | `59d449e` |
| Correctness 5 — lot 9 « tests » read the source text | real route tests (`src/lib/lot9-routes.test.ts`, Prisma / session / journal mocked): série PATCH (lock after reception, photo add, journal before → after), programme PUT (409 on a stale version, nothing erased), results PUT (400 on « -5 », « -17 » °C accepted, 409 other tab / colleague, no 409 on one's own save) | `0698b4b` |
| UI 1, 2, 4, 7 — 32 / 40 / 42 px targets (/admin « Ce mois-ci » rows, « Fiche client » / « Base clients » back links, portal report links, /admin/onssa lists and fields, visit / deposit chips, previous / next, « Nouveau compte », « Nouvelle campagne », « Nouvel équipement », « Protocole signé (photo) ») and the crawl's 40 px threshold | 44 px up to `lg` (1024 px) — tablet included — instead of `sm`; crawl threshold aligned on 44 | `370fb15` |
| UI 6 — « Corriger la fiche » / « Annuler » / « Réactiver » dialogs: focus outside, lost after Échap | `useModalFocus` in `Dialog` (focus inside, Tab trapped, Échap returns it) | `370fb15` |
| UI 8 — « Nouvelle visite » step 1: missing client / cadre / préleveur shown only at the page bottom | the field scrolls into view and takes focus | `370fb15` |
| UI 10 — slate-400 / 500 on slate-100 / 200 (4.35:1, 3.86:1) | slate-600 (step numbers, « Annulée », « inactif », counters) | `370fb15` |
| UI 5 — « Indénombrable » cut mid-word on 360–390 px (`wrap-anywhere`) | a soft hyphen « Indé­nombrable » (Windows Chrome has no French hyphenation dictionary); bench fields 44 px up to `lg` | `370fb15`, `dffac24` |
| Recheck crawl — inactive step label « Confirmation » 4.35:1 on the page background | slate-600 | `6a70e6e` |
| Recheck crawl at 44 px — « Déconnexion » (icon only, 42 px wide) and the invoice's « Reprendre une prestation du catalogue » (43 px) | 44 px | `06b36a8` |

**Left open (no fix, reason):** soft 404 #23 / #28 and série timing #27 (by design, §2); #45, #51,
#55 partial (owner decisions); a status-only `PATCH /api/eil/[id]` on a campaign carrying a verdict
still answers 400 (the screen explains it); two simultaneous « add the missing photo » requests of
the same préleveur could both pass the null check (last write wins, both journalled — negligible);
`.text-slate-400` outside a card is 4.35:1 on `#f1f5f9` (only the step label was moved).

**The flaky race test.** `report-number.race.test.ts` (60 simultaneous approvals on the local DB)
hit the connection-pool timeout twice while browser crawls ran in parallel. Re-run alone three
times at the integration (08/12, nothing else on the DB): **7/7, 7/7, 7/7** (≈ 6.5 s each) — green
and stable; the timeouts were load, not a defect.

## 9. Integration with the multi-casquettes system (08/12, after the outage)

Both workflows were cut by the internet outage (~10:21–11:00) during their last agent; everything
they had committed was intact. Before the merge:

- **This branch:** the recheck's docs (DEPLOY « Lot 9 », HANDOFF, §6–§8 here) completed and
  committed in `efc3469`; `report-number.race.test.ts` re-run alone 3 times, 7/7 each.
- **`lot9-roles`** (worktree `qualilab-lot9-roles`): the closing's docs (ROLES-MULTI-CASQUETTES.md
  §10 « as built », HANDOFF, DEPLOY « Lot 9 — multi-casquettes ») committed in `e85d151`. Every
  BLOCKING / MAJOR finding of its 4 testers and 2 hostile reviewers was already fixed in `0ca4285`
  (stale rows after a rollback → stamp `habilitationsRole`; journal naming the account; Technicien
  + Préleveur client search; lock + journal inside the transaction; Better Auth admin endpoints
  closed), `4acbefb` and `6f87210`; nothing open above minor.
- Leftover servers stopped: 3305 (roles build, PID 43716) and 3308 (the compat tester's reference
  copy of master in `C:\laragon\www\qualilab-l9-compat-base`, PID 44344). 3290 had already been
  stopped by the recheck.

**Merge `74e99a2`** « Lot 9 : intégration du système Multi-casquettes » (`--no-ff`). 17 files in
conflict, each resolved keeping both intents:

| File | Resolution |
|---|---|
| `sample-select.ts`, `serie-select.ts` | the selects take `via`; field view when the préleveur restricts, **office view while every admitting casquette is COMPTABLE, GESTIONNAIRE or PRELEVEUR** (`OFFICE_VIEW_ROLES`, `holdsOnly`), lab view otherwise — single roles exactly as before; 10 multi-casquette cases added to `sample-select-office.test.ts` |
| `audit-journal-filters.ts`, `admin/journal/page.tsx` | roles' « Compte : nom (identifiant) » and lookup by id / identifier / exact name + `USER_ROLES_CHANGED` / `USER_PRIVILEGES_CHANGED` lines; the sweep's before → after of a one-field change (`entryChange`: a pre-lot-9 `USER_ROLE_CHANGED`, the denomination) and `username` as last reference |
| `UsersManager.tsx` | roles' « Modifier les habilitations » editor replaces the role list (the sweep's « Appliquer le rôle » panel became an amber line before « Enregistrer » when Administrateur or Direction is newly ticked); the sweep's « Désactiver » confirmation, error shown in the account's row, name `maxLength` 191 kept |
| `api/admin/users/route.ts` | roles' creation (casquettes, disabled until written) + the sweep's name length and `passwordRuleError` |
| `DashboardShell.tsx`, `Sidebar.tsx` | the sweep's focus trap (`useModalFocus`) + roles' « Tous mes espaces » filter; close button 44 px with focus ring |
| `VisitForm.tsx`, `ClientPicker.tsx`, `preleveur/visites/[id]/page.tsx` | the sweep's `visitPayload()` and `id="visit-client"` + roles' space header and `espace="preleveur"`; paper-protocol count + photos read by `via` |
| `magasin/page.tsx`, `magasin/paiements/page.tsx`, `ClientSummary.tsx`, `commercial/[id]/page.tsx` | roles' Achats / Stock split and EXPORTS privilege + the sweep's 44 px targets up to `lg` |
| `DEPLOY.md`, `HANDOFF.md` | both entries kept; DEPLOY « Lot 9 » rewritten as **one ordered procedure** (checks, restore point `v1.14-avant-lot9` + `qualilab_avant-lot9.sql.gz`, the 2 migrations, the roles data-check SQL before / after, recette per demo account, rollback) |

Two tests adapted to the merge (no behaviour change): the lot 9 route tests' sessions carry
`roles` / `via`; the source check of `<ClientPicker … espace="preleveur">` allows the `id` prop.

### Gates (merge `74e99a2`)

| Gate | Result |
|---|---|
| `npx prisma generate` + `prisma migrate deploy` (local DB) | OK, **63 migrations**, none pending (the 2 lot 9 ones were applied by the roles build) |
| `npx tsc --noEmit -p .` | 0 errors |
| `npx eslint .` | **0 problems in tracked code** (`src`, `prisma`, `scripts`, configs); the 446 reported (15 errors, 431 warnings) are all in the git-ignored `.ui-tests/` (436) and `backups/` (10) |
| `npx vitest run` | **270 files, 4 755 tests passed**, 0 failed |
| `npm run build` | OK (next 16.4.6) |
| `npm run scan:labo -- --range 2419a65..HEAD` | 0 lab values (571 texts, 588 numbers compared) |

### Local state for the regression run and the review

- Server **running**: http://localhost:3290, production build of `74e99a2` (the docs commit after it
  changes no code), PID in `.ui-tests/l9-final-server.json` (stop: `taskkill /PID <parentCmdPid> /T /F`).
  Smoke: `/login` 200, `/api/health` ok; admin `/api/admin/users` 389 rows with `roles` and
  `createdAt`; `commercial1` `/api/samples` without `technician`, admin and `tech1` with it.
- 2 local accounts read « désynchronisé » (role COMPTABLE, rows ACHATS + MAGASINIER, disabled):
  written by the old-code server that shared this database during the roles build — expected
  locally, none on production.
- The regression run must include the interrupted Android / iPhone compat re-run:
  `l9-roles-compat-{0..6}`, plus `l9-roles-locks-*`, `l9-roles-matrix-*`, `l9-roles-mobile-*`, the
  sweep's `l9-*` scripts and TESTPLAN §0. `l9-roles-compat-*` compare with a reference master
  server on **3308** (`C:\laragon\www\qualilab-l9-compat-base`, `next start -p 3308`, see its tester
  notes) — stopped here, to be restarted for that run. Expected differences vs master now include
  the sweep's (GESTIONNAIRE without bench fields, 44 px targets, confirmations), not only the
  casquettes'.

## 10. Production deploy and recette (14/12/2026)

Production runs **`46f9ef1`** (= `origin/master` = `origin/lot2-retour-16-10`); restore tag
`v1.14-avant-lot9` on `3597b4f`; dump `/var/backups/qualilab/qualilab_avant-lot9.sql.gz`
(25 506 412 bytes, app stopped). Procedure and details: `DEPLOY.md` « Lot 9 — done on 14/12 ».
Only the demo panel was used (no password typed); no account, casquette, privilege or role was
changed; série 108/26 untouched; nothing imported.

### Journal (PC clock; the VPS clock is one hour ahead)

| Time | Step |
|---|---|
| 01:21–01:22 | Before the window: tree clean, `scan:labo` 0; production `3597b4f` clean; step 0 queries 0 / 0 / 0 / 0; 15 users |
| 01:22:53 | Tag `v1.14-avant-lot9` pushed; `master` fast-forwarded 0e495cb → 46f9ef1 and pushed |
| 01:23:15–01:29:51 | `git pull --ff-only`, `docker compose build` (exit 0) |
| 01:30:24–01:30:26 | `stop app`, dump `qualilab_avant-lot9.sql.gz` (`gzip -t` OK, « Dump completed ») |
| 01:30:43–01:31:25 | `deploy.sh` exit 0; migrate exit 0, 2 lot 9 migrations applied (63, none unfinished) |
| 01:31–01:34 | Data check all 0, `UserRole` 18; counts unchanged; health ok; demo landing + menus 11/11 |
| 01:42–01:57 | `l9-prod-compat.mjs` (accounts × 3 devices, admin editor × 3, D2 once) — 761/761 |
| 01:40–01:50 | `l9-prod-achats.mjs` run 1 (341/345, script faults) and run 2 (344/345, re-scoped OK) |
| 01:46–01:52 | `l9-prod-flows.mjs` final run (58/59, L3 = script fault) |
| 01:57–02:10 | Hostile re-check (read-only) — PRÊT |

### Results

| Recette | Desktop | Android | iPhone |
|---|---|---|---|
| Demo accounts: landing = old `ROLE_HOME`, menu = pre-deploy capture, allowed / refused pages and API, prices (`l9-prod-compat`) | 175/175 | 175/175 (+ 34/34 tech1/tech2) | 175/175 |
| « Modifier les habilitations » of valid1, opened and « Pré-cocher », never saved | 14/14 | 14/14 | 14/14 |
| D2 Technicien + Réceptionniste (one attempt) → 400, nothing written | 10/10 | — | — |
| Full chain série 111/26 on « TEST UI » (`l9-prod-flows`) | 52/53 (L3 script) | 4/4 | 2/2 |
| Achats / Stock split (`l9-prod-achats`, API + pages) | 343/344 (journal check, re-scoped OK) | 1/1 + « Échéances » probe | — |
| Hostile: demo landing + menus again | 11/11 | — | — |
| Hostile: « Mon compte » × 3 accounts, /admin/utilisateurs (0 « désynchronisé »), /admin/journal, `/api/admin/users` | 14/14 | 14/14 | 14/14 |

### Hostile re-check (14/12 01:57–02:10)

- Deployed commit = `origin/master` = `lot2-retour-16-10` HEAD = `46f9ef1`; VPS tree clean.
- Migrations: 63, none unfinished, last `20261208020000_lot9_habilitations_role`.
- Data check after the recette: all 0, `UserRole` 18, 0 roles / privileges entries; the 15 users
  (role, stamp, privileges, banned, client, `updatedAt`, casquettes) identical to the snapshot taken
  before the recette.
- Journal since the deploy: 72 entries, 01:43:31–01:51:58, every one on a « TEST
  UI » client (séries 110/26, 111/26, their samples, invoices, reports, the client sheet) or « TEST
  UI » supplier, or a journal export (no entity). 0 user updated, 0 sample / invoice / purchase
  invoice on a real client or supplier, 0 stock movement, 0 e-mail.
- Série 108/26 unchanged: 1 sample PRELEVE, not received, 0 invoice line, 3 journal entries (07/12
  03:08), 2 photos whose SHA-256 match the database and the files on disk.
- Health ok (public), app uid 997, logs since the deploy 0 error / exception / unhandled /
  « désynchronisé »; `/etc/cron.d/qualilab-backup` in place, 02:00 backup of 14/12 OK
  (`BACKUP_REMOTE` still unset — offsite skipped, as before).

### Left on production (TEST only)

- Série 110/26: 3 samples cancelled (AUTRE). Série 111/26: S3 cancelled; S1 and S2 VALIDE with
  RAP-2026-00054 / RAP-2026-00055 issued, not sent (an issued report cannot be cancelled).
- FAC-2026-0009 and FAC-2026-0010 issued then cancelled (« Recette lot 9 (TEST) »).
- Purchase invoices `TEST-UI-L9-lv781` and `TEST-UI-L9-m2gpn` cancelled; « TEST UI Fournisseur
  national » archived again.
- The recette used up two invoice numbers and two report numbers of the 2026 sequences (owner's
  decision of 26/10: counters reset before the go-live).

### Differences with the PDFs sent to the laboratory on 08/12

1. **Date:** the three PDFs announce the update « prévue aujourd'hui (08/12) »; it went live on
   14/12.
2. **« Mon compte »:** the PDFs say it shows the person's casquettes and 4 privileges. On
   production every account is exactly as migrated, so « Mon compte » still shows the old « Rôle »
   block (checked on valid1, magasin1, tech1 × 3 devices). By design (`compte-habilitations.ts`):
   the casquettes / privileges block appears once an account holds something other than a role's
   standard bundle — a single-role account with standard privileges, even one created later, keeps
   the « Rôle » block.
3. **Achats / Stock split on the server:** the Rapport §6 promised « un compte Achats n'ouvre pas
   le stock ; un compte Magasinier n'ouvre pas les fournisseurs ». Production has no Achats-only or
   Magasinier-only account (magasin1 holds both, by the migration) and none may be created or
   changed there; verified on production: every other account is refused (403 / home page); the
   single-casquette cases are covered locally on the same code (`l9-roles-*`).
4. **« Vos numéros … la numérotation continue là où elle en était »:** true of the update itself;
   the recette then used FAC-2026-0009 / 0010 and RAP-2026-00054 / 00055 on « TEST UI » data.

Not done on production: signing in as the portal account (not in the demo panel; typing a
password is not allowed) — its routes were checked signed out (401) and as admin (403).
