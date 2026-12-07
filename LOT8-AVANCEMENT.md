# Lot 8: plan for 06/12/2026 (evening)

> Tracker for today's work. Status: ⏳ to do · 🔄 in progress · ✅ done · ⛔ blocked · 🟡 waiting on lab/owner.
> Rules that apply:
> - Prod migrations are additive only.
> - On prod, tests and writes touch « TEST UI » data only.
> - Never type passwords on prod.
> - Every finished build goes to prod and is tested there.
> - No lab data in this public repo.
>
> Analysis: workflow `wf_9f609310-c96` (3 analysts + hostile reviewer, 06/12 22:54–23:03). Prod checks were read-only SELECTs.

## 0. Already done today

| # | Item | Status |
|---|---|---|
| 0.1 | Lot 7 (purchase journal and full audit) deployed (prod `fd05616`), prod recette 38/38 | ✅ |
| 0.2 | Docs commit `8a2daef` (DEPLOY, HANDOFF, LOT7-AVANCEMENT) pushed | ✅ |
| 0.3 | PDFs « Guide des rôles » and « Guide du magasinier » sent to the lab on WhatsApp (12:30) | ✅ |
| 0.4 | Proposal « Plusieurs accès par utilisateur » (14 p., option A ≈ 18 days) written; **not implemented**, as decided | ✅ |
| 0.5 | Proposal PDF sent to the lab on WhatsApp (17:45) | ✅ |
| 0.6 | WhatsApp messages from 21:10–21:20 read, both pictures analyzed, analysis done | ✅ |

## 1. What the lab sent (21:10–21:20)

| Source | Content |
|---|---|
| Picture 1 | A comparison of « FICHE_ARBITRAGES_CLIENT_2026-12-06.pdf » with our « Guide du magasinier ». It flags: the stock valuation anomaly on **BP 55mm** (≈ 4.2 M DH HT); **83 lines of the 2026 purchase journal not imported**; **Volet C ONSSA 2026** missing; points to confirm (ML BUREAU / MMD, ESPECE / CAISSE, partial status, values vs formulas, about 17 due-date gaps, currencies) |
| Picture 2 | Our préleveur form edited by the lab: in each sample line, under « Remarques / composition », a **« Photos du prélèvement 0 / 6 »** block with « Appareil photo », « Caméra en direct » and « Joindre photo » (JPEG/PNG/WebP) |
| 2 voice notes (0:31, 0:59) | Not transcribed. Owner to summarize |
| PDF « PROPOSITION_ROLES_PRIVILEGES_CLIENT_2026-12-06.pdf » (3 p., 19:57) | Not read. Waiting for the owner's OK |

## 2. Analysis results (verified)

### A. BP 55mm: the claim is **TRUE**

| Fact | Detail |
|---|---|
| Cause | **Layout error in the lab's workbook** (« Consommable labo.xlsx », sheet BP 55mm), let through by our importer. The pack size is written on the expiry header (« Exp/1400 ») and not on « Entrée ». The 4200 are **pieces** (3 cartons × 1400) and 1000 DH is the price **per carton** (prix total = 3000) |
| What the importer did | Quantity × price ≠ total and no pack size known, so the row was imported **as written, with only a warning** (one of the 14 rows flagged « à vérifier »). Result: 1000 DH / unit × 4200 = **4 200 000 DH** |
| Real value | **3 000 DH HT** (0.71 DH a dish, in line with BP 90mm at 0.74–0.84) |
| Corrected dashboard total | **60 414,80 DH HT** instead of 4 257 414,80. Without expired stock: 52 884,80 |
| Other articles | **Only BP 55mm** is affected (every sheet re-run through the real parser) |
| Expired lots | Counted in the value today. Lot 4882 **expired on 28/02/2026**, so it was probably destroyed. Expired stock after correction: 7 530 DH |
| Collateral | The stock journal and its Excel export show « Montant HT 4 200 000 » on that line. **4 exports made on 26–27/11** carry the wrong amount and must be discarded |
| Data correction | **Not possible in the app today**: no route edits an entry movement. A re-import does not fix it either (the row is skipped as already imported) |

### B. Préleveur photos: what the analysis found

