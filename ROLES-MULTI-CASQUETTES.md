# ROLES-MULTI-CASQUETTES — architecture of lot 9 « Gestion Multi-Casquettes & Privilèges »

*Design document, updated « as built » at the closing of 08/12 (branch `lot9-roles`). The design text is kept; where the build differs, **§10 « As built »** says so and wins.*
*Branch `lot9-roles`, created from `lot2-retour-16-10` @ `0e495cb`. All file:line references were re-read on that commit.*
*Sources:*
- *the lab's PDF of 06/12 (« Gestion Multi-Casquettes & Privilèges Utilisateurs », sent by Achraf);*
- *the owner's decisions of 07/12;*
- *`backups/proposition-multi-acces/{maps,proposal,critic,factcheck}.md` in the main checkout. Their line numbers come from `8a2daef`. Where `critic.md` or `factcheck.md` correct the proposal, the correction is applied here.*

---

## 0. Decisions, vocabulary, one-paragraph summary

**What « multi-casquettes » means.**
- **One person = one account.** The administrator ticks the *casquettes* (functions) that person holds, plus 4 transverse *privileges*.
- The person signs in once. They open every space of every casquette they hold, from **one merged menu**. A selector « Tous mes espaces ▾ » narrows the menu to one space.
- The server refuses the combinations the lab forbids.
- The server never lets one account sign **both** validations of the same sample.
- The server never lets an account technically validate results it entered itself.

**Decisions applied (final, owner 07/12):**

| # | Decision |
|---|---|
| D1 | Option 1: casquettes plus privileges ticked by the admin, a unified merged menu, a quick space filter, and the ISO locks. |
| D2 | **Forbidden** combinations: Technicien (Paillasse) + Réceptionniste, and Technicien (Paillasse) + Gestionnaire commercial. Refused by the server (400) and greyed in the UI. |
| D3 | « Achats Fournisseurs » and « Magasinier (Stock) » become **separate** casquettes. |
| A | From our option A of 06/12: **no technical validation of a sample whose results the same account entered.** This applies to every role, ADMIN included. |
| BC | **Backward compatibility first.** After the migration, every existing account (the 11 demo accounts and the production portal test account included) keeps exactly the screens, actions and data it has today, until an administrator changes it. |

**Vocabulary used below**

| Term | Meaning |
|---|---|
| casquette | One value of `Role` (`src/lib/roles.ts`). The existing 11 values are kept. Two are added: `ACHATS` and `QUALITE`. |
| `roles` | Every casquette an account holds (`UserRole` rows). |
| `role` | `User.role`, kept: the **principal casquette**. It is always one valid role and the value older code reads. |
| `homeRole` | « Accueil principal après connexion ». Its home page is where the account lands. |
| `via` | The casquettes through which the **current request** was admitted: `roles ∩ guard list`, optionally narrowed to one *espace*. Every access decision in a page or route reads `via`, never `role`. |
| espace | A space of the app (préleveur, réception, programmation, technicien, validation, qualité, commercial, comptabilité, achats, magasin, admin, portail). |
| privilege | `PRIX` (« Voir les prix et tarifs »), `FICHE_CLIENT` (« Créer / modifier une fiche client ou un site »), `ENVOI_RAPPORTS` (« Envoyer / renvoyer les rapports validés »), `EXPORTS` (« Exporter les journaux et récapitulatifs Excel »). |

---

## 1. Data model

### 1.1 Casquettes catalogue (lab's 5 pôles → `Role` values)

What each casquette owns comes from the guards **today**. The two new values take over screens that are bundled with another role today.