| Fact | Consequence |
|---|---|
| The visit form lives in memory only (no draft) | ⚠️ On Android, opening the camera can **kill the tab** and the préleveur loses **the whole visit**. A **draft saved on the phone** (IndexedDB) is required |
| One line can create 2 samples (M + P twins) | Photos attach to the **line** (série + line number), not to a sample |
| Prod is HTTP-only, header `camera=()` | « Appareil photo » and « Joindre photo » work. **« Caméra en direct » is impossible** without HTTPS + a domain |
| A signed-protocol photo feature already exists (unused on prod) | Same access model: technicians never see it. We copy and harden it |
| nginx caps uploads at 10 MB, no other limit | Photos compressed on the phone to about 200 KB, server limit 2 MB |
| Photos stored in the DB would bloat every backup (≈ 0.7 GB/year × 30 dumps) | Storage **on disk** (Docker volume) + daily photo snapshot |
| **Off-site backup is not configured** (`BACKUP_REMOTE` empty) | Everything lives on a single server. Owner must give a destination |
| The container uid (997) is not pinned in the Dockerfile | Pin it, or the photo folder becomes unreadable after an image update |
| Blind bench | Never on `/technicien`, the bench sheet, `/recherche`, the portal or PDFs. Role tests enforce it |

### C. 2026 purchase journal / ONSSA: every claim is **TRUE**

| Claim | Verdict | Detail |
|---|---|---|
| 83 lines not imported | ✅ TRUE | 580 rows − 11 template rows − 486 imported = 83 |
| 8 EUR suppliers | ✅ TRUE | 70 rows in EUR with no DH amount (refused until an EUR rate is given) |
| 4 duplicates | ✅ TRUE | 10 rows in 4 « à trancher » groups (3 suppliers) |
| 3 anomalies | ✅ TRUE | Line 28 (HT + TVA ≠ TTC), line 450 (amount missing), line 563 (date missing) |
| Their detail is better than ours | ✅ TRUE / partial | The app shows the list only on screen, after re-uploading, **with no download** and without supplier/number for EUR rows and anomalies |
| Volet C ONSSA 2026 missing | ✅ TRUE | The ONSSA canevas (lot 6C) exists, but **on prod the ONSSA groups were never set up (S22): 0 groups, so the canevas downloads with zeros** |
| ESPECE/CAISSE, partial status, formulas, due dates, currencies, ML BUREAU/MMD | ✅ TRUE (open) | Already in our questions F-2…F-10, except **ML BUREAU / MMD**, to add |
| Leftover from the 06/12 recette | ⚠️ | 3 TEST purchase invoices + 2 TEST suppliers still on prod, to clean up |

## 3. What will be built on the owner's « start »