| Pôle | Casquette (lab wording) | `Role` | New? | Screens / APIs it owns (today's guard) | Espace / home |
|---|---|---|---|---|---|
| 1 | Préleveur | `PRELEVEUR` | — | `/preleveur/**` (`requireRole("PRELEVEUR")`, preleveur/layout.tsx:9) | préleveur, `/preleveur` |
| 1 | Réceptionniste | `RECEPTIONNISTE` | — | `/reception/**` (reception/layout.tsx:9) | réception, `/reception` |
| 1 | Responsable paramètres | `PROGRAMMATEUR` | — | `/programmation/**` (programmation/layout.tsx:10), product types and criteria | programmation, `/programmation` |
| 2 | Technicien (Paillasse) | `TECHNICIEN` | — | `/technicien/**` (technicien/layout.tsx:9); `results`, `submit`, `take` | technicien, `/technicien` |
| 2 | Validateur technique | `VALIDATEUR` | — | `/validation/**` (validation/layout.tsx:9); step 1 | validation, `/validation` |
| 2 | Direction | `DIRECTION` | — | Same guards as VALIDATEUR plus step 2 (`ADMINISTRATIVE_VALIDATION_ROLES`, sample-status.ts:37), corrections before send, amendments | validation, `/validation` |
| 3 | Qualité & Reporting ONSSA | **`QUALITE`** | **yes** | `/qualite/**` (métrologie, températures, EIL, rapport ONSSA 7 feuilles), `/api/equipments*`, `/api/eil*`, `GET /api/onssa/rapport`. Today these are bundled with VALIDATEUR+DIRECTION (qualite/layout.tsx:9, onssa-access.ts:13). | qualité, `/qualite` |
| 4 | Gestionnaire commercial | `GESTIONNAIRE` | — | `/commercial/**` (commercial/layout.tsx:9) | commercial, `/commercial` |
| 4 | Comptable (Ventes) | `COMPTABLE` | — | `/comptabilite/**`, `/api/invoices/**` | comptabilité, `/comptabilite` |
| 4 | Achats Fournisseurs | **`ACHATS`** | **yes (D3)** | `/magasin/fournisseurs`, `/magasin/factures` (+`echeances`), `/magasin/paiements`; `/api/suppliers/**`, `/api/purchase-invoices/**`, `/api/purchase-payments`. Today these are bundled with MAGASINIER (34 `[MAGASINIER, ADMIN]` guards). | achats, `/magasin` |
| 4 | Magasinier (Stock) | `MAGASINIER` | — | `/magasin` (stock part), `/magasin/stock` (+`journal`), `/api/stock/**` | magasin, `/magasin` |
| 5 | Administrateur système | `ADMIN` | — | `/admin/**`, and ADMIN in 238 of 245 lab guards (factcheck §6) | admin, `/admin` |
| — | Portail client | `CLIENT` | — | `/portail/**`. An exclusive account kind, never combinable. | portail, `/portail` |

**Notes on this catalogue**

- **« Correspondances ONSSA »** is one of the 3 boxes the lab mock-up draws under Pôle 3. It stays an **ADMIN** function, as today (`ONSSA_MAPPING_ROLES = ["ADMIN"]`, onssa-access.ts:15). The lab also lists it under Pôle 5. The editor shows it in the Qualité block as read-only text: « géré par l'Administrateur système ». Open question Q3, §9.
- **DIRECTION keeps today's meaning:** every right of VALIDATEUR plus step 2 (roles.ts:16-18; `TECHNICAL_VALIDATION_ROLES` sample-status.ts:30 keeps DIRECTION).
  - When Direction is ticked, the editor shows « Validateur technique » ticked and disabled, with « inclus dans Direction ».
  - The lab's example « Direction / Suppléant = Direction + Validateur + … » therefore yields the same rights.
  - Whether a Direction-only account should lose step 1 is open question Q1, §9. Today's answer (12/10) is that it keeps it.
- **`/api/regulations` GET** (regulations/route.ts:14, `[VALIDATEUR, DIRECTION, ADMIN]`) is not a quality screen. It stays unchanged.
- **Temperatures:** `/api/temperatures` (temperatures/route.ts:15,35) keeps TECHNICIEN, because the bench enters temperatures. Its other entries become `[QUALITE, ADMIN, TECHNICIEN]`.

### 1.2 Storage

```prisma
/// Lot 9 — one row per casquette an account holds (ROLES-MULTI-CASQUETTES.md §1).
/// Source of truth for the guards. `User.role` stays the principal casquette.
model UserRole {
  id          String   @id @default(cuid())
  userId      String
  user        User     @relation("UserRoles", fields: [userId], references: [id], onDelete: Cascade)
  role        String   @db.VarChar(32)   // a value of ROLES (src/lib/roles.ts)
  grantedAt   DateTime @default(now())
  grantedById String?
  grantedBy   User?    @relation("UserRoleGrantedBy", fields: [grantedById], references: [id], onDelete: SetNull)

  @@unique([userId, role])
  @@index([role])
}

model User {
  // … unchanged fields …
  role      String  @default("PRELEVEUR")   // KEPT: principal casquette, always ONE valid role (§1.3)
  /// « Accueil principal après connexion »: one of the account's casquettes; null = `role`.
  homeRole  String? @db.VarChar(32)
  /// The 4 transverse privileges (lab PDF 06/12). null = the standard of the
  /// casquettes (`standardPrivileges`), true/false = set by the administrator.
  /// Declared as Better Auth additional fields (input:false), so they travel
  /// with the session read: no extra query.
  privPrices        Boolean?
  privClientRecords Boolean?
  privReportSend    Boolean?
  privExports       Boolean?
  /// As built (§10.1): the `role` the UserRole rows were written for. The rows
  /// apply only while it equals `role`; set by `writeHabilitations` only.
  habilitationsRole String? @db.VarChar(32)
  roleGrants        UserRole[] @relation("UserRoles")
  grantedRoles      UserRole[] @relation("UserRoleGrantedBy")
}

model AuditLog {
  // … unchanged …
  /// Lot 9 — the actor's casquettes when the entry was written (« A,B »),
  /// null on entries written before lot 9 and on system entries.
  actorRoles String? @db.VarChar(191)
}
```

Prisma `enum Role` (schema.prisma:10-22) gains `ACHATS` and `QUALITE`. That enum is used by no column, so this produces no SQL. roles.ts:5-6 asks to keep the enum in sync with `ROLES`.

**Why this shape**

- **Join table, not a comma string in `User.role`.**
  - `getSession` returns null when `!isRole(user.role)` (auth.ts:63). A value `"A,B"` would make the account unusable.
  - It would also break rollback (DEPLOY.md:100-108: rollback is safe only while « no row holds a value the previous code does not know »).
  - With a table, the database enforces integrity (`@@unique`). « Who holds X » is an indexed query (`UserRole_role_idx`). The grant date and the granting admin feed a future habilitation matrix (critic §11).
- **Privileges as 4 nullable columns, not a table.**
  - There are exactly 4 privileges, and they are read on almost every page.
  - As Better Auth additional fields they come with the session read, like `mustChangePassword` (auth-server.ts:80-85).
  - Only `UserRole` costs one extra indexed query per request (§2.1). The perf lot of 23/11 makes this worth it.
- **`homeRole` is separate from `role`** so that `role` can always stay a **pre-lot-9** value when the account holds one (§1.3, rollback).

### 1.3 Invariants (checked on every write by `writeHabilitations`, CORE)

1. **At least one casquette.** Every value is in `ROLES`, with no duplicates (`@@unique`).
2. **Portal is exclusive.** `CLIENT ∈ roles ⇒ roles = [CLIENT]` and `User.role = "CLIENT"`. `User.clientId` is set **only** when `roles = [CLIENT]` (today's `userClientRefusal`, portal-access.ts:68-87, extended to sets).
3. **D2:** never `TECHNICIEN` together with `RECEPTIONNISTE`, and never `TECHNICIEN` together with `GESTIONNAIRE`.
4. **`homeRole ∈ roles`**, or null.
5. **`User.role = principalRoleFor(roles, homeRole)`:**
   - `homeRole`, if it is a pre-lot-9 value;
   - otherwise the first pre-lot-9 casquette of `roles` in `ROLES` order;
   - otherwise (the account holds only `ACHATS` and/or `QUALITE`) `homeRole ?? roles[0]`.
   - So `User.role` holds a new value only for an account with **no** pre-lot-9 casquette.
6. **At least one active account holds ADMIN** after the write (§4 d).

### 1.4 Migration (hand-written, additive)

Folder: `prisma/migrations/20261208010000_lot9_casquettes/migration.sql`.
- Generate the DDL with `prisma migrate diff --from-migrations … --to-schema-datamodel …`.
- Append the data fill by hand.
- Apply it locally with `prisma migrate deploy`, against `127.0.0.1:3317/qualilab_local`, credentials from `.env`, host, port and database overridden in the command environment only.
- Never run it against production in this lot.

```sql
-- Lot 9 — casquettes multiples (ROLES-MULTI-CASQUETTES.md). Additive only:
-- one new table, new nullable columns; User.role is never rewritten, so the
-- previous version still reads every row.
CREATE TABLE `UserRole` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `role` VARCHAR(32) NOT NULL,
  `grantedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `grantedById` VARCHAR(191) NULL,
  UNIQUE INDEX `UserRole_userId_role_key`(`userId`, `role`),
  INDEX `UserRole_role_idx`(`role`),
  INDEX `UserRole_grantedById_idx`(`grantedById`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
ALTER TABLE `UserRole` ADD CONSTRAINT `UserRole_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `UserRole` ADD CONSTRAINT `UserRole_grantedById_fkey` FOREIGN KEY (`grantedById`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `User` ADD COLUMN `homeRole` VARCHAR(32) NULL,
  ADD COLUMN `privPrices` BOOLEAN NULL, ADD COLUMN `privClientRecords` BOOLEAN NULL,
  ADD COLUMN `privReportSend` BOOLEAN NULL, ADD COLUMN `privExports` BOOLEAN NULL;
ALTER TABLE `AuditLog` ADD COLUMN `actorRoles` VARCHAR(191) NULL;

-- Data: every account keeps EXACTLY today's accesses (§1.5 table).
INSERT INTO `UserRole` (`id`, `userId`, `role`)
  SELECT UUID(), `id`, `role` FROM `User`
  WHERE `role` IN ('PRELEVEUR','RECEPTIONNISTE','PROGRAMMATEUR','TECHNICIEN','VALIDATEUR',
                   'DIRECTION','GESTIONNAIRE','COMPTABLE','ADMIN','CLIENT','MAGASINIER');
-- D3: today's magasinier also keeps the supplier side.
INSERT INTO `UserRole` (`id`, `userId`, `role`) SELECT UUID(), `id`, 'ACHATS'  FROM `User` WHERE `role` = 'MAGASINIER';
-- Pôle 3: today's validateur and Direction also keep /qualite.
INSERT INTO `UserRole` (`id`, `userId`, `role`) SELECT UUID(), `id`, 'QUALITE' FROM `User` WHERE `role` IN ('VALIDATEUR','DIRECTION');
-- Privileges = what the role allows today (price-access.ts:27, quick-client.ts:44 +
-- clients/[id]/route.ts:80, report-actions.ts:35, the export guards of §3.2).
UPDATE `User` SET
  `privPrices`        = (`role` IN ('COMPTABLE','ADMIN','DIRECTION','GESTIONNAIRE')),
  `privClientRecords` = (`role` IN ('PRELEVEUR','RECEPTIONNISTE','GESTIONNAIRE','ADMIN')),
  `privReportSend`    = (`role` IN ('VALIDATEUR','DIRECTION','ADMIN','GESTIONNAIRE')),
  `privExports`       = (`role` IN ('RECEPTIONNISTE','PROGRAMMATEUR','VALIDATEUR','DIRECTION',
                                    'GESTIONNAIRE','COMPTABLE','MAGASINIER','ADMIN'));
```

`homeRole` stays NULL for everyone, so every account lands on `ROLE_HOME[User.role]` exactly as today.

### 1.5 Per legacy role: casquettes and privileges after migration (= today)

`LEGACY_CASQUETTES` in roles.ts encodes the same bundles. The migration and the read-time fallback (§2.1) both use it.

| `User.role` today | `UserRole` rows | PRIX | FICHE_CLIENT | ENVOI_RAPPORTS | EXPORTS | Evidence for « today » |
|---|---|---|---|---|---|---|
| PRELEVEUR | PRELEVEUR | – | ✓ | – | – | client create: quick-client.ts:41-44 |
| RECEPTIONNISTE | RECEPTIONNISTE | – (keeps the counter advance through the casquette, price-access.ts:30) | ✓ | – | ✓ | samples/export/route.ts:22, recap:33 |
| PROGRAMMATEUR | PROGRAMMATEUR | – | – | – | ✓ | same export guards |
| TECHNICIEN | TECHNICIEN | – | – | – | – | recherche/page.tsx:87 `canExport = role !== "TECHNICIEN"` |
| VALIDATEUR | VALIDATEUR, QUALITE | – | – | ✓ | ✓ | SEND_REPORT_ROLES report-actions.ts:24 |
| DIRECTION | DIRECTION, QUALITE | ✓ | – | ✓ | ✓ | BILLING_ROLES price-access.ts:27 |
| GESTIONNAIRE | GESTIONNAIRE | ✓ | ✓ | ✓ (no effect while `COMMERCIAL_RESENDS_REPORTS = false`, lab-proposals.ts:88) | ✓ | clients/[id]/route.ts:80; RESEND_REPORT_ROLES report-actions.ts:35 |
| COMPTABLE | COMPTABLE | ✓ | – | – | ✓ | invoices/export/route.ts:40 |
| MAGASINIER | MAGASINIER, ACHATS | – | – | – | ✓ | stock/journal/export:30, purchase-invoices/export:55 |
| ADMIN | ADMIN | ✓ | ✓ | ✓ | ✓ | ADMIN in every list |
| CLIENT | CLIENT | – | – | – | – | portal has its own routes |

### 1.6 Read fallback and rollback (as built: with the stamp `habilitationsRole`)

- **The stamp.** `User.habilitationsRole` is written by `writeHabilitations` (and the seed) with the principal it just wrote in `User.role`. The second migration (`20261208020000_lot9_habilitations_role`) stamps every account whose `role` is among its rows. The reading rule, `readCasquettes(role, habilitationsRole, rowRoles)` in `src/lib/casquettes.ts`:

  | Rows | Stamp | Read as | Privileges / accueil |
  |---|---|---|---|
  | none | – | `LEGACY_CASQUETTES[role]` | standard, accueil of `role` |
  | some | `= role`, and `role` ∈ rows | **the rows** (`rowsInForce`) | the 4 columns, `homeRole` |
  | some | `≠ role` (or null) | `LEGACY_CASQUETTES[role]` — *stale* | standard, accueil of `role` |
  | some | `= role`, but `role` ∉ rows | **refused** (no session) | – |

- **Why a stamp and not a heuristic.** The previous version, during a rollback window, can change `User.role` and never touches the rows. Only the stamp tells « rows written for this role » from « rows left over from another role ». Example from the compat tester: a Magasinier (rows MAGASINIER + ACHATS) made COMPTABLE by the old code must become a Comptable, and keep **no** stock or supplier access. With the stamp it reads `[COMPTABLE]`; without it, the old rows would have won.
- **Stale accounts are flagged.** `getSession` logs once per account (`warnStaleOnce`), and the users list shows a « désynchronisé » badge. An administrator re-saves the habilitations to rewrite the rows (the PATCH and PUT routes treat a stale account as a role change).
- **Fallback (no rows).** An account created by the previous code during a rollback, or by a script that writes `User` only, reads its role's legacy bundle. It never gets more than that role had before lot 9.
- **Rollback to the previous version.** The old code ignores the table and the new columns. Then:
  - Every account with a pre-lot-9 casquette keeps exactly its principal role.
  - Multi-casquette people lose their other casquettes until the redeploy. They must be told. No second account may be created in the meantime, because that would bring back the two-signature loophole.
  - Accounts whose principal is `ACHATS` or `QUALITE` fail **closed** (`isRole` rejects the value, the account is sent to `/login`).
  - **Role changes made by the old code are honoured after the redeploy**: the stamp no longer matches, so the account reads its new role's legacy bundle (table above), never the former role's rows.
  - An account the administrator **narrowed** (a Magasinier without Achats, a Direction without PRIX…) gets its role's whole bundle back under the old code: an over-grant for the window.
  - The rollback is **safe without notice only while no account holds more than one casquette, nor less than its role's bundle** (DEPLOY.md « Lot 9 »: the SQL data check in step 3, the rollback in step 5).

---

## 2. Session and guards

### 2.1 `SessionUser` and `getSession` (src/lib/auth.ts:22-78)

```ts
export type SessionUser = {
  id: string; sessionId: string; username: string; name: string;
  role: Role;                      // principal (User.role) — display & legacy only
  roles: readonly Role[];          // every casquette (UserRole rows, else LEGACY_CASQUETTES[role])
  via: readonly Role[];            // casquettes admitting THIS request (= roles outside a guard)
  homeRole: Role;                  // User.homeRole ?? role
  privileges: ReadonlySet<Privilege>; // effectivePrivileges(roles, columns)
  mustChangePassword: boolean;
};
```

**What `getSession` does after lot 9**
- **Keep:** `isRole(user.role)` (auth.ts:63), the ban check (auth.ts:66) and React `cache` (auth.ts:52).
- **Add:** a single `prisma.userRole.findMany({ where: { userId }, select: { role: true } })`.
  - It is indexed by `@@unique([userId, role])`, and React `cache` reads it once per render.
  - Unknown values are dropped (`isRole`).
  - A portal account whose rows are not exactly `[CLIENT]` gets `null` (fail closed).
- **Read** `homeRole` and the 4 `priv*` columns from `session.user`. They are declared in `auth-server.ts` `user.additionalFields` (next to `mustChangePassword`, auth-server.ts:80-85) with `input: false`, so no Better Auth endpoint can write them.
- **Better Auth's admin plugin** (auth-server.ts:180-183) is untouched.
  - `createUser` keeps receiving **one** role string, the principal (`api/admin/users/route.ts:128-145`).
  - Never pass an array. It would store `"A,B"` (factcheck §11).

### 2.2 Guards over the set (auth.ts:129-154, roles.ts:156-158)

```ts
// roles.ts
export function roleAllowed(roles: RoleSet, allowed: readonly Role[]): boolean {
  const list = allowed.length > 0 ? allowed : LAB_ROLES;
  return rolesOf(roles).some((r) => list.includes(r));      // ANY casquette
}
// auth.ts — guardPage / guardApi
if (!roleAllowed(session.roles, allowed)) …                   // same redirects / 403 as today
return { ...session, via: narrowToEspace(admittedBy(session.roles, allowed), await declaredEspace()) };
```

**What stays the same**
- `requireRole(...allowed)`, `requireApiRole(...allowed)` and `passwordChangeGuards` keep their **variadic signature**.
- So the 245 call sites (factcheck §5) and the 12 `*-guards.test.ts` files that regex-parse `require(Api)?Role\(([^)]*)\)` stay valid.
- An empty list still means LAB_ROLES, never CLIENT.
- `ACHATS` and `QUALITE` are LAB roles.

**Behaviour after lot 9**
- **`admittedBy`** = `roles ∩ (allowed.length ? allowed : LAB_ROLES)`.
- **`declaredEspace()`** reads the header `x-qualilab-espace`, or `?espace=` for plain links such as the bench sheet.
  - `narrowToEspace(via, e)` returns `via ∩ ESPACE_CASQUETTES[e]` **if that is not empty**, otherwise `via` unchanged.
  - **It can only narrow, never widen.** A client that forges or omits the header gets, at most, what its casquettes already admit on that route.
- **Wrong-space page:** redirect to `landingPath(session)`, which is `ROLE_HOME[homeRole]` (password-change.ts:70-71 rewritten).
- **« Mon compte »** names its roles one by one: compte/layout.tsx:12, compte/page.tsx:23, api/compte/mot-de-passe/route.ts:21. **CORE adds `ACHATS` and `QUALITE` to these 3 lists.**
  - Without that, an ACHATS-only account that must change its password would loop between pages.
  - `password-change-guards.test.ts` pins these lists, so it is updated.
- **`requirePortalPage` / `requirePortalApi`** (portal-server.ts:58-80) are unchanged. `portalAccess` (portal-access.ts:51) keeps reading `User.role === "CLIENT"`, which invariant 2 guarantees.

### 2.3 The four rule kinds (the core of the migration)

| Kind | Rule over the set | Used for |
|---|---|---|
| **Grant** (a casquette opens something) | `holdsAny(via, LIST)`. Implemented as the OR of the single-role rule over `via`. | Every `*_ROLES` list, `canTransition`, `correctionRights`, `signsTechnically`… |
| **Restriction** (a casquette narrows what is seen or done: TECHNICIEN, PRELEVEUR, counter roles) | `holdsOnly(via, RESTRICTED)` = `via` non-empty **and every** element is restricted. One casquette in `via` that lifts it lifts it. | `benchHidesClient`, `benchWhereFor`, préleveur own-series rules, `sampleSelectFor`, counter-mode client creation |
| **Bench** (the paillasse) | On bench routes the guard's `via` is narrowed to the espace `technicien` **by the server**. So TECHNICIEN ∈ `via` ⇒ `via = [TECHNICIEN]` ⇒ every technician restriction applies, whatever else the account holds (the most restrictive rule). | `/technicien/**`, `PUT/POST …/results`, `…/results/submit`, `…/take` (3 methods) |
| **Person** | By user id, never by role. | ISO locks (§4), « mes échantillons », author of results, own série |

**Bench detail**
- **Server-declared bench routes** call `benchActor(session)` right after the guard.
- **Bench screens:** a pure ADMIN keeps today's unrestricted bench (`via = [ADMIN]`).
- **TECHNICIEN + ADMIN** works at the bench **as a technician**: blind, own samples, may take.
  - The administrator's bench supervision (free a colleague's sample, release typed results — bench-access.ts:355,372) is not offered to that account.
  - The editor shows this as a **warning**.

**Shared routes and pages.** Here `via` is the union over the admitted casquettes.
- TECHNICIEN + VALIDATEUR on `/recherche` (recherche/layout.tsx:6): `via = [TECHNICIEN, VALIDATEUR]`, so the page is **not** blind. That person already reads those names as validator.
- TECHNICIEN + PRELEVEUR on `/recherche`: `via = [TECHNICIEN]`, because PRELEVEUR is not admitted there, so the page is blind.
- This is how « on the BENCH screens the payload stays blind always; elsewhere the other casquette's screens show names as today » is enforced.

### 2.4 CORE helper module `src/lib/capacity.ts` (pure, vitest-friendly)

```ts
export type RoleSet = Role | readonly Role[];
export function rolesOf(x: RoleSet): readonly Role[];
export function holdsAny(x: RoleSet, list: readonly Role[]): boolean;
export function holdsOnly(x: RoleSet, restricted: readonly Role[]): boolean;
export type Actor = { id: string; via: readonly Role[] };          // what helpers taking `{id, role}` take now
export type Espace = "preleveur"|"reception"|"programmation"|"technicien"|"validation"|"qualite"
                  |"commercial"|"comptabilite"|"achats"|"magasin"|"admin"|"portail";
export const ESPACE_HEADER = "x-qualilab-espace";
export const ESPACE_CASQUETTES: Record<Espace, readonly Role[]>;   // validation = [VALIDATEUR, DIRECTION] …
export function narrowToEspace(via: readonly Role[], espace: Espace | null): readonly Role[];
export function benchActor<T extends Actor>(session: T): T;          // narrowToEspace(via, "technicien")
export function espaceInit(espace: Espace, init?: RequestInit): RequestInit; // client fetch helper
```

**Signature changes**
- Every lib helper that takes `role: Role` is changed to take `role: RoleSet` (or `Actor` in place of `{id; role: Role}`).
- Its body becomes `holdsAny` or `holdsOnly` according to §2.3.
- A single `Role` still type-checks, so the existing unit tests that call `seesBilling("COMPTABLE")`, `canTransition(…, "DIRECTION")` and so on run unchanged. That is the backward-compatibility proof at unit level.

### 2.5 Every decision read, migrated (fresh grep on `0e495cb`, tests excluded)

The grep used: `\.role\b|role ===|role !==|roleAllowed|isPortalRole|ROLE_HOME|getDashboardPath` plus helpers with a `role` parameter. Legend: **G** = grant (`holdsAny(via)`), **R** = restriction (`holdsOnly(via)`), **B** = bench (`benchActor`), **P** = privilege (§3), **D** = display only (allow-listed), **Q** = query on the user table.

**Auth, landing, idle**

| file:line | Today | After |
|---|---|---|
| auth.ts:63,73 | `isRole(user.role)`, `role: user.role` | Kept (principal), plus `roles` / `homeRole` / `privileges` (§2.1) |
| auth.ts:132-133, 150 | `roleAllowed(session.role, …)`, `accountPath(session.role)` | `roleAllowed(session.roles, …)` and `via`; `accountPath(session.roles)` (portal iff `[CLIENT]`) |
| password-change.ts:61-71 | `accountPath(role)`, `landingPath` via `getDashboardPath(role)` | `landingPath(account)` = `ROLE_HOME[account.homeRole]` |
| password-change-server.ts:131 | `getDashboardPath(session.role)` | `landingPath(session)` |
| technicien/[id]/page.tsx:181 | `redirect(getDashboardPath(session.role))` | `redirect(landingPath(session))` |
| app/page.tsx:13, login/page.tsx:30 | `landingPath(session)` | Unchanged call; new meaning (homeRole) |
| idle-policy.ts:43-45 | `idleTimeoutFor(role)`: null for PRELEVEUR | `idleTimeoutFor(roles)`: null **only if `holdsOnly(roles, [PRELEVEUR])`**, so the shortest bound wins. Mitigation: visits are kept as local drafts (visit-draft-store.ts, lot 8). Open question Q2 (critic §10). |
| session-idle.ts:75-98 | `serverIdleLimitFor(role)` | `serverIdleLimitFor(roles)`, same rule |
| session-idle-server.ts:32,84 | Reads `found.user.role` | Reads `role`. **Only if it is PRELEVEUR** does it query `UserRole` for that user (invariant 5 ⇒ any other principal already means a bounded account). Cost: one indexed query, préleveur sessions only. |
| DashboardShell.tsx:73,76 | `role === PORTAL_ROLE`, `idleTimeoutFor(role)` | Takes `roles` (CORE changes the prop type; S2 owns the file afterwards) |

**Bench (TECHNICIEN restrictions), bench-access.ts and its callers**

| file:line | Today | After |
|---|---|---|
| bench-access.ts:122-124 `colleaguesListed(role)` | `role === TECHNICIEN && !hidden` | **R** `holdsOnly(via,[TECHNICIEN]) && !hidden` |
| bench-access.ts:167-172 `benchWhereFor({id,role})` | Scope when TECHNICIEN | **R** on `Actor` |
| bench-access.ts:180-182 `benchHidesClient(role)` | `enabled && role === TECHNICIEN` | **R** `enabled && holdsOnly(via,[TECHNICIEN])` (switch `BLIND_BENCH_SCREENS` stays authoritative) |
| bench-access.ts:195-218 `benchSearchScope`, :220 `benchQueueWhereFor`, :228-232 `takenByOthersWhere` | `role === TECHNICIEN` | **R** on `Actor` |
| bench-access.ts:351-356 `adminReleasesTypedSample`, :367-381 `untakeRefusal` | `role === ADMIN` bypass | **G** `holdsAny(via,[ADMIN])`. On bench routes `via` is narrowed, so TECHNICIEN+ADMIN has no bypass there (§2.3). |
| take-over.ts:67 | `session.role !== TECHNICIEN` ⇒ 403 | **G** `holdsAny(via,[TECHNICIEN])` |
| sample-access.ts:67 | TECHNICIEN and `isHeldByOther` | **R** |
| circuit-views.ts:100 `benchViewWhere(view, session)` | `{id, role}` | `Actor` |
| technicien/page.tsx:155,157,180 | `isTechnician`, `benchHidesClient`, `colleaguesListed` | **B** `const bench = benchActor(session)`, then R on `bench.via` |
| technicien/[id]/page.tsx:61,66,175,184,253,258,573 | metadata `roleAllowed`, colleague hidden, isTechnician, blind, admin release, `role === ADMIN` | :61 `roleAllowed(session.roles, …)`; others **B** |
| api/samples/[id]/results/route.ts:220,409,457,476,479 | `session.role === TECHNICIEN && !canEnterParameter…`; `canTransition(…, role)` | **B** `benchActor`, then `holdsOnly(bench.via,[TECHNICIEN])`; `canTransition(…, bench.via)` |
| …/results/submit/route.ts:78,84,152 | Same | **B** |
| …/take/route.ts:80,124 (`requireApiRole("TECHNICIEN")`), :224 `byAdmin` | TECHNICIEN only; `role === ADMIN` | Guard unchanged (any casquette = TECHNICIEN); :224 **B** + `holdsAny(bench.via,[ADMIN])` |
| api/bench-sheet/route.ts:38 | `isTechnician` | **R** on `via` (narrowed by `?espace=technicien`, which the bench's print link adds) |
| api/samples/route.ts:51,55,56,64,75 | blind; préleveur blind search; own samples; bench scope; select | :51,64 **R** TECHNICIEN; :55-56 **R** PRELEVEUR (`holdsOnly(via,[PRELEVEUR])`); :75 `sampleSelectFor(via)` |
| api/clients/route.ts:161 | `benchHidesClient` ⇒ 403 for a technician | **R** (TECHNICIEN+VALIDATEUR gets the list) |
| api/recherche/sites/route.ts:30 | Same | **R** |
| recherche/page.tsx:49 | blind | **R** |
| recherche/page.tsx:87 | `canExport = role !== TECHNICIEN` | **R** for the TECHNICIEN part **AND P** `EXPORTS` (S3) |
| DirectionStats.tsx:357 (+ query :108-113) | `account.role !== TECHNICIEN` ⇒ « n'est plus technicien » | **Q**: select `roleGrants`; `!holdsAny(rolesOfAccount, [TECHNICIEN])` |
| technician-load.ts:91 `leavesBench(before, after)` | `before.role === TECHNICIEN && after.role !== TECHNICIEN` | Takes `{roles, banned}`: « had TECHNICIEN and no longer has it ». Callers: admin users routes (S1). |
| api/admin/users/[id]/route.ts:221 | `benchQueueWhereFor({ id, role: "TECHNICIEN" })` | `benchQueueWhereFor({ id, via: ["TECHNICIEN"] })` |

**Préleveur restrictions.** The préleveur screens send `x-qualilab-espace: preleveur` (CORE edits `VisitForm.tsx:625`, `VisitDetail.tsx:265` and the photo uploads), so a PRELEVEUR+RECEPTIONNISTE account keeps préleveur rules there.

| file:line | Today | After |
|---|---|---|
| api/series/route.ts:79 | `mine = … \|\| role === PRELEVEUR` | **R** |
| api/series/route.ts:99, 293 | `serieSelectFor(session.role)` | `serieSelectFor(via)`: reduced select iff `holdsOnly(via,[PRELEVEUR])` |
| api/series/route.ts:157 | Kind forced to VISITE for PRELEVEUR | **R** |
| api/series/route.ts:283 | `createSerie(…, {id, role})` | `createSerie(…, actor)` |
| serie-sampler.ts:35 | `actor.role === PRELEVEUR` ⇒ sampler = self | **R** on `actor.via` |
| serie-create.ts:209-215 | `preleveur.role !== "PRELEVEUR"` ⇒ refused | **Q** `holdsRoleWhere("PRELEVEUR")` (rows, or legacy role when there are no rows). PRELEVEUR+RECEPTIONNISTE naming themselves becomes valid: they *are* a sampler. |
| api/preleveurs/route.ts:15 | `where: { role: "PRELEVEUR", … }` | **Q** `where: { ...holdsRoleWhere("PRELEVEUR"), banned: { not: true } }` |
| api/series/[id]/route.ts:42,46,51,99,152,160,224,241,252 | photo, select, own série, `byPreleveur`, received lock | **R** PRELEVEUR on `via`; `canSeeProtocolPhoto(via)` **G** |
| api/series/[id]/document/route.ts:142 | Own VISITE only | **R** |
| api/series/[id]/document/route.ts:223-224 | `seesAdvance(role)` | **P** (S3); CORE: `seesAdvance(via)` |
| protocol-photo-access.ts:37,49-55 | `canSeeProtocolPhoto(role)`, PRELEVEUR own | **G** / **R** on `Actor` |
| sample-photos.ts:48,60-65,81-95,101 | View, edit, PRELEVEUR own / locked | **G** / **R** on `Actor` (switch `PROGRAMMATEUR_SEES_SAMPLE_PHOTOS` unchanged) |
| sample-photos-server.ts:24 + preleveur/visites/[id]/page.tsx:30, reception/series/[id]/page.tsx:67, programmation/[id]/page.tsx:138, validation/[id]/page.tsx:272 | `seriePhotosFor(session.role, …)` | `seriePhotosFor(session.via, …)` |
| sample-select.ts:106-107 | `role === PRELEVEUR ? FIELD : LAB` | `sampleSelectFor(via)`: **R** (most restrictive only when *every* admitted casquette is PRELEVEUR; union otherwise). On bench routes the payload is `SAMPLE_BENCH_SELECT` whenever blind (api/samples/route.ts:75). |
| serie-select.ts:125-126 | Same | Same |
| dashboard-first-page.ts:60 | `serieSelectFor(session.role)` | `serieSelectFor(session.via)` |

**Circuit grants**

| file:line | Today | After |
|---|---|---|
| sample-status.ts:58-64 `signsTechnically/Administratively(role)` | List includes | **G** |
| sample-status.ts:174-198 `canTransition(from,to,role)` (`transition.roles.includes(role)` :189) | One role | **G** over `RoleSet`. Callers: cancel/route.ts:64, programme/route.ts:199, reactivate/route.ts:39, release/route.ts:161, results/route.ts:409, submit:84, validation/route.ts:112-117, series/[id]/reception/route.ts:173, report-dispatch.ts:944,1091 — all pass `via` |
| sample-status.ts:245-262 `canValidateTechnically` | role + status | **G** + **ISO lock (b)** (§4) |
| sample-status.ts:294-323 `canApprove` | role + id | **G** + id (unchanged) + **ISO lock (a)** hardening (§4) |
| sample-status.ts:360-374 `validationControls(state, role, signer)` | role | **G**; adds `ownResults` (§4) |
| sample-verbs.ts:51-59 `correctionRights` (if/else ADMIN → PROGRAMMATEUR → identification) | Priority chain | **G**: OR of each casquette's rights, field by field |
| sample-verbs.ts:77-87 `correctionRefusal` | :84 `role === PROGRAMMATEUR` message | **G**; message: `holdsAny(via,[PROGRAMMATEUR])` |
| sample-verbs.ts:139 `opensValidationPage`, :156-163 `sampleLinkFor` | Priority validation > programme > réception | **G**, same priority over the set |
| sample-verbs.ts:171-179 `verbsFor` (:178 `role === ADMIN`) | | **G** |
| api/samples/[id]/intake/route.ts:118,120,162 | `correctionRights/Refusal(session.role, …)` | `via` |
| api/samples/[id]/intake/route.ts:318, programme/route.ts:70,312 | `billingAnswer` / `seesBilling(session.role)` | **P** (S3); CORE: `via` |
| release-rules.ts:48-57 (:50 ADMIN, :51 RECEPTIONNISTE) + release/route.ts:65, reception/page.tsx:123 | | **G** |
| client-consultation.ts:211-212 + consultation/route.ts:58 | `CONSULTATION_EDIT_ROLES.includes(role)` | **G** |
| report-amendment.ts:43,66,384 `reopensReports(role)` + report-dispatch.ts:901-1161 (`actor.role` :923,929,944,1016,1081,1086,1091,1161) | | **G**; audit metadata keeps `role` (= first element of `via ∩ REPORT_REOPEN_ROLES`, the capacity acted in) and adds `roles: via` |
| reopen/route.ts:44, correct/route.ts:39 | `{ id, role: session.role }` | `Actor` |
| validation-server.ts:71 `Signer = {id; role}`, :147, :222, :227 | | `Signer = Actor`, plus ISO locks (§4) |
| serie-validation.ts:72-83 `serieActionRefusal(action, role)`, :100-117 `serieStepRefusal`, :262-300 plan, :382-397 counts | | **G** + ISO locks; series validation route :46,76 passes `via` |
| report-actions.ts:38,52-63,73,88-98,192-193 | `sendsReports`, `reportSendRefusal` (:58 `role !== GESTIONNAIRE`), `canReadReports`, `canResendReport` (:97), `canEditConclusion` (:193 ADMIN) | **G** over `via` in CORE; **P** `ENVOI_RAPPORTS` added by S3 |
| samples/[id]/report/send/route.ts:26,31; samples/recap/route.ts:39 `canReadReports` | | **G** (+**P** in S3) |
| validation/[id]/page.tsx:67,225,302,506,584 | metadata, `canResendReport`, `validationControls`, `heldInvoiceFor`, `role === ADMIN` journal link | `via` (and `roleAllowed(session.roles…)` at :67) |
| programmation/[id]/page.tsx:61,118,146,176 | metadata, `seesBilling`, `heldInvoiceFor`, `verbsFor` | Same pattern |
| reception/series/[id]/page.tsx:89,93 | `invoiceReadIds`, `withVerbFacts(…, role)` | `via` (reception-verbs.ts:33-74 take `RoleSet`) |
| programme-sheet-logic.ts:1095-1129 | `correctionRights(role, …)` | `RoleSet` |
| Components with a `role: Role` prop: SampleVerbs.tsx:85,91; ValidationPanel.tsx:51,225; ReportActions.tsx:47,60-68; ProgrammeSheet.tsx:145,272,536-538; SerieReceptionForm.tsx:391,754,855,1273,1395 | Decisions in the client | Prop `roles: readonly Role[]` (fed by `session.via`); ProgrammeSheet.tsx:272 `seesBilling(role)` becomes a server-computed `seesPrices` boolean (S3) |

**Clients, commercial, prices (grants; privileges added by S3)**

| file:line | Today | After |
|---|---|---|
| api/clients/route.ts:172,222,385 `clientForRole` | billing roles | **P** `PRIX` (S3); CORE: `via` |
| api/clients/route.ts:261,266 `clientCreationInput(body, role)`, `isCounterCreator(role)` | Counter mode | **R** `holdsOnly(via, COUNTER_CREATOR_ROLES)`: REC+GES creates with full rights |
| quick-client.ts:80-88 `creationOrigin` (:87 REC ⇒ DEPOT, :88 PRE ⇒ VISITE), :127, :170 | | Default origin only when `via` is wholly réception or wholly préleveur; else what the request declares |
| api/clients/route.ts:364, attach-as-site/route.ts:267,273, merge/route.ts:378, cancel/route.ts:123 | Audit metadata `role: session.role` | `role` (acting casquette) + `roles: via` |
| api/clients/[id]/sites/route.ts:36 | `role === GESTIONNAIRE \|\| ADMIN` ⇒ inactive sites listed | **G** `holdsAny(via, SITE_KEEPER_ROLES)` |
| api/clients/[id]/sites/route.ts:40,101 `siteForRole`; :72 `createdSiteActive(role)` (site-creation.ts:18) | | **P** / **G** |
| commercial/page.tsx:68; commercial/[id]/page.tsx:95,462,534,595,606,648,652 | `role === ADMIN` links, `canManageLegacyLinks`, `canMergeClients`, `canAttachAsSite` | **G** over `via` (client-actions-logic.ts:27-33, legacy-history-links.ts:12) |
| price-access.ts:33-82 `seesBilling/seesAdvance/heldInvoiceFor/billingAnswer/clientForRole/siteForRole(role: unknown)` | `BILLING_ROLES` / `ADVANCE_ROLES` | CORE: `RoleSet` union (= today). S3: `seesBilling(viewer)` = `PRIX ∈ privileges && !benchBlind`; `seesAdvance` = `seesBilling \|\| holdsAny(via,[RECEPTIONNISTE])` |

**ADMIN-only widenings (grant, `holdsAny(via,[ADMIN])`)**
- api/profiles/route.ts:31
- api/regulations/route.ts:16
- api/product-types/route.ts:33 (`roleAllowed(session.via, [PROGRAMMATEUR, ADMIN])`)
- magasin/page.tsx:105, magasin/stock/page.tsx:41, magasin/reglages/page.tsx:27
- programmation/familles/[id]/page.tsx:27
- qualite/onssa/page.tsx:69
- compte/page.tsx:60

**Portal and user administration (S1 owns the edit)**
- portal-access.ts:51 (`portalAccess`) stays on `User.role`.
- portal-access.ts:68-87 `userClientRefusal(role, …)` becomes `(roles, …)`.
- portal-access.ts:103-111 `portalScopeChanged` and :185-191 `accountChangeClosesSessions`: « was / is portal » means `roles` is `[CLIENT]`.
- api/admin/users/route.ts:98,142,166 and api/admin/users/[id]/route.ts:96,116-158,219-239 are rewritten (§5).
- admin/journal/page.tsx:146-147 (`isPortalRole(user.role)`) is unchanged, by invariant 2.
- admin/journal/page.tsx:267 shows `actorRoles` (S1).
- clients/[id]/merge/route.ts:277 (`role: PORTAL_ROLE` count) is unchanged, by invariant 2.
- prisma/disable-demo-accounts.ts:29-31 (`role: "ADMIN"` count) becomes `holdsRoleWhere("ADMIN")`.

**Display only (D). Allow-listed in the pinning test below.**
- compte/page.tsx:35,54,81 show the list of casquettes (S2).
- DemoAccounts.tsx:88.
- UsersManager.tsx:61,222-230,300 (S1 rewrites them).
- `roleLabelFor` (nav-for-role.ts:65).
- document-html.ts:231,291 are CSS class names, not role reads.

**Navigation (S2):** nav-for-role.ts:35-67 and the 13 layouts' `RoleShell role={session.role}`. See §6.

**Pinning test (CORE): `src/lib/role-reads.test.ts`**
- It scans `src/**/*.ts(x)` (tests and `src/generated` excluded) for `\.role\b` and `role ===`/`!==`, using the same technique as `direction-guards.test.ts`.
- It fails on any occurrence not in an allow-list (display sites, `getSession`, `portalAccess`, the invariant-backed `CLIENT` reads).
- After CORE, **any new decision on `session.role` fails the build of the tests.**

**Guard tests that assert source text change spelling only.** CORE updates them, with no behaviour change:
- `roleAllowed\(session\.role,` regexes in direction-, portal-, price-access-, programmation- and technician-guards.test.ts;
- `benchHidesClient(session.role)` patterns in client-consultation-edit, client-creation-guards, client-merge-guards, legacy-history-guards, page-weight and reception-outcome tests.

---

## 3. Privileges

### 3.1 Model (`src/lib/privileges.ts`, CORE)

```ts
export const PRIVILEGES = ["PRIX", "FICHE_CLIENT", "ENVOI_RAPPORTS", "EXPORTS"] as const;
export type Privilege = (typeof PRIVILEGES)[number];
export const PRIVILEGE_LABELS: Record<Privilege, string>; // lab wording
export const PRIVILEGE_COLUMNS = { PRIX: "privPrices", FICHE_CLIENT: "privClientRecords",
                                   ENVOI_RAPPORTS: "privReportSend", EXPORTS: "privExports" } as const;
export function standardPrivileges(roles: readonly Role[]): Set<Privilege>; // « Pré-cocher les droits standards »
export function forcedPrivileges(roles: readonly Role[]): Set<Privilege>;   // cannot be unticked
export function effectivePrivileges(roles, columns): Set<Privilege>;        // column ?? standard, ∪ forced, CLIENT ⇒ ∅
export function hasPrivilege(viewer: { privileges: ReadonlySet<Privilege> }, p: Privilege): boolean;
```

**Standard and forced privileges per casquette**

The standard is the union over the ticked casquettes. It is exactly today's behaviour (§1.5).

| Casquette | PRIX | FICHE_CLIENT | ENVOI_RAPPORTS | EXPORTS |
|---|---|---|---|---|
| PRELEVEUR | – | ✓ | – | – |
| RECEPTIONNISTE | – | ✓ | – | ✓ |
| PROGRAMMATEUR | – | – | – | ✓ |
| TECHNICIEN | – (no effect: bench is blind) | – | – | – |
| VALIDATEUR | – | – | ✓ | ✓ |
| DIRECTION | ✓ | – | ✓ | ✓ |
| QUALITE | – | – | – | – |
| GESTIONNAIRE | **forced** ✓ (the commercial space shows tariffs) | ✓ | ✓ (no effect while the switch is off) | ✓ |
| COMPTABLE | **forced** ✓ (invoices are prices) | – | – | ✓ |
| ACHATS | – | – | – | ✓ |
| MAGASINIER | – | – | – | ✓ |
| ADMIN | **forced** all four | | | |
| CLIENT | none (not applicable; the boxes are hidden) | | | |

**Meaning of a privilege**
- A privilege is **person-level**. It applies on every screen the person reaches through a casquette. A privilege never opens a screen by itself: the casquette opens the screen, the privilege decides the figures and actions on it.
- The editor **greys** a privilege when no ticked casquette has a screen where it applies. Example: PRIX for a Technicien-only account: « sans effet : la paillasse est aveugle ».

### 3.2 Where each privilege is enforced (server first; the UI only hides what the server refuses). Owner: S3.

**`PRIX`**
- `price-access.ts:33-82`: every consumer already goes through `seesBilling` / `seesAdvance` / `heldInvoiceFor` / `billingAnswer` / `clientForRole` / `siteForRole`, which now take the viewer `{via, privileges}`.
- Call sites: programme/route.ts:70,312; intake/route.ts:318; series/[id]/document/route.ts:223-224; clients/route.ts:172,222,385; clients/[id]/sites/route.ts:40,101; programmation/[id]/page.tsx:118,146; validation/[id]/page.tsx:506; reception/series/[id]/page.tsx:89,93 (reception-verbs.ts:74); ProgrammeSheet.tsx:272 (a server-computed boolean).
- Bench routes never carry prices, whatever the privilege (`SAMPLE_BENCH_SELECT`).
- `price-access-guards.test.ts` (« every page/route that reads a price either admits billing roles only or strips through the helpers ») keeps its logic.
  - Its notion of « billing role » becomes « holds PRIX by force »: COMPTABLE, GESTIONNAIRE, ADMIN for the billing spaces.
  - DIRECTION's screens are circuit screens and already go through the helpers.

**`FICHE_CLIENT`**
- Required, in addition to the guard, by:
  - `POST /api/clients` (clients/route.ts:251);
  - `PATCH /api/clients/[id]` (:80);
  - `POST /api/clients/[id]/sites` (sites/route.ts:48);
  - `PATCH …/sites/[siteId]` (:32);
  - `POST …/attach-as-site` (:206);
  - `POST …/merge` (:331);
  - `PUT …/billed-for` (:59).
- A refusal is 403 « Votre profil n'est pas autorisé à créer ou modifier une fiche client. »
- UI: the « + Nouveau client » and « + Nouveau site » of the visit and of the deposit, plus « Nouveau / Modifier / Fusionner / Rattacher » in `/commercial`, are hidden without it.

**`ENVOI_RAPPORTS`**
- Required by:
  - `POST /api/samples/[id]/report/send` (report/send/route.ts:22-31);
  - `POST /api/series/[id]/reports/send` (:25) and its plan (`GET …/reports` :20);
  - « Valider et envoyer » (`approvalDispatch` → `plan.sendReport` in samples/[id]/validation and series/[id]/validation/route.ts:80-93). Without the privilege, only « Valider » is possible, never a refusal of the signature.
  - `serieActionRefusal("send")` (serie-validation.ts:79-81).
- `COMMERCIAL_RESENDS_REPORTS` **stays authoritative**: a GESTIONNAIRE resends only when the switch is on **and** the privilege is held (report-actions.ts:58,97).

**`EXPORTS`**
- Required by:
  - `GET /api/samples/export` (:22) and `/api/samples/recap` (:33);
  - `GET /api/invoices/export` (:40);
  - `GET /api/purchase-invoices/export` (:55);
  - `GET /api/purchase-invoices/echeances?format=xlsx` (:39);
  - `GET /api/purchase-payments?format=xlsx` (:39);
  - `GET /api/stock/journal/export` (:30).
- **Not** gated by EXPORTS:
  - the official ONSSA export (`/api/onssa/rapport`, it *is* the Qualité casquette);
  - the admin backups CSV (`/api/admin/backups/journal`, an ADMIN tool).
- UI: the export buttons. On recherche/page.tsx:87, `canExport` = `!holdsOnly(via,[TECHNICIEN]) && hasPrivilege(EXPORTS)`.

### 3.3 Interplay with the lab-proposals switches (src/lib/lab-proposals.ts)

Effective right = **switch AND casquette AND privilege**. A switch encodes a lab decision and is never overridden by a tick box.

| Switch | Effect |
|---|---|
| `BLIND_BENCH_SCREENS` (:41) | Still gates the blind bench. |
| `COLLEAGUE_SAMPLES_HIDDEN` (:448) | Still gates the colleagues' samples. |
| `COMMERCIAL_RESENDS_REPORTS` (:88) | Still gates the gestionnaire's resend. When off, the editor shows the ENVOI box of a gestionnaire-only account as « sans effet (décision du 04/11) ». |
| `PROGRAMMATEUR_SEES_SAMPLE_PHOTOS` (:687), `SERIES_VALIDATION` (:70), `TAKE_OVER_COLLEAGUE` (:56) | Unchanged. |

---

## 4. ISO/IEC 17025 locks (server-side)

**(a) One account never signs both validations of the same sample (every role, ADMIN included).**
- Already true by id:
  - `canApprove` (sample-status.ts:315, `sample.validatedById === approverId` ⇒ refused);
  - `amendmentIssueRefusal` (:284);
  - `validationControls` (:365);
  - series: `serieStepRefusal` → `canApprove(…, signer.id)` (serie-validation.ts:111).
- **Hardening (CORE):** add `NOT: { validatedById: session.id }` to the atomic claim of `approveSample` (validation-server.ts:234-241, `updateMany where`). Then a race, or a future caller that skips `canApprove`, cannot write `approvedById === validatedById`.
- Tests (CORE) use one account holding **VALIDATEUR + DIRECTION**, and another holding **DIRECTION + ADMIN**. For each, they check:
  - per-sample step 1 then step 2 ⇒ 409 with the existing message;
  - series « Valider la série » then « Approuver » ⇒ every line skipped with the same reason;
  - after reopen/amend, a new cycle by the same pair ⇒ refused;
  - the UI hides « Valider » (`approvalLockedToOther`).

**(b) No technical validation of a sample whose results the same account entered (all roles, ADMIN included).**
- **Definition of « entered », from the data.** The account is an author of sample S if **any** of these hold:
  1. `Result.enteredById = account` for a Result of S (schema.prisma:787; written only when the reading changed, result-author.ts:149-154, results/route.ts:551-556);
  2. an `AuditLog` row `RESULTS_SAVED` on S whose `actorId = account` and `metadata.changed` is non-empty, **or** whose `metadata.replaced` names the account. This keeps the original typist after a retype (results/route.ts:626-643);
  3. an `AuditLog` row `RESULTS_SUBMITTED` on S by the account (submit/route.ts:209-222).
- **Merely holding the sample is not entering it.** `Sample.technicianId` is a holder, not an author.
- **Server loader (CORE):** `resultAuthorIds(sampleIds): Promise<Map<string, Set<string>>>` in `src/lib/result-authors-server.ts`. It runs 2 indexed queries: Result by `sampleId` (`@@index([sampleId])`), and AuditLog by `(entity, entityId)` (`@@index([entity, entityId])`).
- **Pure rule:**
  ```ts
  canValidateTechnically(sample: { status; validatedById; resultAuthorIds: readonly string[] }, roles: RoleSet, signerId: string)
  // … existing checks, then:
  if (sample.resultAuthorIds.includes(signerId)) return { ok: false, error: OWN_RESULTS_MESSAGE, forbidden: true };
  // OWN_RESULTS_MESSAGE = « Vous avez saisi des résultats de cet échantillon : sa validation technique revient à un autre validateur. »
  ```
  The route answers 409, as a state of that sample (not of the role).
- **Applied at:**
  - `validateTechnically` (validation-server.ts:147);
  - `serieStepRefusal` / `serieValidationPlan` / `serieBatchCounts` (serie-validation.ts:100-117, 262-300, 382-397). The series loaders fetch the authors for all lines in one call.
  - `validationControls` gains `ownResults: boolean`, and the panel says why « Valider techniquement » is absent.
  - The validation queue badge.
- **Behaviour changes, flagged:**
  - ADMIN, who can enter results today (results/route.ts:131), can no longer technically validate those samples.
  - At go-live the rule also applies to samples already at `RESULTATS_SAISIS` (critic §8 d).
  - No bypass. If no other validator is available, the sample waits. Open question Q4.
  - `sample-status.test.ts` cases that validate with an ADMIN who typed results are adapted, and say so.

**(c) Forbidden combinations (S1 enforces, CORE provides the pure rule).**
- `combinationRefusal(roles): string | null` lives in `src/lib/casquettes.ts`. It returns, in order:
  1. empty ⇒ « Cochez au moins une casquette. »
  2. CLIENT with any other ⇒ « Un compte Portail client ne peut détenir aucune autre casquette. »
  3. TECHNICIEN + RECEPTIONNISTE ⇒ « Technicien (paillasse) et Réceptionniste ne peuvent pas être cumulés : la paillasse reste aveugle (décision du 07/12). »
  4. TECHNICIEN + GESTIONNAIRE ⇒ same wording with « Gestionnaire commercial ».
- It is enforced at **save time**: create, edit, and the legacy `role` path. A refusal is a **400** with that message.
- In the editor, the forbidden box is **greyed** as soon as its partner is ticked, with the reason as a tooltip and visible text on the phone.
- `combinationWarnings(roles): string[]` covers allowed but sensitive combinations:
  - TECHNICIEN + PROGRAMMATEUR / VALIDATEUR / DIRECTION / COMPTABLE / PRELEVEUR / QUALITE: « la paillasse reste aveugle, mais la personne voit les clients sur ses autres écrans » (factcheck §1);
  - TECHNICIEN + ADMIN: no bench supervision (§2.3);
  - PRELEVEUR + any other: sign-out after 30 min (§2.5 idle).
  - Warnings never block.

**(d) At least one casquette; the last active administrator.**
- `writeHabilitations` refuses an empty set (invariant 1).
- **Self-lock kept:** an administrator never edits their own casquettes, privileges or accueil (`SELF_LOCKED_FIELDS`, document-name.ts:115-126, enforced at api/admin/users/[id]/route.ts:84-89; extended to the new fields and the new route). So an admin cannot remove their own ADMIN casquette (critic §2/§12, factcheck §3).
- **Belt and braces** (it covers scripts and future paths): inside the write transaction, `activeAdminCount(tx)` must stay ≥ 1. It counts accounts with `banned ≠ true` holding ADMIN (as built: candidates by `holdsRoleCandidatesWhere("ADMIN")`, then `holdsRole` with the reading rule of §1.6, under the lock of §10.2). Otherwise the response is 400 « Le laboratoire doit garder au moins un administrateur actif. » The same check applies to a ban.

**(e) Audit of every change, before → after (S1).**
- `USER_ROLES_CHANGED`: `{ username, before: { roles, homeRole, role }, after: { … }, added, removed, heldAtBench? }`
- `USER_PRIVILEGES_CHANGED`: `{ username, before: { PRIX: bool, … }, after: { … }, added, removed, source: "manuel" | "standard" }`
- `USER_CREATED` gains `roles`, `privileges` and `homeRole`.
- Labels go in audit-labels.ts. The legacy `USER_ROLE_CHANGED` label (:136) stays for old entries.
- `AuditLog.actorRoles` is filled by `logAudit` (audit.ts:60-) with one indexed lookup of the actor's casquettes. It is also filled by the 3 bulk `tx.auditLog.createMany` writers (parameters/reclassify/route.ts:103, product-types/[id]/split/route.ts:318, legacy-catalogue-import.ts:523, per factcheck §7).
- The journal page shows « casquettes au moment de l'action ». For older entries it shows « non enregistrées (avant le lot 9) » instead of today's *current* role (journal/page.tsx:122,267; critic §15).
- ISO (1) « every action under the person's real name » is already `actorId`.

---

## 5. Admin UI — « Administration › Utilisateurs › Modifier les habilitations » (S1)

**Where it lives today**
- `src/app/admin/utilisateurs/page.tsx` (guard :9, select :11-27, `orderBy role` :28);
- `src/components/admin/UsersManager.tsx` (828 lines):
  - row role `<select>` :298-320;
  - `CreateUserForm` :448-575 with `<select id="u-role">` :522-549;
  - « Dénomination » shown for PRELEVEUR :230.

**Routes**

| Route | Behaviour after lot 9 |
|---|---|
| **New** `PUT /api/admin/users/[id]/habilitations` | `requireApiRole("ADMIN")`. Body `{ roles: Role[], privileges: Partial<Record<Privilege, boolean>>, homeRole: Role \| null, clientId? }`. It goes through `combinationRefusal` → self-lock → `userClientRefusal(roles, …)` → `writeHabilitations` (one transaction: `UserRole` diff with `grantedById`, the `priv*` columns, `homeRole`, `User.role = principalRoleFor`, the admin-count check). Then: `leavesBench` warning (technician-load.ts:86-93 on sets), sessions closed only when `portalScopeChanged` (unchanged rule; a lab→lab change applies on the next request), and audit (e). |
| `POST /api/admin/users` | Accepts the new `{ roles, privileges, homeRole }` **or** the legacy `{ role }`, which means `LEGACY_CASQUETTES[role]` plus standard privileges. So the 93 `.ui-tests` scripts that post one role keep working (maps.md §3). Flow: `auth.api.createUser({ role: principal })`, then `writeHabilitations`. If the second step fails, the new account is banned and the response is 500 (no half-made account). |
| `PATCH /api/admin/users/[id]` | Keeps `role` for compatibility: `{ role: X }` = replace with `LEGACY_CASQUETTES[X]` plus standard privileges, through the same `writeHabilitations` and audit. Other fields are unchanged. |
| `GET /api/admin/users` | Its `orderBy role` (:45) stays (principal). It returns `roles`, `privileges` and `homeRole`. |

**Screen (desktop and phone; ui-ux-pro-max and the existing Tailwind tokens; French)**
- **Header:** collaborator (name, identifiant), plus « Accueil principal après connexion ».
  - That is a `<select>` over the **distinct homes** of the ticked casquettes (`ROLE_HOME`; VALIDATEUR and DIRECTION share `/validation`).
  - It re-filters live.
- **Button « Pré-cocher les droits standards »:** sets the privileges to `standardPrivileges(ticked)` and the accueil to the first casquette in pôle order. The audit then says `source: "standard"`.
- **« Modèles » quick picks** (`src/lib/habilitation-presets.ts`, S1). One per legacy role (= `LEGACY_CASQUETTES`), plus the lab's 4 examples:

  | Modèle | Casquettes and privileges |
  |---|---|
  | Accueil & Programmation | Réception + Programmation + FICHE_CLIENT |
  | Comptabilité générale | Ventes + Achats + PRIX + EXPORTS |
  | Resp. Technique & Qualité | Validateur + Qualité + ENVOI |
  | Direction / Suppléant | Direction + Validateur + Qualité + PRIX |

- **Five pôle cards with checkboxes.** Each casquette shows its label, the lab's one-line description, and the screens it opens (`CASQUETTES[].description`).
  - Greyed boxes (D2, portal) say why.
  - Direction ⇒ « Validateur technique » shown ticked + disabled « inclus ».
  - The Qualité card lists « Métrologie, Températures & EIL » and « Export Rapport ONSSA 7 feuilles », plus a read-only line « Correspondances ONSSA — Administrateur système ».
  - Ticking **Portail client** unticks every other box and asks for the client (the existing `ClientPicker`, UsersManager.tsx:551-561). Any other tick unticks Portail client.
- **Transverse privileges:** 4 checkboxes. Forced ones are ticked + disabled « inclus ». Inert ones are greyed with the reason (§3.1, §3.3).
- **Status band:**
  - « Contrôles ISO/IEC 17025 : Compte unique · Double validation protégée · Portail isolé ». Each chip is green, and turns amber with text when a warning applies (for example TECHNICIEN + VALIDATEUR: « auto-validation bloquée par le serveur »).
  - « Menu unifié : N espaces ouverts », where N = `espacesOf(ticked).length`.
- **Warnings** (`combinationWarnings`) appear above « Enregistrer ».
  - The leaving-bench warning (« N échantillons encore pris à la paillasse ») keeps today's wording.
  - New, from critic §1, a warning only: « Un autre compte actif porte déjà ce nom » at creation.
- **User list:** casquette chips per row (the pôle colour, the principal first with a home icon), privilege icons (€, fiche, enveloppe, tableur), « Modifier les habilitations ».
  - On your own row the button is disabled: « Vous ne pouvez pas modifier votre propre compte ici. » (unchanged rule).
  - The single role `<select>` (:298-320) is removed.
- **Phone (≤ 640 px):**
  - each pôle is an accordion (a native `<details>`, keyboard-accessible);
  - the status band is sticky at the bottom above « Enregistrer »;
  - touch targets are ≥ 44 px;
  - no horizontal scroll at 360 px.

---

## 6. Navigation (S2)

**Today**
- `NAVS: Record<Role, NavSection[]>` (nav-for-role.ts:35-50).
- `RoleShell` (RoleShell.tsx:20-31) is rendered by 13 layouts with `role={session.role}`.
- Caption `roleLabelFor` (:65).
- The same `Sidebar` is used for desktop and for the phone drawer (DashboardShell.tsx:89,101).

**After**
- **Single-casquette accounts, and the exact legacy bundles** (`{VALIDATEUR,QUALITE}`, `{DIRECTION,QUALITE}`, `{MAGASINIER,ACHATS}`): `navFor` returns **today's arrays unchanged** (`validationNav + QUALITY_SECTION`, `directionNav + QUALITY_SECTION`, `magasinNav`). No selector. This is visual non-regression for every migrated account. `nav-for-role.test.ts` stays green as is.
- **Multi-casquette accounts:** `mergedNav(roles)` (new `src/components/layout/merged-nav.ts`, pure):
  - one section per **espace**, in pôle order: Prélèvement → Réception → Paramètres → Paillasse → Validation → Qualité & ONSSA → Commercial → Ventes → Achats fournisseurs → Stock → Administration;
  - titled with the espace label;
  - each section starts with its own « Tableau de bord » (different hrefs, factcheck §10).
- **Duplicates are removed by `href`; the first occurrence wins.**
  - « Recherche des analyses » (in 8 of 10 menus) is hoisted once into a last section « Commun ». The account must hold one of `/recherche`'s 8 casquettes (recherche/layout.tsx:6).
  - With ADMIN, `adminNav` (which already links every space except Préleveur) comes first, and the other sections only add what it lacks, for example the préleveur visits.
- **The `magasinNav` split** (role-navs.ts:135-160; URLs unchanged):

  | Espace | Items |
  |---|---|
  | Stock | Tableau de bord `/magasin`, Stock, Journal du stock, Import des listes, Réglages |
  | Achats fournisseurs | Tableau de bord `/magasin`, Fournisseurs, Factures fournisseurs, Échéances du mois, Paiements fournisseurs, Import des listes, Réglages |

  With both casquettes, dedupe by href rebuilds today's list.
- **« Tous mes espaces ▾ »:** a compact `<select>` at the top of the sidebar and of the phone drawer, shown only when ≥ 2 espaces.
  - Options: « Tous mes espaces » plus one per espace.
  - It filters the merged menu to that espace's section, plus « Commun » and « Mon compte ».
  - It is persisted in a cookie `qlb_espace` (path `/`, SameSite=Lax, 1 year, not HttpOnly). `shellUserOf(session)` reads and validates it server-side, so there is no hydration flash.
  - An unknown or unheld value means « Tous ».
  - **It is display only:** it never narrows a guard. The espace narrowing of §2.2 is the header that screens send, not this cookie.
- **Caption under the logo:** the principal label for one casquette (today), otherwise « N espaces : Réception · Programmation … » (truncated, full list in `title` / aria-label).
- **Landing:**
  - `/` and `/login` redirect to `landingPath(session)` = `ROLE_HOME[homeRole]` (homeRole = `User.homeRole ?? User.role`).
  - `ROLE_HOME` gains `ACHATS: "/magasin"` and `QUALITE: "/qualite"`.
  - A wrong-space page redirects there too.
- **Dashboards:** a multi-casquette user sees the dashboard of their accueil principal on `/`, and reaches the other spaces' own dashboards from the menu (one per section). No combined dashboard in this lot.
  - `/magasin` shows the stock blocks if MAGASINIER is held and the supplier blocks if ACHATS is held (S3, magasin/page.tsx:101-330).
  - The « Direction » statistics stay on `/admin` (admin/page.tsx), unchanged.
- **« Mon compte »** (compte/page.tsx:35,54,60,81) lists the casquettes with their functions and the 4 privileges, read-only.

---

## 7. Slicing for the parallel build

**Order:** CORE first, one commit (or a short series) on `lot9-roles`, with all tests green. Then S1, S2 and S3 in parallel worktrees branched from the CORE commit. Each file has exactly one owner. After CORE, a file created or edited by CORE belongs to the slice named below.

### CORE — data model, session, guards, every decision read, ISO locks (a)(b)(d), tests

- **Data:**
  - `prisma/schema.prisma`;
  - `prisma/migrations/20261208010000_lot9_casquettes/` (all lot-9 DDL, `AuditLog.actorRoles` included);
  - `prisma/seed.ts` (UserRole rows per `LEGACY_CASQUETTES`; the ids map keyed by username, maps.md §3).
- **New libs:**
  - `src/lib/capacity.ts`;
  - `src/lib/casquettes.ts` (catalogue: pôles, labels, descriptions, `ESPACE_OF`, `espacesOf`, `combinationRefusal`, `combinationWarnings`, `principalRoleFor`);
  - `src/lib/privileges.ts`;
  - `src/lib/habilitations-server.ts` (`loadRoles`, `holdsRoleWhere`, `writeHabilitations`, `activeAdminCount`);
  - `src/lib/result-authors-server.ts`;
  - `src/lib/shell-user.ts` (stub; S2 owns it afterwards).
- **Existing libs:**
  - `roles.ts` (ACHATS, QUALITE, labels, ROLE_HOME, `LEGACY_CASQUETTES`, `PRE_LOT9_ROLES`, `roleAllowed(RoleSet)`);
  - `auth.ts`, `auth-server.ts`, `password-change.ts`, `password-change-server.ts`, `idle-policy.ts`, `session-idle.ts`, `session-idle-server.ts`;
  - bench and circuit: `bench-access.ts`, `take-over.ts`, `sample-access.ts`, `circuit-views.ts`, `sample-select.ts`, `serie-select.ts`, `serie-sampler.ts`, `serie-create.ts`, `quick-client.ts`, `site-creation.ts`, `release-rules.ts`, `client-consultation.ts`;
  - signing and reports: `sample-verbs.ts`, `sample-status.ts`, `validation-server.ts`, `serie-validation.ts`, `report-amendment.ts`, `report-dispatch.ts`, `report-actions.ts` (`RoleSet` only), `price-access.ts` (`RoleSet` only);
  - photos and the rest: `protocol-photo-access.ts`, `sample-photos.ts`, `sample-photos-server.ts`, `legacy-history-links.ts`, `technician-load.ts`, `dashboard-first-page.ts`, `demo-accounts.ts` (`DEMO_MISSING_ROLES` ignores casquettes covered by a demo bundle).
- **Components** (prop types only):
  - `components/commercial/client-actions-logic.ts`, `components/reception/reception-verbs.ts`, `components/programmation/programme-sheet-logic.ts`;
  - `SampleVerbs.tsx`, `ValidationPanel.tsx` (+ `ownResults` message), `ReportActions.tsx`, `ProgrammeSheet.tsx`, `SerieReceptionForm.tsx`;
  - `components/admin/DirectionStats.tsx`;
  - `components/preleveur/VisitForm.tsx` and `VisitDetail.tsx` (espace header), plus the préleveur photo uploader (espace header);
  - `components/layout/RoleShell.tsx` (signature `user: ShellUser`, behaviour unchanged).
- **App:**
  - the 13 layouts (`RoleShell user={await shellUserOf(session)}`);
  - compte/layout.tsx, compte/page.tsx and api/compte/mot-de-passe (+ACHATS, QUALITE in the 3 lists);
  - every route/page row of §2.5 marked G/R/B/Q **except** those owned by S1 (admin users routes, journal) and S3 (privilege wiring; it reuses CORE's `via` edits);
  - `api/preleveurs/route.ts`, `technicien/**`, `api/samples/**` (non-export), `api/series/**` (non-send), `api/clients/route.ts` (bench refusal and counter mode only), `api/recherche/sites`, `api/bench-sheet`;
  - validation, programmation and reception pages (via);
  - commercial pages (ADMIN widenings via);
  - `api/profiles`, `api/regulations`, `api/product-types`, `qualite/onssa/page.tsx:69`, `programmation/familles/[id]/page.tsx:27`.
- **Tests:**
  - new: `capacity.test.ts`, `casquettes.test.ts`, `privileges.test.ts`, `habilitations-server.test.ts`, `result-authors.test.ts`, `role-reads.test.ts`, `iso-locks.test.ts`;
  - updated: `roles.test.ts`, `sample-status.test.ts` (ADMIN own-results cases, flagged), `password-change-guards.test.ts`, the spelling of the source-text guard tests (§2.5), `nav-for-role.test.ts` only if the `RoleShell` prop change touches it, `session-idle*.test.ts`, `demo-accounts.test.ts`, `technician-load.test.ts`.

### S1 — admin screen, user routes, D2/portal/admin locks at save, audit before→after, presets

- **Routes:** `src/app/api/admin/users/route.ts`, `src/app/api/admin/users/[id]/route.ts`, **new** `src/app/api/admin/users/[id]/habilitations/route.ts`.
- **Screens:** `src/app/admin/utilisateurs/page.tsx`, `src/components/admin/UsersManager.tsx`, **new** `src/components/admin/HabilitationsEditor.tsx`, **new** `src/components/admin/habilitations-editor-logic.ts` (pure: greying, counts, band).
- **Libs:** `src/lib/habilitation-presets.ts`, `src/lib/portal-access.ts` (sets), `src/lib/document-name.ts` (`SELF_LOCKED_FIELDS` + roles/privileges/homeRole), `src/lib/audit.ts` (`actorRoles`), `src/lib/audit-labels.ts`.
- **Journal:** `src/app/admin/journal/page.tsx`.
- **Bulk audit writers:** `src/app/api/parameters/reclassify/route.ts` (:103 only), `src/app/api/product-types/[id]/split/route.ts` (:318 only), `src/lib/legacy-catalogue-import.ts` (:523 only).
- **Scripts:** `prisma/disable-demo-accounts.ts`.
- **Tests:** `portal-access.test.ts`, `password-change-flag.test.ts`, `session-revocation-route.test.ts`, `backup-journal.test.ts` (if the audit shape moves), new `habilitations-route.test.ts`, `habilitations-editor-logic.test.ts`, `audit-actor-roles.test.ts`, and `.ui-tests/full-admin-2-users.mjs` + `.ui-tests/audit-0612/guard-probe.mjs` (personas with `roles[]`).

### S2 — navigation, merged menu, « Tous mes espaces », landing, dashboards

- **Layout components:** `src/components/layout/{nav-for-role.ts, role-navs.ts, admin-nav.ts, RoleShell.tsx, DashboardShell.tsx, Sidebar.tsx}`, **new** `merged-nav.ts`, **new** `EspaceFilter.tsx`.
- **Libs and pages:** `src/lib/shell-user.ts` (cookie), `src/app/page.tsx`, `src/app/login/page.tsx` (if needed), `src/app/compte/page.tsx` (display of casquettes; CORE's guard edit there is already done).
- **Tests:** `nav-for-role.test.ts`, new `merged-nav.test.ts`, `shell-user.test.ts`, and `price-access-guards.test.ts`'s « no menu of another role leads to a billing space » block if it moves (coordinate: S3 owns the rest of that file; S2 edits only that block, so that is the only shared file, and it is noted in both handoffs).

### S3 — the 4 privileges, ACHATS/QUALITE split (D3), exports

- **Libs:** `src/lib/price-access.ts`, `src/lib/report-actions.ts`, `src/lib/onssa-access.ts`, `serie-validation.ts`'s `serieActionRefusal("send")` (:79-81 only).
- **Prices:** `src/app/api/samples/[id]/programme/route.ts` (:70,312), `src/app/api/samples/[id]/intake/route.ts` (:318), `src/app/api/series/[id]/document/route.ts` (:223-224), `src/app/api/clients/[id]/sites/route.ts`, `src/app/programmation/[id]/page.tsx` (:118,146), `src/app/validation/[id]/page.tsx` (:225,506 and the send buttons), `src/app/reception/series/[id]/page.tsx` (:89,93), `ProgrammeSheet.tsx` (:272).
- **Client records:** `src/app/api/clients/route.ts` (POST privilege, `clientForRole`), `src/app/api/clients/[id]/{route,merge,attach-as-site,billed-for}/route.ts`, `src/app/api/clients/[id]/sites/[siteId]/route.ts`, `src/app/commercial/**` buttons, the client-creation dialog components (`src/components/clients/**`).
- **Report sending:** `src/app/api/samples/[id]/report/send/route.ts`, `src/app/api/series/[id]/reports/{route,send/route}.ts`, `src/app/api/samples/[id]/validation/route.ts` + `src/app/api/series/[id]/validation/route.ts` (`approvalDispatch` with ENVOI), `ReportActions.tsx`, `ValidationPanel.tsx` (« Valider et envoyer »).
- **Exports:** `src/app/api/{samples/export,samples/recap,invoices/export,purchase-invoices/export,purchase-invoices/echeances,purchase-payments,stock/journal/export}/route.ts`, `src/app/recherche/page.tsx`, the export buttons in `src/components/{invoices,magasin}/**`.
- **D3 Achats/Stock split:**
  - `src/app/magasin/**`: layout `[MAGASINIER, ACHATS, ADMIN]`; stock pages `[MAGASINIER, ADMIN]`; purchase pages `[ACHATS, ADMIN]`; `import` and `reglages` `[MAGASINIER, ACHATS, ADMIN]` with sections per casquette; dashboard blocks per casquette.
  - `src/app/api/suppliers/**`, `src/app/api/purchase-invoices/**`, `src/app/api/purchase-payments/**` → `[ACHATS, ADMIN]`.
  - `src/app/api/stock/**` unchanged.
- **Qualité split:**
  - `src/app/qualite/**` → `[QUALITE, ADMIN]`;
  - `src/app/api/{equipments,eil}/**`, `src/app/api/onssa/rapport` → `[QUALITE, ADMIN]`;
  - `src/app/api/temperatures/route.ts` → `[QUALITE, ADMIN, TECHNICIEN]`.
- **Tests:**
  - `price-access-guards.test.ts` (except the nav block), `onssa-guards.test.ts` (ONSSA_REPORT_ROLES = [QUALITE, ADMIN], **behaviour change per the casquette split, flagged**), `direction-guards.test.ts` (qualité lists), `client-creation-guards.test.ts`, `client-merge-guards.test.ts`, `client-prices-guards.test.ts`;
  - new `privileges-routes.test.ts`, `achats-split-guards.test.ts`, `qualite-split-guards.test.ts`;
  - `purchase-*` route tests that build a MAGASINIER session (they now need ACHATS).

### Interfaces CORE exports (frozen after CORE; slices consume, never edit)

```ts
// roles.ts
ROLES, Role, PRE_LOT9_ROLES, LAB_ROLES, ROLE_LABELS, ROLE_HOME, LEGACY_CASQUETTES: Record<Role, readonly Role[]>,
roleAllowed(roles: RoleSet, allowed): boolean, isRole
// capacity.ts
RoleSet, rolesOf, holdsAny, holdsOnly, Actor, Espace, ESPACE_HEADER, ESPACE_CASQUETTES,
narrowToEspace, benchActor, espaceInit
// casquettes.ts
POLES, CASQUETTES: readonly { role; pole: 1|2|3|4|5|null; label; description; espace }[],
ESPACE_OF: Record<Role, Espace>, ESPACE_LABELS, espacesOf(roles), combinationRefusal(roles),
combinationWarnings(roles), principalRoleFor(roles, homeRole), homesOf(roles)
// privileges.ts
PRIVILEGES, Privilege, PRIVILEGE_LABELS, PRIVILEGE_COLUMNS, standardPrivileges, forcedPrivileges,
inertPrivileges(roles, switches), effectivePrivileges, hasPrivilege
// auth.ts
SessionUser { role, roles, via, homeRole, privileges, … }, requireRole/requireApiRole (unchanged signature), landingPath
// habilitations-server.ts
loadRoles(userId), holdsRoleWhere(role): Prisma.UserWhereInput,
writeHabilitations(tx, { userId, roles, privileges, homeRole, clientId, actorId })
  → { before: Habilitations; after: Habilitations } | { refusal: string },
activeAdminCount(tx)
// result-authors-server.ts
resultAuthorIds(sampleIds): Promise<Map<string, Set<string>>>
// shell-user.ts
ShellUser { name; role; roles; homeRole; espaceFilter }, shellUserOf(session)
```

---

## 8. Test plan

**Unit tests (vitest, invented data only)**

| Rule | Test |
|---|---|
| `roleAllowed` over sets; empty list never CLIENT; ACHATS and QUALITE are LAB | roles.test.ts |
| `holdsAny` / `holdsOnly` / `narrowToEspace` (only narrows; unknown or unheld espace ⇒ unchanged) / `benchActor` | capacity.test.ts |
| Every legacy role ⇒ `LEGACY_CASQUETTES` and `standardPrivileges` = today, for the 11 roles (pinned table §1.5) | privileges.test.ts, casquettes.test.ts |
| **BC proof:** for every legacy role R, every helper of §2.5 called with `R` and with `LEGACY_CASQUETTES[R]` answers the same | capacity-compat.test.ts (table-driven over the helpers) |
| Blind bench: TEC ⇒ blind everywhere; TEC+VAL ⇒ blind on bench (benchActor), names on /recherche; TEC+ADMIN ⇒ technician on bench, admin elsewhere | bench-access.test.ts |
| Préleveur: PRE+REC with espace preleveur ⇒ own séries, VISITE, sampler = self; without ⇒ réception rules | serie-sampler/series route tests |
| ISO (a): VAL+DIR, DIR+ADMIN cannot sign both steps (per-sample, series, after reopen); `approveSample` claim refuses `validatedById = self` even when `canApprove` is bypassed | iso-locks.test.ts, sample-status.test.ts |
| ISO (b): author by `Result.enteredById`, by `RESULTS_SAVED.replaced`, by `RESULTS_SUBMITTED`; a holder who typed nothing is not an author; applies to ADMIN; series plan skips with the message | result-authors.test.ts, iso-locks.test.ts, serie-validation.test.ts |
| ISO (c): D2 pairs and portal ⇒ 400 with the exact French message; legacy `role` path also checked | habilitations-route.test.ts |
| ISO (d): empty set refused; self-edit refused; last active admin refused (admin count stays ≥ 1) | habilitations-route.test.ts |
| ISO (e): `USER_ROLES_CHANGED` / `USER_PRIVILEGES_CHANGED` before→after, added/removed; `actorRoles` filled by `logAudit` and the 3 bulk writers | audit-actor-roles.test.ts |
| Privileges: each gated route ⇒ 403 without it, 200 with it; forced ones cannot be removed; `COMMERCIAL_RESENDS_REPORTS` off ⇒ GES refused even with ENVOI | privileges-routes.test.ts |
| D3: ACHATS-only ⇒ purchase routes 200, stock routes 403; MAGASINIER-only ⇒ the reverse; MAGASINIER+ACHATS ⇒ today | achats-split-guards.test.ts |
| QUALITE: VALIDATEUR-only (new account) ⇒ /qualite 403, /validation 200; migrated VALIDATEUR ⇒ both | qualite-split-guards.test.ts |
| Nav: legacy bundles ⇒ today's arrays (deep-equal); merged menu without duplicates, « Recherche » once, sections in pôle order; filter cookie validation | nav-for-role.test.ts, merged-nav.test.ts |
| Idle: PRE ⇒ none; PRE+X ⇒ 30 min; server hook queries rows only for a PRE principal | session-idle*.test.ts |
| Pinning: no new `session.role` decision | role-reads.test.ts |
| Fallback: zero `UserRole` rows ⇒ `LEGACY_CASQUETTES[User.role]`; portal rows ≠ `[CLIENT]` ⇒ null session | auth-session.test.ts |

**Migration test (local DB only, `qlab-local-db` 127.0.0.1:3317 / `qualilab_local`)**
- Run `prisma migrate deploy`.
- Then run a script that asserts, for every user, `UserRole` = `LEGACY_CASQUETTES[role]` and `priv*` = §1.5.
- Then the full vitest suite plus `next build`.

**Role-matrix E2E (`.ui-tests/lot9-roles/*.mjs`)**
- Playwright, on a throwaway local server, port **3301–3309** only (never 3290–3294).
- Run in **3 profiles**: desktop Chromium 1440×900, Android (Pixel 7), iPhone 14 (WebKit).
- Accounts are created through the new admin screen itself (S1 UI), with invented names, on the local DB.

| # | Account | What is checked |
|---|---|---|
| 1 | Each of the 11 demo accounts unchanged | Same landing, same menu (screenshot diff against `0e495cb`), same guard probe (`guard-probe.mjs` personas) |
| 2 | Réception + Programmation (« Accueil & Programmation ») | Merged menu, 2 espaces, filter persists across reload, landing = accueil chosen, deposit then programme |
| 3 | Comptable + Achats + PRIX + EXPORTS | Invoices + suppliers; sales and purchase exports download; no stock |
| 4 | Validateur + Qualité + ENVOI | Validate step 1, send a report, /qualite opens; no step 2 |
| 5 | Direction + Validateur + Qualité + PRIX | Signs step 1 on sample A and step 2 on sample B; **refused step 2 on A** (two-signatures lock, UI and API); prices on programme/validation |
| 6 | Technicien + Préleveur | Bench blind (no client, site, price in DOM or API payload), visit flow works on the phone, préleveur rules kept, sign-out after 30 min idle (shortened in test) |
| 7 | Achats only | Lands on /magasin with supplier blocks only; /magasin/stock ⇒ redirected; purchase journal export |
| 8 | Magasinier only | Stock only; /magasin/factures ⇒ redirected |
| 9 | Portal client (test account pattern) | /portail only; the editor greys every other box; API refuses CLIENT + X with 400 |
| 10 | Own-results lock | ADMIN (or Technicien + Validateur) enters results on S, then « Valider techniquement » is absent and the API answers 409 with the message; another validator signs |
| 11 | D2 refusal | Tick Technicien then Réceptionniste ⇒ greyed with the reason; forged API body ⇒ 400 « … ne peuvent pas être cumulés … » |
| 12 | Audit | Each change shows before→after in /admin/journal with casquettes at the time |

**Perf check**
- Read `PERF-AVANCEMENT.md`.
- Measure the added `UserRole` query per render on `/validation` and `/recherche`. Budget: under 2 ms p50 locally.
- `page-weight.test.ts` stays green.

---

## 9. Risks and open questions

**Risks**
1. **A missed decision read** (an account wrongly restricted or let through). Parade: the §2.5 inventory, `role-reads.test.ts` pinning, and the table-driven BC test (single role ≡ legacy bundle) over every helper.
2. **Restriction semantics leaking client names to the bench.**
   - Parade: bench routes are narrowed by the server, not by the client.
   - The espace header can only narrow.
   - TECHNICIEN with Réception or Commercial is forbidden (D2).
   - The E2E asserts the bench **payloads**, not only the DOM.
3. **The ACHATS/QUALITE split changes pinned guard lists** (onssa-guards, direction-guards, 34 + 13 guards). Parade: the migration gives every existing MAGASINIER, VALIDATEUR and DIRECTION the new casquette, and the tests state the change.
4. **Rollback is not free.** Multi-casquette people keep only their principal. ACHATS-only and QUALITE-only accounts fail closed (§1.6). Tell the owner before any rollback.
5. **Own-results lock can block a sample** when the only available validator typed it. This is a behaviour change for ADMIN. Strict, no bypass until the lab answers Q4.
6. **Per-request cost:** one extra indexed query in `getSession`, plus one in the idle hook for préleveur principals only. Measured in recette.
7. **The admin is still powerful.** They can create accounts and reset passwords. The self-lock and the before→after audit are the controls. « Un compte par personne » is a lab rule; the software only warns on duplicate names (critic §1-2).
8. **The Better Auth admin plugin** must never receive an array role (it would write `"A,B"`). `writeHabilitations` is the only writer of casquettes.
9. **`.ui-tests` churn.** 93 scripts post one `role`. The legacy `role` path keeps them valid.

**Open questions for the lab (none blocks CORE)**

| # | Question | Default built |
|---|---|---|
| Q1 | Direction without Validateur: should it sign step 1? | Yes, as decided 12/10. |
| Q2 | A préleveur holding another casquette: 30-minute sign-out even on the field phone? | Yes (shortest wins). Mitigated by the local visit drafts. |
| Q3 | « Correspondances ONSSA »: should the Qualité casquette edit them? | ADMIN only, as today. |
| Q4 | Own-results lock: strict block, or a motivated and journalled override? | Strict. |
| Q5 | Temporary casquettes with an end date for absences (critic §6)? | Not built. |
| Q6 | A printable habilitation matrix for ISO reviews (critic §11)? | Not built. The `UserRole.grantedAt` / `grantedById` columns make it cheap later. |

---

## 10. As built — closing of 08/12 (testers' and reviewers' fixes)

This section records where the build differs from the design above, and why. It wins over the earlier sections.

### 10.1 Two migrations, both additive

| Folder | What it does |
|---|---|
| `20261208010000_lot9_casquettes` | §1.4 as designed: table `UserRole`, `User.homeRole`, the 4 `priv*` columns, `AuditLog.actorRoles`, then the data (rows = `LEGACY_CASQUETTES[role]`, privileges = standard). |
| `20261208020000_lot9_habilitations_role` | `ALTER TABLE User ADD COLUMN habilitationsRole VARCHAR(32) NULL`, then stamps `habilitationsRole = role` on every account whose `role` is among its rows. |

The reading rule of the stamp is §1.6. `session-casquettes.test.ts` pins both migrations to the code: the rows and privileges the first one writes equal `LEGACY_CASQUETTES` and `standardPrivileges` role by role, and the second one has no DROP / RENAME / MODIFY / CHANGE.

Readers all go through one helper: `casquettesOf(account)` / `casquettesRead(account)` with `CASQUETTES_SELECT` (`role`, `habilitationsRole`, `roleGrants`). Migrated: `getSession`, the users list (`userRowOf`), `habilitationsOf`, `activeAdminCount`, the journal's `readActorRoles`, `/api/preleveurs`, `DirectionStats`, `serie-create`, `session-idle-server`, `prisma/disable-demo-accounts.ts`.

### 10.2 Concurrency: one lock, one transaction, the journal inside it

- **`lockHabilitations(tx, userId)`** is the first statement of every habilitation write. It takes `SELECT … FOR UPDATE` on the target account **and** every account that may hold ADMIN, in id order (no deadlock between two writers).
- **`HABILITATIONS_TX`** = `{ isolationLevel: ReadCommitted, timeout: 15000 }`: the last-admin count re-reads committed rows after the lock.
- **What the lock closes:** two administrators removing each other's ADMIN casquette at the same instant (each check saw the other still admin); a ban racing a casquette change.
- A lost race (`P2034`, `P2028`, deadlock, lock-wait timeout — `isConcurrentChange`) answers **409** « Une autre modification de ce compte (ou d'un administrateur) est en cours. Réessayez dans un instant. »
- **The journal is written inside the change's transaction** (`logAuditInTx`, which never swallows an error). A change without its journal entry cannot exist: a failed journal write rolls the change back. Applied to PUT `/habilitations`, to PATCH `/api/admin/users/[id]` (role, ban) and to the creation.
- PATCH: disabling an administrator runs the last-admin check inside the locked transaction too.

### 10.3 Account creation: disabled until its casquettes are written

Better Auth's `createUser` writes the account with its principal role only. Between that step and `writeHabilitations` the account would read its principal's legacy bundle (possibly more than asked). As built:
- `createUser` receives `banned: true` with the reason « Création en cours : casquettes non encore enregistrées. »;
- one transaction then writes the casquettes, lifts the ban, sets `mustChangePassword` if Better Auth dropped it, and journals `USER_CREATED`;
- on failure the account stays disabled and the answer is a 500. No half-made account can sign in, not even for an instant.

### 10.4 Better Auth's admin plugin: every HTTP endpoint closed

`disabledPaths` now lists all 15 `/admin/*` endpoints of the plugin (set-role, impersonate-user, set-user-password, ban-user, list-users…). Through them, an administrator's session could have changed `User.role` without `writeHabilitations`, without the locks and without the journal. The app only calls `auth.api.createUser` server-side, which `disabledPaths` does not affect. A test reads the plugin's own route list from `node_modules` and fails if a new endpoint appears. Visible difference: `/api/auth/admin/*` now answers **404** instead of 403.

### 10.5 Session and checks

- `getSession` reads the stamp from the session user (Better Auth additional field, `input: false`) and keeps **one** extra indexed query (`UserRole`).
- `homeRole` and the privilege columns apply only while the rows are in force (§1.6). On a stale account: standard privileges, the accueil of `role`.
- **Fail-closed backstops at read time:** a D2 pair, a portal mixed with anything, or rows stamped for a role they do not hold ⇒ no session. `writeHabilitations` never writes them; the read refuses them anyway (a script or a manual SQL fix).
- `TECHNICIEN + ADMIN` now shows the warning « La paillasse reste aveugle, mais la personne voit les clients sur ses autres écrans » (ADMIN added to the sensitive list).

### 10.6 Journal

- « Référence » finds account entries by the account's id, username or exact name. An account entry shows « Compte : Nom (identifiant) ».
- `USER_PRIVILEGES_CHANGED` shows the full line « Avant : … → Après : … », not only what was added or removed.

### 10.7 Screens

- **Nouvelle visite, client search** (`ClientPicker` → `espace="preleveur"`): a Technicien + Préleveur could not search clients there, because the request carried no space and the blind bench refused it. The picker now declares its space. The space header can only narrow, never widen.
- **« Pré-cocher les droits standards »** resets only the privileges. It used to move the accueil to the first casquette as well. An accueil never chosen stays « celui de la casquette principale » (`homeRole` null, same landing). *Intended behaviour change; the mobile tester's A3 check now reads the effective accueil.*
- **Sticky band of the editor**: a box reached with Tab scrolls its whole card above the band, instantly (the page scrolls smoothly otherwise). On phones the warnings list is capped at 15 % of the screen height (scrollable), so the band stays under 45 %.
- Touch targets: the list's buttons keep 44 px up to tablets (`lg:` instead of `sm:`). The menu open/close buttons are 44 × 44. After « Annuler », focus goes back to the row's « Modifier les habilitations ».
- The users list shows « désynchronisé » on a stale account (§1.6).

### 10.8 Known limits

- A stale account (role changed by the previous version during a rollback) keeps working with its new role's standard bundle until an administrator re-saves it. It is flagged, not repaired automatically.
- A pure Technicien, or a Technicien + Préleveur outside the « Nouvelle visite » screen, still gets 403 on `/api/clients` and `/api/recherche/sites`. That is the blind bench, identical to production today; the matrix tester's G4 lists these 2 routes for those 2 accounts.
- The list endpoint `GET /api/admin/users` returns 4 new fields per account (`roles`, `privileges`, `homeRole`, `stale`). That is the only difference the compat tester sees between production and this branch.
- A rollback after administrators narrowed some accounts over-grants them for the window (§1.6, DEPLOY.md « Lot 9 » step 5).
- The creation's last step failing (a lost race, the database) leaves the account disabled with a 500 « Réessayez » — but the identifier is then taken: the administrator re-enables it and saves its habilitations instead of creating it again.
- `logAudit` without `actorRoles` still costs one read per entry at about 100 call sites (correctness review 5); `getSession` costs one indexed `UserRole` read per call in route handlers (React `cache` only memoizes inside a render). Measured acceptable locally; to batch if production shows it.
- The compatibility unit test feeds each decision helper the role's whole legacy bundle, not the guard-narrowed `via` a route actually receives; the compat tester's end-to-end comparison with master (every page, route and screen of the 11 demo accounts) covers that path.

- The migration's grants (ACHATS to today's magasiniers, QUALITE to today's validateurs and Direction) write no journal entry: a migration is not an action of a person. They are recognisable by `UserRole.grantedById` null and `grantedAt` = the deploy's minute (security review nit 8).

### 10.9 Re-review of the closing (`4acbefb`, `6f87210`)

The closing commit was audited as hostilely as the original build:
- **Confirmed sound:** the stamp's four cases; every reader of another account's casquettes goes through `casquettesOf` (no direct `UserRole` read left outside `writeHabilitations` and `getSession`); the only writers of `User.role` are `writeHabilitations` and the seed (both stamp); Better Auth's server-side `createUser` writes `banned: true` (no session there, the ban permission check is skipped); a failed creation still bans the account; the lock is taken before the « before » read, so the journal's « Avant » is the committed state; `ClientPicker`'s space header only narrows; the quick-client creation from « Nouvelle visite » is admitted by PRELEVEUR (`POST /api/clients` has no bench rule).
- **Fixed in `4acbefb`:** the sticky band still hid 13 focused boxes (only the checkbox, not its card, was scrolled clear, and the page's smooth scroll left the focus under the band) and was 47 % of an iPhone screen with 3 warnings; the compatibility test read the guard lists it checked (now compared with master's lists frozen in `src/lib/guard-lists-before-lot9.json`, verified by mutation); `session-idle-server.test.ts` opened the real database through `casquettesOfPreleveur` (a 5 s timeout under a loaded run) — stubbed, with the stamp cases added.
- **Fixed in `6f87210` (found by the re-run of the testers' scripts):** the band's scroll from `4acbefb` also ran on a tap — the focus lands between pointer-down and pointer-up, the page moved and the tapped client result left the finger (Android: the portal's client could no longer be chosen, `l9-roles-mobile-4-portal.mjs` AND-X, twice). The scroll now runs for keyboard focus only (`:focus-visible`).
- **Testers' scripts adapted, and why:** `l9-roles-mobile-3-prerecep.mjs` A3 reads the effective accueil (`homeRole ?? role`), since « Pré-cocher les droits standards » no longer pins the accueil (intended change above); `l9-roles-matrix-3-guards.mjs` G4 and `l9-roles-matrix-5-repro.mjs` R1-API-b expect `/api/clients` without a space header to answer 403 for a Technicien (+ Préleveur): that is the blind bench, unchanged from production.