| # | Item | Detail | Status |
|---|---|---|---|
| **A1** | Importer guard | A row where quantity × price ≠ total and no pack size is known is **refused** (« à saisir à la main ») instead of imported. The « /1400 » hint on a header is read and flagged | ✅ deployed 07/12 (`3597b4f`), prod recette A 37/37 |
| **A2** | Outlier warning | Dashboard: « valeur à vérifier : <article> » when one article is > 50 % of the total and > 100 kDH. Manual entry: confirmation required for an abnormal amount | ✅ deployed 07/12: > 100 000 DH HT or > 20× the previous entry's amount → « Je confirme ce montant »; prod: 150 000 DH refused then confirmed, `largeAmountConfirmed` journalled |
| **A3** | Audited correction of an entry | New ADMIN action « Corriger l'entrée » (price, lot, expiry, quantity + unit), mandatory reason, stock levels recomputed, audit `STOCK_MOVEMENT_CORRECTED` | ✅ deployed 07/12; prod: magasin1 / tech1 403, admin « Corriger » ×2, levels replayed, `STOCK_MOVEMENT_CORRECTED`; **ADMIN only** since the review fix of 07/12 (the build had opened it to the magasinier too; see Journal). If the owner wants the magasinier to correct, record his decision here first |
| **A4** | « dont périmés : X DH » | Shown under the stock value. Default: still counted, displayed separately | ✅ deployed 07/12; « dont périmés » shown on /magasin to magasin1 and admin (prod, invented expired lot on the TEST article) |
| **A5** | BP 55mm data fix on prod | If destroyed: the magasinier records a SORTIE of 4200 with a note. If kept: A3 → 3 cartons of 1400 at 1000 DH | 🟡 lab |
| **B1** | Photos: server | `SampleLinePhoto` table (additive), files on disk, upload/view/delete routes, JPEG check + EXIF/GPS strip, max 6 per line, audit ADDED/VIEWED/DELETED, role matrix | ✅ deployed 07/12; migration `20261207020000_lot8_photos_prelevement` applied; prod recette B 51/51, then purged (0 rows, 0 files, sweep 0 / 0) |
| **B2** | Photos: phone | « Photos du prélèvement n / 6 » block: **Appareil photo** + **Joindre photo**, compression and rotation on the phone, **draft saved on the phone** (no loss if the camera reloads the page), upload after saving with progress + « Réessayer » | ✅ deployed 07/12; tested in phone emulation (draft restored, « Photos : 2 / 3 envoyées », « Réessayer » without duplicate); 🟡 **real Android + iPhone test by the owner** (DEPLOY « Lot 8 » 5 B) |
| **B3** | Photos: lab screens | Read-only thumbnails on the préleveur visit page, reception and validation. **Never** for technicians, the portal or PDFs | ✅ deployed 07/12 (thumbnails at reception and validation on prod; technicien and comptable 403, anonymous 401); programmation hidden behind `PROGRAMMATEUR_SEES_SAMPLE_PHOTOS` (off, Q3) |
| **B4** | Photos: infra | Docker volume + host folder, uid pinned, daily photo snapshot in the backup, DEPLOY/HANDOFF docs | ✅ deployed 07/12: `/var/lib/qualilab/photos` 997:997 2750, container uid 997; backup cron now runs as **root** (gid 997 is the host's `crontab` group — DEPLOY « Lot 8 » 2); manual backup 03:22 « photos : 0 photo(s) » |
| **B5** | « Caméra en direct » | Built behind a switch, **off**, shown as « disponible après HTTPS » | ⛔ HTTPS (switch `LIVE_CAMERA` built, off; the button shows the HTTPS hint) |
| **C1** | « Lignes non reprises » report | Excel download from the import analysis: line, supplier, number, date, amounts, category (EUR / duplicate / anomaly), reason, action. Supplier + number added to the on-screen messages | ✅ deployed 07/12; prod recette C 27/27 (invented journal: 5 rows listed, nothing written); real list in git-ignored `backups/lot8/` — 🟡 to send to the lab (DEPLOY « Lot 8 » 4.4) |
| **C2** | Volet C ONSSA | Explanatory section (what is automatic, what is manual, the 9 differences) for the lab + **S22 set up on prod** (ONSSA groups and mappings) | ✅ `ONSSA-CANEVAS.md` + S22 proposal (`fdacb4b`); 🟡 S22 apply waits for the lab's validation |
| **C3** | Clean up the 06/12 recette | Remove or exclude the 3 TEST invoices + 2 TEST suppliers | ✅ already done on 06/12 08:08 by `v25-lot7-prod`'s own clean-up (3 invoices ANNULEE, 0 payment, 2 suppliers archived; reason « TEST UI — recette V25 du lot 7 »); checked 07/12: out of every export and total |
| **Q** | Tests + review | Unit tests (roles, limits, importer, valuation), `tsc`, lint, build, hostile review of the fix commit | ✅ gates on the merged tree; hostile review done (14 findings, all real, all fixed — see Journal 07/12 01:32–01:55) |
| **D** | Deploy + prod recette | Tag + dump before, deploy, migration, recette on « TEST UI » data only (photos in mobile emulation; **real phone test by the owner**), then delete the test data | ✅ deployed 07/12 (prod `3597b4f`, tag `v1.13-avant-lot8`, dump `qualilab_avant-lot8.sql.gz`), deploy checks 16/16, recette A 37/37 · B 51/51 · C 27/27, smoke 11/11 + 38/38 + walk 11/12 (the miss is the check's own error), hostile re-check PRÊT (photo routes 20/20); 🟡 real phones (owner) |
| **E** | Docs + notification | HANDOFF, DEPLOY, this file; phone notification to the owner | ✅ DEPLOY « Lot 8 », HANDOFF and this Journal updated after the deploy (07/12); notification ✅ (07/12 03:36) |

## 4. Open questions (owner or lab)

| # | Question | Default if no answer |
|---|---|---|
| Q1 | BP 55mm lot 4882 (expired 28/02/2026): destroyed or still in stock? Is 1000 DH the price of a carton of 1400? | Nothing touched on real data until answered |
| Q2 | Should expired stock count in the stock value? | Counted, shown separately as « dont périmés » |
| Q3 | Photos: does the programmation see them? Never the portal / reports? | Programmation: no (to confirm). Portal/reports: never |
| Q4 | Photos after reception: who can add or delete them? | Préleveur until reception, then reception/admin |
| Q5 | HTTPS + domain (needed for « Caméra en direct ») | Button stays off |
| Q6 | Off-site backup destination (`BACKUP_REMOTE`) | Photos backed up on the server only, with a warning |
| Q7 | EUR rate(s) for the 70 EUR rows; choice for the 4 duplicate groups; corrected file for the 3 anomalies; ML BUREAU = MMD? | The 83 lines stay out, but the report lists them |
| Q8 | Read Achraf's PDF « PROPOSITION_ROLES_PRIVILEGES_CLIENT_2026-12-06.pdf »? What do the 2 voice notes say? | Not read |

## 4b. Timing (asked by the owner on 07/12 00:04; times taken from the session timestamps — the PC's `date`; the VPS clock reads ≈ 1 h 01 later)

| Milestone | Time | Duration since the previous milestone |
|---|---|---|
| Request « check the latest messages… photos for the préleveur » | 06/12 22:52:06 | — |
| Analysis workflow started (`wf_9f609310-c96`) | 06/12 22:54:22 | 2 min |
| Analysis finished | 06/12 ≈23:03 | ≈ 9 min |
| Owner's « start and finish » | 06/12 23:56:59 | (waiting on the owner's go) |
| Build workflow started (`wf_e9f8fdf7-b85`) | 07/12 00:00:39 | 4 min |
| Builders A, B, C committed (`854428c` 00:30, `57dfae5` 00:30 + `6041240` 00:52, `e91f0fc` / `fdacb4b` 00:24) | 07/12 00:52 | 52 min |
| Three merges committed (`40a94c7`, `7342d9e`, `cd27bf4`) | 07/12 00:54 | 2 min |
| Integration resumed after the session restart (Docker restarted: `qlab-local-db` started again) | 07/12 01:01:40 | 8 min |
| Gates green on the merged tree (tsc, eslint, vitest, build) | 07/12 01:06:58 | 5 min |
| Local e2e on the merged tree (`next dev`): V26 49/49, V27 28/28, 6 regression scripts green | 07/12 01:17:14 | 10 min |
| Same on next 16.4.6 (`npm ci --offline` worktree: gates + `next start`) | 07/12 01:21:29 | 4 min |
| Integration docs committed (this file, DEPLOY « Lot 8 », HANDOFF) | 07/12 ≈01:25 | ≈ 4 min |
| Review findings fixed (14/14), gates + local e2e green, committed | 07/12 ≈01:55 | fixes started 01:32:01, ≈ 23 min |
| Build + merge + review + fixes finished | 07/12 ≈01:55 | — |
| Production deploy done (gates from 02:12:38, `deploy.sh` exit 0 at VPS 03:21:47, checks 16/16 at VPS 03:22:33 ≈ 02:21:30 here) | 07/12 ≈02:21:30 | ≈ 26 min (deploy started 02:12:38) |
| Production recette done (C 02:24–02:31, A 02:25–02:26, B last run 02:38–02:40, post-check VPS 03:42:10 ≈ 02:41:10 here) | 07/12 ≈02:41:10 | ≈ 20 min |
| Hostile re-check done (read-only, PRÊT) | 07/12 ≈02:47 | ≈ 6 min |
| **Total from request to end / from « start » to end** (end = recette done 02:41) | — | **≈ 3 h 49 min / ≈ 2 h 44 min** |

## 5. Estimate

| Block | Build time |
|---|---|
| A (valuation: A1–A4) | ≈ 2–3 h |
| B (photos: B1–B5) | ≈ 4–5 h (the biggest block) |
| C (report + ONSSA section + cleanup) | ≈ 1–2 h |
| Review + deploy + prod recette | ≈ 1–2 h |
| **Total** | **≈ 8–12 h** after « start », run in parallel where possible |

## 6. Journal

### 07/12 00:00–00:54 — build (workflow `wf_e9f8fdf7-b85`), three builders in worktrees `qualilab-lot8-{A,B,C}`

- **A** `854428c` (branch `lot8-A`): A1 importer guard (row refused when quantity × price ≠ total and no pack size; « /N » on another header quoted), A2 « Valeur à vérifier » (> 50 % of the total and > 100 000 DH) + « Je confirme ce montant » (> 100 000 DH HT, or > 20× the **amount** of the article's previous priced entry), A3 `PATCH /api/stock/movements/[id]` « Corriger » (entries only, reason ≥ 5 chars, one transaction with the article row locked, later levels replayed, refused if a level goes negative, `STOCK_MOVEMENT_CORRECTED`), A4 « dont périmés » (`expiredStockValue`, FIFO).
- **B** `57dfae5`, `6041240` (branch `lot8-B`): table `SampleLinePhoto` (migration `20261207020000_lot8_photos_prelevement`), files under `SAMPLE_PHOTO_DIR`, routes `GET/POST /api/series/[id]/lines/[line]/photos` and `GET/DELETE /api/sample-photos/[photoId]`, JPEG check + EXIF/GPS strip, 6 per line, 2 MB, `SAMPLE_PHOTO_ADDED/VIEWED/DELETED`, phone draft in IndexedDB, thumbnails at the préleveur's visit page, reception and validation; switches `LIVE_CAMERA` and `PROGRAMMATEUR_SEES_SAMPLE_PHOTOS` off; Dockerfile uid/gid 997 pinned, compose mount, backup snapshot, `restore-photos.sh`, `sweep-sample-photos.ts`; CSP for the photo route in `next.config.ts`.
- **C** `e91f0fc`, `fdacb4b` (branch `lot8-C`): « Lignes non reprises » (`mode=analyse&format=xlsx`, `PURCHASE_IMPORT_REFUSED_EXPORTED` counts only, invoice named in every refusal message), `ONSSA-CANEVAS.md`, S22 proposal + dry-run apply script (git-ignored `backups/lot8/`), F-12 to F-16 in `RETOUR-LABO-06-12.md` §10, C3 clean-up written as a production step (no delete route).

### 07/12 00:53–01:22 — integration on `lot2-retour-16-10`

- **Merges:** `40a94c7` (A), `7342d9e` (B), `cd27bf4` (C), no fast-forward; then `fe54e4e` (timing table). Checked after the session restart: the three branch tips are ancestors of HEAD, no conflict markers, every file of each branch identical in HEAD except the three shared files, which hold **both** sides (`audit.ts`: `STOCK_MOVEMENT_CORRECTED` + the three `SAMPLE_PHOTO_*`; `audit-labels.ts`: those four + `PURCHASE_IMPORT_REFUSED_EXPORTED`; `direction-guards.test.ts`: the two photo GET routes + the A3 guard pinned `["MAGASINIER","ADMIN"]`). The builders' worktrees had no uncommitted work.
- **Local DB:** `npx prisma generate`; `prisma migrate deploy` on `qualilab_local` (127.0.0.1:3317): 61 migrations, none pending (B had applied its migration).
- **Gates, main tree (next 16.2.9 still in its `node_modules`):** `npx tsc --noEmit -p .` 0 errors · `npx eslint src` 0 · `npx vitest run` **246 files / 4 358 tests passed** · `npm run build` OK. `scan-lab-values.py --range 5ea07cb..HEAD`: 0 lab values.
- **Gates on next 16.4.6** (what the image installs; throwaway worktree, `npm ci --offline` from the npm cache, removed afterwards): tsc 0 · eslint 0 · vitest 243 files passed + 3 skipped (the lab-file tests: no `backups/` there) / 4 345 + 13 skipped · `next build` OK.
- **Local e2e, port 3245, `qualilab_local`:** on `next dev --webpack` (main tree) and again on the 16.4.6 build with `next start` (`AUTH_COOKIE_SECURE=false`):
  - `v26-photos-local` (B, from builder B's worktree) **49/49** both times;
  - `v27-lot8-integration-local` (new, A + C, invented data) **28/28** both times: 150 000 DH entry refused then confirmed (journalled), the 20× rule, « Corriger » 10 → 5 with unit « carton de 2 » (the later exit replayed 5 → 1, article at 1, note « Corrigée le … par … », `STOCK_MOVEMENT_CORRECTED`), negative replay refused, exit refused, reason < 5 refused, `tech1` 403, « dont périmés » on /magasin; « Lignes non reprises » .xlsx (4 rows + « Synthèse », every row names its invoice), nothing written, audit counts only, commit + xlsx 400, unknown format 400, `tech1` 403;
  - regressions: `v24-lot6-local` 51/51, `v25-lot7a-local` 46/46, `v25-lot7c-local` 58/58 (both servers); `v25-lot7-relecture-local` 4/4, `v25-lot7b-roundtrip-local` 19/19 (real journal: 486 attached, export = file, 0 difference), `v25-lot7b-ui-local` 24/24 (dev server).
  - No regression found; no code changed by the integration. Server stopped.
- **First run of V27 failed one check (A14)** because the test assumed the 20× rule compares unit prices; the code compares the entry's **amount** with the previous entry's amount (`largeEntry`, `stock.ts`), as builder A reported. Test fixed, not the code.
- `backups/lot8/` (C's real « Lignes non reprises » file and the S22 proposal) copied from `qualilab-lot8-C` to the main tree (git-ignored).
- **Open, for the review / owner:** see §4 Q1–Q8 and HANDOFF §8 « 2026-12-07 — lot 8 ». Not done: hostile review, production deploy, real-phone test.

### 07/12 01:32–01:55 — review findings fixed (14 findings, all verified real)

- **A3 « Corriger l'entrée » → ADMIN only** (plan §3): `requireApiRole("ADMIN")`; the « Corriger » button only for the administrator (`canCorrect` from `/magasin/stock`); guards pinned `["ADMIN"]` in `direction-guards.test.ts` and `price-access-guards.test.ts`; route tests: magasinier 403.
- **Correction journal:** `STOCK_MOVEMENT_CORRECTED` now carries `largeAmountConfirmed: true` when an unusual corrected amount was confirmed; the 20× rule applies to a correction too, against the article's latest **other** priced entry.
- **Re-import after a correction:** an article with a `STOCK_MOVEMENT_CORRECTED` row is « suivi à la main » for the stock-workbook import (`ExistingArticle.corrected`, read from the journal — no migration), with a message; no adjustment can undo the correction.
- **A1 refused row's « Stock »:** an article with a row refused for quantity × price (A1, and the pieces/packages refusal) is `levelUnreliable`: no adjustment to the sheet's « Stock », message « Niveau de la fiche … non repris ». Checked on the real workbook (pure planner, nothing written): BP 55mm empty DB → `a-creer`, 0 movement, **no adjustment**, level 0 (was an adjustment to the sheet's level); after a correction → `suivi-a-la-main`, no adjustment.
- **Photos:** `stripJpegMetadata` walks the whole file (scans included): APPn/COM between progressive scans dropped, everything after the first EOI dropped (an appended MPF image with its EXIF); `sniffJpeg` requires the structure to parse up to the first EOI. Upload **idempotent** per line (same SHA-256 → 200 with the stored photo, no file / slot / journal; checked before « line full »); slot race retried up to 6 times. Sweep: folder read before the rows, nothing younger than one hour deleted (files or rows).
- **Phone:** « Retirer de ce téléphone » always offered on a pending photo (visit page and step 3), a 4xx refusal says it will never be accepted and is not retried; IndexedDB connection dropped and retried once when it fails (`onclose`, iOS after the camera); a photo the phone cannot keep shows « Photo non conservée sur ce téléphone … »; the restore banner says « avec N photo(s) retrouvée(s) » only when some came back.
- **Ops:** `backup-db.sh` no longer stops in the photo block — a failed snapshot is journalled « echec » (exit 1) but the night's dump still goes off-site (checked in Git Bash with stubbed docker / rsync / rclone: rsync missing, rsync exit 23, success, no folder). DEPLOY: the two manual backup commands (Lot 3 and Lot 8 step 3) source `.env` like the cron line; Lot 8 wording updated (ADMIN « Corriger », re-import, backup).
- **Gates:** tsc 0 · eslint src 0 · vitest **247 files / 4 378 tests** passed · `npm run build` OK. Local e2e on `next dev --webpack -p 3245` (`qualilab_local`): `v26-photos-local` **49/49**, `v27-lot8-integration-local` **29/29** (its corrections now as `admin`, new check A12b magasinier 403); live check: the same photo posted twice → 201 then 200, same id, one row.


### 07/12 02:12–02:22 — production deploy (prod `3597b4f`)

- **Gates (PC 02:12:38–02:12:49):** `scan:labo --range 5ea07cb..HEAD` 0 lab values. VPS read only (VPS 03:14:34): prod `fd05616` clean, `docker compose exec app id` uid 997, `getent group 997` → **`crontab`** (a system group), rsync present, `BACKUP_REMOTE` unset.
- **Restore point (PC 02:13:41):** tag `v1.13-avant-lot8` on `fd05616` pushed; `master` fast-forwarded `8a2daef` → `3597b4f` and pushed; `lot2-retour-16-10` pushed. Dump `/var/backups/qualilab/qualilab_avant-lot8.sql.gz` (app stopped, VPS 03:21:28, 25 491 815 bytes, `gzip -t` OK, « Dump completed », owner qualilab).
- **Host (VPS 03:15:41):** `/var/lib/qualilab/photos` 997:997 mode 2750. Group 997 is `crontab` → `qualilab` **not** added to it; DEPLOY's alternative applied: `/etc/cron.d/qualilab-backup` runs as **root** (only the user field changed; original kept in `/root/qualilab-backup.cron.avant-lot8`).
- **Deploy:** counts before (StockItem 32, StockMovement 44, PurchaseInvoice 494, Supplier 91, Serie 106; last migration lot 7, 0 unfinished); `git pull --ff-only` → `3597b4f`; build 03:15:58–03:21:08; `deploy.sh` exit 0 (03:21:47). Checks 16/16: migrate exit 0 with `20261207020000_lot8_photos_prelevement`, health ok, app uid 997, photo folder writable (`ecriture-ok`), `/app/backup-journal` readable, logs clean, `/api/sample-photos/x` 401 with the sandbox CSP, `SampleLinePhoto` 0 rows, counts unchanged; manual backup as root (03:22) journal `ok` « photos : 0 photo(s), 4 Ko »; sweep dry run 0 / 0; public health ok.
- Not done (by design): `UPDATE Session` of « Lot 2 du 16/10 » step 2 (lot 7 did not run it either).

### 07/12 02:19–02:41 — production recette (« TEST UI » only; demo panel, no password typed)

- **A — stock, 37/37** (`v27-lot8-prod-A.mjs`, 02:25:08–02:26:29): new article « TEST UI Lot8 recette »; 150 000 DH entry refused (400 `needsConfirmation`) then confirmed (201, `largeAmountConfirmed`); exit; « Corriger » 403 for magasin1 and tech1, 400 for ADMIN without confirmation; via the screen (button for admin on entries only), two corrections, levels replayed, `STOCK_MOVEMENT_CORRECTED` ×2 (1 with `largeAmountConfirmed`); « dont périmés » and « Valeur à vérifier » (names the real BP 55mm, not the TEST article) on /magasin; article back to 0 and archived; real articles, totals and BP 55mm fingerprint unchanged.
- **B — photos, 51/51** on the 5th run (02:38:02–02:40:22): phone emulation (Edge missing → Chrome), « Caméra en direct » off with the HTTPS hint, « Appareil photo » + « Joindre photo », « Brouillon restauré », « Photos : 2 / 3 envoyées » then « Réessayer » without duplicate (resend → 200, same id), 7th photo 409; reception thumbnails, sandboxed full image, add/delete; files JPEG, uid 997, no EXIF/GPS, SHA-256 = DB; technicien 403 (photo, thumbnail, list; no trace in its pages), comptable 403, anonymous 401; validateur thumbnails. Each run purged its client « TEST UI Lot8 photos » (3 `CLIENT_CREATED`, 3 `DEMO_DATA_PURGED`, 27 photos and files removed). Runs 1–4: script errors only (run 2 crashed and left série 108/26, purged by run 3). Counters back to SERIE 107 / CONTROLE 222: the next real série is **108/26**, a number seen in the journal of the purged test séries.
- **C — « Lignes non reprises », 27/27** (2nd run, 02:25:34–02:26:07): invented 6-row journal as magasin1, « Analyser » then the Excel download (2 sheets, 11 columns, 5 rows: devise 1, doublon 2, anomalie 2; Synthèse 6 / 1 / 5); nothing written (invoices, suppliers, payments unchanged), `PURCHASE_IMPORT_REFUSED_EXPORTED` ×2 (counts only).
- **C3:** nothing to do — the 3 TEST invoices of 06/12 were already cancelled (0 payment) and the 2 TEST suppliers archived by `v25-lot7-prod`'s clean-up on 06/12 08:08.
- **Regressions:** `demo-login-all-prod` 11/11; `v25-lot7-prod` 38/38 (left 3 more cancelled TEST invoices `TEST-UI-V25-nhvh5-*`, suppliers archived again); 5-minute check: health ok, sample 107/26-1 (« TEST UI 2026-10-06 Traiteur ») walked visit → approval, report PDF 200 (192 KB, RAP-2026-00053 — a real report number used by a TEST sample, as in earlier recettes), walk 11/12 (the miss: the check looked for « 107/26-1 », which the PDF does not print); logs clean, nginx 0 × 5xx; demo panel still present (owner's decision).
- Scripts and logs (git-ignored): `.ui-tests/v27-lot8-prod-A.*`, `.ui-tests/v26-photos-prod.*`, `.ui-tests/lot8-recette-C/`.

### 07/12 02:41–02:47 — hostile re-check (read-only SELECTs + HTTP; demo panel only) — **PRÊT**

- Commit: VPS `3597b4f` (clean tree) = `origin/master` = `lot2-retour-16-10`; tag `v1.13-avant-lot8` → `fd05616` on origin. Migration `20261207020000_lot8_photos_prelevement` finished 02:21:43 UTC, not rolled back, 0 unfinished.
- **Journal of the window (from 01:00 UTC, 113 lines):** every write is on TEST objects — stock: only « TEST UI Lot8 recette »; suppliers: only the 2 « TEST UI Fournisseur … »; invoices: only `TEST-UI-V25-nhvh5-*` (plus `PURCHASE_JOURNAL_EXPORTED` ×8 and `PURCHASE_IMPORT_REFUSED_EXPORTED` ×2, entity-less exports); séries / samples: 107/26 on « TEST UI 2026-10-06 Traiteur » and the purged « TEST UI Lot8 photos » séries; clients: only « TEST UI Lot8 photos » (created and purged ×3); report: RAP-2026-00053 on the TEST sample. **No exception.**
- **Real data:** 28 real articles / 37 real movements (unchanged), 86 real suppliers, 490 real invoices (PAYEE 419, A_PAYER 71, 486 imported), 0 real row created / corrected / cancelled / paid since 01:00 UTC, 0 real client or série created, 0 real `STOCK_MOVEMENT_CORRECTED`. BP 55mm: its single entry unchanged (quantity, price, levels), never corrected.
- Totals now: StockItem 33, StockMovement 48, PurchaseInvoice 497, Supplier 91, PurchasePayment 293, Serie 107 — the differences from the deploy counts are all TEST objects.
- Photos: `SampleLinePhoto` 0 rows, 0 files in `/var/lib/qualilab/photos` (two empty folders `2026/12` left by the uploads — harmless), no « TEST UI Lot8 photos » client, sweep dry run 0 / 0 (VPS 03:46:51). Counters SERIE 107 / CONTROLE 222 = highest in use.
- TEST leftovers: « TEST UI Lot8 recette » archived at 0; the 6 TEST invoices of 06/12 and 07/12 ANNULEE with 0 payment; all 5 TEST suppliers archived. Older TEST samples from October (14 PROGRAMME among others) are unchanged pre-existing leftovers, not lot 8's.
- HTTP (`.ui-tests/lot8-verif/v29-lot8-verif-prod.mjs`, 20/20): health ok, /login 200; anonymous 401 and **tech1 / compta1 403** on `GET /api/sample-photos/x` (full and thumb), `DELETE`, `GET`/`POST /api/series/<107/26>/lines/1/photos`; recep1 404 / 200 (route live); CSP `default-src 'none'; sandbox; frame-ancestors 'none'`.
- Logs since the deploy: app 0 error / exception / EACCES / unhandled, db 0 `[ERROR]`, nginx 0 × 5xx. Backup: cron line `0 2 * * * root … backup-db.sh` in place, cron active, root reads the photo folder, rsync present, journal's last line `ok` « photos : 0 photo(s), 4 Ko (photos/2026-12-07_0322) » → tonight's 02:00 run snapshots the photos.
- **Still open:** real Android + iPhone test (owner, DEPLOY « Lot 8 » 5 B); BP 55mm (Q1) and S22 (C2) wait for the laboratory; send `lignes-non-reprises-2026-12-07.xlsx` + F-12…F-16 (4.4); `BACKUP_REMOTE` (Q6); demo panel removal (owner).

### 07/12 02:49–03:46 — lab deliverables written and sent
- 02:49–03:28: 4 PDFs + 2 xlsx written in `backups/lot8-livrables/` (git-ignored): « Réponse au 06-12 (lot 8) », « Guide photos du prélèvement », « Point d'avancement au 07-12-2026 », « Historique du projet (juin–décembre 2026) », « Lignes non reprises - Journal Achat 2026.xlsx », « Groupes ONSSA à valider.xlsx ». They include F-12…F-16.
- ≈03:08: the owner tested the photos from his phone. He used a **real client** by mistake: série 108/26 (sample 108/26-1, status PRELEVE, not received, not invoiced), with 2 photos. The cleanup (delete the 2 photos as reception, cancel the sample) **waits for the owner's OK**. Until then the line sits in the lab's reception queue.
- 03:36–03:38: all 6 files sent to the lab on WhatsApp. 03:43–03:46: one quoted reply per file listing what we expect from it. Owner notified.
- **Still open after sending:**
  - Q8: the lab's « PROPOSITION_ROLES_PRIVILEGES_CLIENT_2026-12-06.pdf » and its voice notes are still not read or answered, yet the Réponse PDF promises « une réponse séparée ».
  - Real Android + iPhone test on « TEST UI »: the Avancement PDF says « fait par nos soins ».
  - The 108/26 cleanup.
  - Lab answers: Q1–Q7, S22, the rest of §7.
  - `BACKUP_REMOTE`.
  - Demo panel removal.
- **Older defect (lot 6, logged by the re-check, not fixed):** some refused stock-import entry rows still let the sheet's « Stock » set the level: no date, unreadable date, future date, or dated before the article's last movement. Goods refused this way and then typed by hand would be counted twice. Fix in a later lot.
