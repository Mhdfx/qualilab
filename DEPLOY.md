# DEPLOY.md — putting Qualilab LIMS in production

> The operational runbook: how the system runs on a server, how it is
> deployed, backed up, restored, and what to check afterwards. Written for
> whoever operates the VPS, not only for the person who built the code.

## The shape of production

```
Internet ──HTTPS──▶ nginx (certbot) ──▶ app container :3000 ──▶ mysql container
                                           │
                                           └─ Chromium (in-image, renders the PDFs)
```

- **Docker Compose** runs the app and its MySQL on a private network; only
  `127.0.0.1:3000` is published, nginx in front terminates HTTPS.
- Migrations run automatically when the app container starts.
- The image bundles Chromium for the report/invoice/bench-sheet PDFs.
- **PM2 remains an alternative** (`ecosystem.config.cjs`, `scripts/*.sh` from
  the prototype) for a bare-metal run — Docker is the recommended path because
  the same stack runs identically on any machine.

## Fresh server (reset from scratch)

As **root** on the newly reset VPS:

```bash
curl -fsSL https://raw.githubusercontent.com/Mhdfx/qualilab/master/scripts/provision-vps.sh -o provision.sh
bash provision.sh
```

It installs Docker, nginx, certbot, the firewall (SSH + web only) and
fail2ban on sshd, creates the `qualilab` deploy user, and prints a **deploy
key** to add to GitHub (repo → Settings → Deploy keys, read-only). Everything
after runs as `qualilab`, never root. Once your own key login works, close
password logins with `scripts/harden-ssh.sh` (« SSH — key login only » below).

## Git as the pipeline

The VPS pulls from GitHub — the repository is public today, so the current
server clones anonymously over HTTPS (no credentials on the server at all);
the read-only deploy key printed by `provision-vps.sh` is what to add the
day the repository goes private. Either way every deployment is exactly a
commit:

```
push to master ──▶ ssh vps ──▶ git pull ──▶ docker compose up -d --build
```

Deploying IS pulling; rolling back IS checking out the previous commit. The
two commands live in "Deploying an update" below.

## First deployment on the VPS

```bash
# 1. As the deploy user (su - qualilab):
git clone git@github.com:Mhdfx/qualilab.git /opt/qualilab && cd /opt/qualilab

# 2. Secrets — never committed.
cp .env.production.example .env
#    Set: DB_PASSWORD, DB_ROOT_PASSWORD, AUTH_SECRET (openssl rand -base64 32),
#    BETTER_AUTH_URL, BETTER_AUTH_TRUSTED_ORIGINS,
#    RESEND_API_KEY + EMAIL_FROM (when DNS is ready), NEXT_PUBLIC_DEMO_MODE=false

# 3. Build and start. Migrations apply on boot.
docker compose up -d --build
curl -s localhost:3000/api/health   # → ok

# 4. nginx + HTTPS
#    server { server_name app.qualilab.ma; location / { proxy_pass http://127.0.0.1:3000; ... } }
certbot --nginx -d app.qualilab.ma

# 5. Seed ONLY a fresh installation (wipes existing data). Runs from the
#    build stage image — the pruned runtime image lacks the seed's imports:
bash scripts/seed-docker.sh
```

> **Fast path for the current server:** `scripts/vps-first-deploy.sh` does
> everything above in one run (retire the PM2 prototype, Docker, deploy user,
> clone, secrets, build, seed, backup cron) and is idempotent:
> `curl -fsSL https://raw.githubusercontent.com/Mhdfx/qualilab/master/scripts/vps-first-deploy.sh | bash`

## Deploying an update

```bash
cd /opt/qualilab && git pull
bash scripts/deploy.sh           # docker compose up -d --build, health, then disk clean-up
```

`scripts/deploy.sh` (Docker mode, picked from `.env`) rebuilds and restarts
(migrations run on boot), waits for `/api/health`, and **only once healthy**
reclaims the disk: `docker builder prune -f --filter until=168h` (build cache
older than 7 days — 42.7 GB had piled up by 08/10/2026) and
`docker image prune -f` (dangling images). It never runs
`docker system prune --volumes`, and nobody should: the MySQL data is a
Docker volume. The two manual commands still work
(`docker compose up -d --build` then `curl -s localhost:3000/api/health`);
they just leave the cache to grow.

Rollback: `git checkout <previous-tag>` and the same command. Migrations
are additive by policy (see CODE_QUALITY): an added column or table is
harmless to the previous code, so going back one version is safe **as long
as no row holds a value the previous code does not know**. An enum value
appended by a migration is the exception: once the new code has stored it,
the previous version's Prisma client refuses to read that row (« Value '…'
not found in enum '…' ») — check the « Point de retour » section of the
deploy for its rollback rule (lot 2 du 16/10: `ASEPTISEES`, `NON_RECU`;
lot 2C appends none).

**Check once, read-only, at the next deploy — the client's real address.**
Better Auth reads the client IP from `X-Real-IP` first (`advanced.ipAddress`
in `src/lib/auth-server.ts`). The live nginx site must set it from the
connection, otherwise a client can send its own header and dodge the sign-in
rate limit:

```bash
grep -n "X-Real-IP" /etc/nginx/sites-enabled/*   # expect: proxy_set_header X-Real-IP $remote_addr;
```

If the line is missing, add it inside the `location /` block (as in
`deploy/nginx.conf.example`), then `nginx -t && systemctl reload nginx`.

## The criteria workbook (chantier 2)

The interpretation criteria are **data**, not code: the deploy ships the
screens, the laboratory's workbook fills them. After a deploy that brings
chantier 2 for the first time:

1. sign in as an administrator on http://185.217.126.53/admin/import;
2. « Choisir le classeur .xlsx » → **Analyser**: read the counts (types,
   normes, critères) and the refused rows before anything is written;
3. leave « Créer les germes inconnus comme paramètres » ticked unless the
   laboratory wants to name them itself first;
4. **Importer**. Running the same file again writes nothing new — the import
   matches on the type's name, the germ (name or alias) and the norm version.

Nothing else is needed: `/admin/types-produits` then edits a criterion
without a deployment.

## Backups — non-negotiable

```bash
# /etc/cron.d/qualilab-backup — installed by vps-first-deploy.sh. cron.d
# lines carry the USER field; the job sources .env for DB_PASSWORD and logs
# into the backup directory (writable by the deploy user):
0 2 * * * qualilab bash -c 'cd /opt/qualilab && set -a && . ./.env && set +a && bash scripts/backup-db.sh' >> /var/backups/qualilab/backup.log 2>&1
```

- 30 days retention (`RETENTION_DAYS`), gzip-verified, refuses suspiciously
  small dumps. Only the dated dumps `qualilab_AAAA-MM-JJ_HHMM.sql.gz` rotate:
  a dump named by hand (`qualilab_avant-phase-9.sql.gz`) is never pruned.
  ⚠️ The script deployed before the gaps build pruned `qualilab_*.sql.gz`,
  which matches that restore point (taken 13/09/2026): it is deleted by the
  02:00 run once it is 31 days old (≈ 15/10/2026) unless the new script is
  deployed first — or the file is copied off the server / renamed out of the
  pattern (e.g. `restore-point_avant-phase-9.sql.gz`, then update the
  « Point de retour » section).
- **Copy the dumps off the machine**: a dead disk must not take the database
  and its backups together. The script does it when `BACKUP_REMOTE` is set in
  `.env` (otherwise the log says `offsite skipped (BACKUP_REMOTE not set)`),
  checks the remote size, prunes remote dumps older than `RETENTION_DAYS`,
  and logs `offsite ok: <name>` — or `offsite FAILED: …` with exit code 1 (the
  local dump is kept either way). Look for those lines in
  `/var/backups/qualilab/backup.log`.

  | Variable | Meaning |
  |---|---|
  | `BACKUP_REMOTE` | an rclone `remote:path` — **recommended: an rclone *crypt* remote** wrapping the storage (S3, B2, SFTP…), so names and content leave encrypted — or `user@host:/absolute/path` for rsync over SSH |
  | `BACKUP_SSH_KEY` | rsync form only: a key dedicated to backups (default `~/.ssh/qualilab_backup`) |
  | `BACKUP_GPG_RECIPIENT` | optional: encrypt each dump with gpg for this recipient before upload (`.sql.gz.gpg`); import the public key for the `qualilab` user, keep the private key off the VPS |
  | `RETENTION_DAYS` | days kept, here and off-site (default 30) |

  One-time setup, as the `qualilab` user (the cron user): either
  `rclone config` (storage remote, then a *crypt* remote on top of it), then
  `rclone lsd qualilab-crypt:` must answer; or `ssh-keygen -t ed25519 -f
  ~/.ssh/qualilab_backup -N ''`, install the public key on the backup host,
  create the remote directory and run `ssh -i ~/.ssh/qualilab_backup
  user@host true` once to accept the host key (cron runs with `BatchMode`).
  Then run the cron line by hand once and read `offsite ok`.
- **Restore from the off-site copy** (dead disk): fetch the dump, decrypt it
  if gpg was used (on the machine that holds the private key), then restore:

  ```bash
  rclone copy qualilab-crypt:dumps/qualilab_2026-10-12_0200.sql.gz /var/backups/qualilab/
  #   or: rsync -t -e "ssh -i ~/.ssh/qualilab_backup" user@host:/path/qualilab_2026-10-12_0200.sql.gz /var/backups/qualilab/
  #   gpg: gpg --output qualilab_2026-10-12_0200.sql.gz --decrypt qualilab_2026-10-12_0200.sql.gz.gpg
  DB_PASSWORD=... bash scripts/restore-db.sh /var/backups/qualilab/qualilab_2026-10-12_0200.sql.gz
  ```
- **Journal of the runs — « Sauvegardes » (lot 3C, RETOUR-LABO-28-10.md
  L2, Q97).** Every run, failed or not, appends one line to
  `/var/backups/qualilab/journal/backup-journal.csv` (`BACKUP_JOURNAL_DIR`
  to move it): date (UTC) ; statut ; fichier ; octets ; sha256 ; copie hors
  site ; message. The app mounts **only that directory, read-only**
  (`docker-compose.yml`: `${BACKUP_DIR:-/var/backups/qualilab}/journal:/app/backup-journal:ro`,
  `BACKUP_JOURNAL_PATH`) and shows the last 30 runs in Administration →
  « Sauvegardes », red when the last run failed, amber when it is older than
  26 h, with « Télécharger le suivi » (CSV). **Before the first
  `docker compose up` with this compose file**, create the directory as the
  cron user — otherwise Docker creates it owned by root and the script can no
  longer write its line:

  ```bash
  sudo -u qualilab mkdir -p /var/backups/qualilab/journal
  sudo -u qualilab bash -c 'cd /opt/qualilab && set -a && . ./.env && set +a && bash scripts/backup-db.sh'
  tail -n 2 /var/backups/qualilab/journal/backup-journal.csv   # the run just made
  ```

  Still open with the laboratory (R-19): where the off-site copy goes, who
  holds the key and the access, the maintenance window.
- **Test the restore once after setup** and note the date in this file:
  `./scripts/restore-db.sh /var/backups/qualilab/<dump>.sql.gz`
  — Last tested restore: **2026-08-26** (backup → restore → app healthy,
  7 users intact — done during the first deployment)

## Go-live — closing the demonstration posture

Until the recette the server deliberately runs in demo mode: the login page
lists the demo accounts and they all share the password `password`. Hiding
the panel (`NEXT_PUBLIC_DEMO_MODE=false`) is **cosmetic** — it does not
disable the accounts. The day real users start, in this order:

```bash
# 1. The lab's admin creates the REAL accounts in /admin/utilisateurs
#    (at least one real ADMIN — the next step refuses to run without it).
# 2. Ban every demo account and revoke their sessions:
bash scripts/disable-demo-accounts.sh
# 3. Hide the panel and rebuild:
sed -i 's/^NEXT_PUBLIC_DEMO_MODE=.*/NEXT_PUBLIC_DEMO_MODE=false/' .env
docker compose up -d --build
```

`disable-demo-accounts.sh` is idempotent and refuses to lock the lab out:
it exits with a clear message while no non-demo ADMIN exists.

**Since lot 2C (H1, Q81 — once deployed):** every account the administrator
creates in step 1, the real ADMIN included, carries « mot de passe à
changer »: the administrator hands over a temporary password, and at the
first sign-in the person lands on « Mon compte » and must choose their own
before anything else opens (every API answers 403 meanwhile). A reset by the
administrator sets it again and closes the person's sessions. Accounts that
existed before the deploy are not flagged (no UPDATE). Disable the demo
accounts — never reset them to « hand them over ».

## Time zone — Morocco's return to GMT (20/09/2026)

The container runs with `TZ=Africa/Casablanca` on a Node image whose ICU
data (tzdata 2026c) knows the return to permanent UTC; the application
formats and parses the laboratory's wall time independently of the device
(`src/lib/lab-time.ts`). What the application cannot fix: a PC or phone
whose operating system has not received the Morocco update shows a clock
one hour ahead of the legal time, and its users type that wrong hour.
**Before go-live, every PC and phone of the laboratory must have the
Windows / Android / iOS update that moves Morocco to GMT**, and Chrome must
be current. Check: the clock in the taskbar must match the time printed on
the reception queue.

**Check the server's own zone data after every image rebuild** (read-only,
HANDOFF §9 « Day cuts and stale tz data »). The day cuts of the dashboards
(`setHours(0, 0, 0, 0)`) follow the ICU data inside the Node image:

```bash
docker compose exec app node -e 'console.log(process.versions.tz)'
# → 2026c or later. 2026a / 2026b predate Morocco's return to GMT.
docker compose exec app node -e 'const d = new Date(); console.log(d.toISOString(), "|", d.toLocaleString("fr-FR", { timeZone: "Africa/Casablanca" }))'
# → both sides show the SAME hour (Morocco = UTC since 20/09/2026).
docker compose exec app node -e 'const d = new Date(); d.setHours(0, 0, 0, 0); console.log(d.toISOString())'
# → …T00:00:00.000Z — « aujourd'hui » starts at midnight UTC, not 23:00 the day before.
```

If any line is wrong, rebuild on a fresh base image (`docker compose build
--pull app`, then `bash scripts/deploy.sh`) and check again.

## Reboot — maintenance window

The VPS needs a reboot now and then (kernel updates: `/var/run/reboot-required`
exists). Do it outside the laboratory's hours, announced, in this order:

1. **Freeze writes, then back up.** `cd /opt/qualilab && docker compose stop app`,
   then run the backup by hand and read its last lines:
   `sudo -u qualilab bash -c 'cd /opt/qualilab && set -a && . ./.env && set +a && bash scripts/backup-db.sh'`
   → `backup ok: …` (and `offsite ok: …` when `BACKUP_REMOTE` is set). No
   « ok », no reboot.
2. **Reboot.** `sudo reboot`. The database comes back by itself
   (`restart: unless-stopped`); the app does **not**, because step 1 stopped
   it by hand.
3. **Start and check.** `cd /opt/qualilab && docker compose up -d`, then
   `curl -s localhost:3000/api/health` → `ok`, `docker compose ps` (db
   healthy, app up), `systemctl status fail2ban --no-pager`, and the
   tzdata check above. Sign in once and open a report PDF.
4. **Next morning: the 02:00 backup ran.** `tail -n 5 /var/backups/qualilab/backup.log`
   shows that night's `backup ok` (and `offsite ok`), and
   `ls -lt /var/backups/qualilab | head -3` lists the new dump.

## SSH — key login only, fail2ban

Password logins were open (~21 000 failed attempts a day on 08/10/2026).
`scripts/harden-ssh.sh` closes them, as root, from a session opened with a
key. It refuses to run while the operator's `~/.ssh/authorized_keys` holds no
key, and until the operator confirms a key login was tested in another
terminal (« yes », or `--i-tested-key-login`):

```bash
# From your PC, once: ssh-copy-id <user>@<server>; then open a NEW session
# with the key, keep it open, and on the server:
sudo bash /opt/qualilab/scripts/harden-ssh.sh            # --user <name> to check another account's keys
```

It writes `/etc/ssh/sshd_config.d/10-qualilab.conf` (`PasswordAuthentication
no`, `KbdInteractiveAuthentication no`, `PermitRootLogin prohibit-password`),
validates with `sshd -t` (and restores the previous file on failure), reloads
ssh (open sessions stay up), then installs fail2ban with an sshd jail (5
failures in 10 min → banned 1 h; `fail2ban-client status sshd`). Undo from
the provider's console if ever locked out:
`rm /etc/ssh/sshd_config.d/10-qualilab.conf && systemctl reload ssh`.
New servers get the same fail2ban jail from `provision-vps.sh`.

## Programme d'analyse (2026-10-06)

The deploy applies migration `20261006100000_programme` (additive: status
value PROGRAMME, columns on Sample and SampleParameter, indexes). Existing
lines keep working; a line received before the deploy sits in RECU and must
be programmed before the bench can start it. Create the account of the new
role once on production (demo during the recette: `param1` / Rachid Alaoui,
role PROGRAMMATEUR, via `/admin/utilisateurs` or `POST /api/admin/users`);
on go-live day create the real account like the others.

## Restoring a dump

`scripts/restore-db.sh <dump.sql.gz>` stops the app, **drops and recreates**
the database, loads the dump, then replays the pending migrations and starts
the app again. The recreation matters: a dump taken before a module existed
would otherwise leave that module's tables behind with no migration record,
and the next `docker compose up` would stop on « table already exists ».

## Point de retour — avant la phase 9 (2026-09-13)

Phase 9 changes the core model (série, natures, numbering). Before it
started, the version in production was frozen so the laboratory can go back
if the new circuit is not what they want:

- **Code:** git tag `v1.0-avant-phase-9` = branch `stable/v1.0-avant-phase-9`
  (commit `271b7a3`, deployed code identical to `0e2d493` plus docs).
- **Database:** `/var/backups/qualilab/qualilab_avant-phase-9.sql.gz` on the
  VPS (taken 2026-09-13 18:51, outside the 30-day rotation — do not delete).

To roll back (as root, on the VPS):

```bash
cd /opt/qualilab
sudo -u qualilab git fetch --tags
sudo -u qualilab git checkout v1.0-avant-phase-9
sudo -u qualilab docker compose up -d --build          # rebuilds the old image
DB_PASSWORD=... bash scripts/restore-db.sh /var/backups/qualilab/qualilab_avant-phase-9.sql.gz
```

The restore recreates the database from the dump, so the Phase 9 tables
disappear with it; `migrate deploy` then finds nothing pending on the old
code. To resume Phase 9 later: `git checkout master` and redeploy.

## Point de retour — avant la prise en charge libre (2026-10-13)

The laboratory decided on 13/10 that nobody assigns technicians any more
(« prise en charge libre », `PROGRAMME.md` §10). The version before that
change is kept so the laboratory can go back to the assignment on the
programme sheet if the shared bench does not suit them:

- **Code:** annotated git tag `v1.2-avant-sans-affectation` = commit
  `4b9c557` (master of 13/10), **pushed to origin**. Its message says how to
  go back.
- **Database:** `/var/backups/qualilab/qualilab_avant-sans-affectation.sql.gz`
  on the VPS, **taken just before the deploy** of the change. Its name is
  outside the rotation pattern `qualilab_????-??-??_????.sql.gz`, so
  `backup-db.sh` never prunes it — do not delete it. ⏳ Not taken yet on
  13/10: it is the first step of that deploy. As root, on the VPS:

  ```bash
  cd /opt/qualilab
  set -a && . ./.env && set +a
  docker compose exec -T db mysqldump --single-transaction --routines --triggers --no-tablespaces \
    -u qualilab -p"$DB_PASSWORD" qualilab | gzip > /var/backups/qualilab/qualilab_avant-sans-affectation.sql.gz
  gzip -t /var/backups/qualilab/qualilab_avant-sans-affectation.sql.gz \
    && zcat /var/backups/qualilab/qualilab_avant-sans-affectation.sql.gz | tail -n 1   # « -- Dump completed … »
  chown qualilab: /var/backups/qualilab/qualilab_avant-sans-affectation.sql.gz
  ```

To roll back (as root, on the VPS):

```bash
cd /opt/qualilab
sudo -u qualilab git fetch --tags
sudo -u qualilab git checkout v1.2-avant-sans-affectation
sudo -u qualilab docker compose up -d --build          # rebuilds the old image
```

**No migration is involved**, so the database restore is optional. The old
code reads a sample taken under the new rule as assigned to its holder (same
`Sample.technicianId` / `assignedAt` columns); a PROGRAMME sample still
« à prendre » (no technician) would need a technician picked on its
programme sheet, under the old rule, before its bench work. Restore the dump
(`DB_PASSWORD=... bash scripts/restore-db.sh
/var/backups/qualilab/qualilab_avant-sans-affectation.sql.gz`) only to undo
the data written since the deploy — it loses every result, report and
invoice entered after it. To resume the shared bench later:
`git checkout master` and redeploy.

## Point de retour — avant le lot 2 du 16/10 (2026-10-19)

Lot 2 (`RETOUR-LABO-16-10.md`, four waves, and lot 2C,
`RETOUR-LABO-19-10.md`) is the first deploy with migrations since 13/10:
six, additive — `20261019100000_retour_labo_16_10_terrain`
(`HandsState` + `ASEPTISEES`, `Sample.surfaceAreaNote`, `Sample.airExposureMin`),
`20261019110000_retour_labo_16_10_non_recu` (`EmailType` + `NON_RECU`),
`20261019120000_retour_labo_16_10_denomination` (`User.documentName`),
`20261019130000_retour_labo_16_10_client_a_completer` (`Client.toComplete`),
`20261019140000_retour_labo_16_10_famille_type_analyse` (`ProductType.natureId`),
and lot 2C's `20261020100000_retour_labo_19_10_comptes_clients`
(`User.mustChangePassword` BOOLEAN NOT NULL DEFAULT false,
`Client.fiscalId` / `Client.tradeRegister` VARCHAR(191) NULL — no enum
value, no UPDATE). The first five were rehearsed on 19/10 on a local copy
at the production schema (no row changed, the Docker `migrate` command
included); the sixth was applied to the local development copy on 20/10
(re-run the rehearsal with all six before the window — « Lot 2 du 16/10 »
step 0). ⏳ Not deployed: the tag
and the dump below are the first steps of that deploy — the whole order,
its gates and checks, and the reprise F3 that follows are in « Lot 2 du
16/10 » below.

- **Code:** annotated git tag `v1.4-avant-lot2-16-10` = commit `a1ad186`
  (what production runs: `52e0d27` plus documents), **pushed to origin**.
- **Database:** `/var/backups/qualilab/qualilab_avant-lot2-16-10.sql.gz`,
  taken with the app stopped (`docker compose stop app`), just before
  `scripts/deploy.sh` — same commands as the 13/10 dump above, with this
  name; outside the rotation pattern, do not delete it.

**Expected in `docker compose logs migrate`:** six « Applying migration »
lines (five `20261019…`, then `20261020100000_retour_labo_19_10_comptes_clients`),
then « All migrations have been successfully applied. »
and exit 0. Two lines « prisma:warn Prisma failed to detect the
libssl/openssl version… Please manually install OpenSSL » come before them:
**harmless** — the build stage (`node:22-slim`) has no `openssl` binary
for Prisma to read its version from, and the migrations apply all the same
(rehearsed 19/10 with this exact command). The same warning shows during
`next build`. (Silencing it means `apt-get install -y openssl`
in the build stage — an image change, not part of this deploy.)
*Since lot 2E (24/10) the image installs `openssl` in its `deps` and
`build` stages: from that deploy on, the two lines no longer appear (see
« Lot 2E » below).*

**Rollback — code only, or with the dump.** The new columns are harmless
to the old code (it rendered all 92 local reports identically on the
migrated schema), but two migrations **append enum values**, and the old
Prisma client refuses to read a row holding one: `Sample.handsState =
'ASEPTISEES'` (written by the first hands line entered with that state —
the state is required since this lot) and `EmailLog.type = 'NON_RECU'`
(written by the first « Non reçu au laboratoire » cancellation, even when
the send is only simulated). Either one breaks `/admin/envois` (the whole
EmailLog list) or every screen and document that reads that sample
(reception, protocole, correction) on the old code. So, as root, on the VPS:

```bash
cd /opt/qualilab
set -a && . ./.env && set +a
docker compose exec -T db mysql -u qualilab -p"$DB_PASSWORD" qualilab -e \
  "SELECT COUNT(*) FROM Sample WHERE handsState='ASEPTISEES'; SELECT COUNT(*) FROM EmailLog WHERE type='NON_RECU'"
```

- **Both 0 — code-only rollback is allowed:**
  `sudo -u qualilab git fetch --tags && sudo -u qualilab git checkout v1.4-avant-lot2-16-10 && sudo -u qualilab bash scripts/deploy.sh`.
  The six migrations stay applied; the old code ignores the new columns.
  Lot 2C's three columns change nothing for it: an IF / RC frozen in
  `Invoice.clientSnapshot` is an extra JSON key the old reader skips, and
  an account still flagged « mot de passe à changer » simply signs in as
  before (the flag is back in force if lot 2C is redeployed).
- **Either one above 0 — restore the dump:** check the tag out **first**
  (so the restore does not replay the new migrations), then
  `DB_PASSWORD=... bash scripts/restore-db.sh /var/backups/qualilab/qualilab_avant-lot2-16-10.sql.gz`
  and `sudo -u qualilab bash scripts/deploy.sh`. **This loses everything
  entered since the deploy** (samples, results, reports, invoices): say so
  to the laboratory before doing it.

To resume lot 2 later: `git checkout master` and redeploy.

## Lot 2 du 16/10 — deploy order, checks, reprise F3 (rehearsed 19/10; deployed 21/10, F3 and D-19 run 23/10)

**Done.** Deployed on 21/10 ~21:55 (server time): production runs `4946ec3`
(six migrations applied, row counts unchanged, health ok, read-only smoke
21/21). Steps 5 and 6 ran on 23/10 through the application's own routes
as the demo administrator, each after a labelled dump: the reprise F3
(`qualilab_avant-reprise-F3-2310.sql.gz`; 820 criteria, 46 families
filled, the next analysis plans nothing) and D-19
(`qualilab_avant-D19.sql.gz`; 28 food parameters MICRO → CHIMIE —
production's catalogue was not the local copy's). The steps below stay as
the record of that deploy; the next one is « Lot 2E ».

Branch `lot2-retour-16-10` (`RETOUR-LABO-16-10.md` §4 « État au 19/10 »):
the four waves (`9770bb0`, `d7b8750`, `124af3a`, `b898586`), the final
verification's fixes (`d9dcd2d`), and since 20/10 **lot 2C**
(`RETOUR-LABO-19-10.md`: migration `c5db24e`, H1 `7b1b540`, H2 / H3
`f057892`, H4 `a83ec7e`, D-15–D-18 `5666f3b`, D-19 `1cb4a4f`) — six
additive migrations (listed in the section above) — and since 21/10 the
debts closed before the deploy (`0c8bd0d` money's thousands separator,
`e224170` D-09, `7c35cfe` the reception's « Annuler », `7490af8` D-19's
concurrent edit, `287ed6a` the server's idle bound Q82, `533d56c` B2,
`e879e21` early alerts, `eeb9de6` a11y — TESTPLAN V18, **no new
migration**: still six). **One deploy carries the four waves, lot 2C and
the 21/10 batch**, so it carries the preconditions of waves 2 and
3, lot 2C's go-live steps (H1, D-19) and step 2's `UPDATE Session` (Q82).
The owner decided on 21/10 to deploy after every build, then test on
production: this deploy is the next step. Rehearsed on 19/10 (the first five
migrations) on a local copy at the
production schema (34 migrations): `npx prisma migrate deploy`, then the
compose `migrate` command run from an image built out of `git archive HEAD`
— no row changed in any of the 44 tables (every row hashed before / after),
the appended enum values keep the stored positions, the 92 local reports
render byte-identical to `master`'s, 84 pages and PDFs answer 200 on a
standalone production build. No change to `package*.json`, `Dockerfile`,
`docker-compose.yml`, `.env.production.example` or `scripts/*.sh`: **no new
environment variable**.

### 0. Before the window — the gates (owner)

- **Committed** (19/10 `d9dcd2d`; lot 2C 20/10 and the 21/10 batch,
  commits above; pushed 21/10). Gates again on the branch's head:
  `npx tsc --noEmit -p .`, `npx eslint src`, `npx vitest run`,
  `npm run build` (green on 21/10: 0 / 0 / 133 files, 2 695 tests / 94
  pages). **Rehearse again with the six migrations** on a
  local copy at the production schema (the 19/10 procedure:
  `npx prisma migrate deploy`, then the compose `migrate` command from an
  image built out of `git archive HEAD`; every row hashed before / after).
  The sixth only adds three columns, but the rehearsal is what the restore
  point relies on.
- **Wave 2 (A1, B1).** The laboratory answered the re-ask 2.1 (hands'
  states) and 2.6 (« Heure de prélèvement inconnue du client »), **or** the
  owner decided in writing to ship the proposals — recorded in HANDOFF §9
  and PROGRESS. Each is a one-line switch (`HANDS_STATE_CHOICES` in
  `labels.ts`, `SAMPLING_TIME_UNKNOWN.allowed` in `serie-input.ts`).
- **D1 — reopen and cancel open to the validateur and the Direction.** Named
  accounts exist for the people who sign, with at least one real ADMIN;
  `bash scripts/disable-demo-accounts.sh` has run (« Go-live » above);
  `NEXT_PUBLIC_DEMO_MODE=false` is in `.env` **before** the build of step 2
  (the build bakes it in). Hiding the panel alone leaves the demo accounts
  open.
- **E4 — merges open to the gestionnaire commercial.** The owner's decision
  on `Invoice.clientSnapshot` for the invoices issued before 10/10 (HANDOFF
  §9 « Billing »), written there.
- **Q131, Q132, Q133** (`NEEDEDINFO.md` §1b): the defaults built ship unless
  the owner says otherwise.
- **Read-only, on production — the largest criteria grid.** « Familles &
  critères » saves a family's whole grid, active rows and inactive ones,
  capped at 1000 rows (`CRITERIA_GRID_MAX_ROWS`). Locally the largest is 346
  after the reprise. As root, in `/opt/qualilab`:

  ```bash
  set -a && . ./.env && set +a
  docker compose exec -T db mysql -u qualilab -p"$DB_PASSWORD" qualilab -e \
    'SELECT pt.name, COUNT(*) AS n FROM `Criterion` c JOIN `ProductType` pt ON pt.id = c.productTypeId GROUP BY pt.id, pt.name ORDER BY n DESC LIMIT 5'
  ```

  Every count at most 1000, and at most 500 for a hands, surface, water or
  air family (the reprise F3 keeps each copied criterion's deactivated
  original in the same family, so such a grid can double). Otherwise stop:
  the cap is raised first. Not checked yet (no production access on 19/10).
- **Tell the laboratory, in writing, before the deploy:**
  - the T° ambiante is required on every visit sample, air included (A5);
  - at the counter « Prélevé le » **and** « Arrivé le » are required (B1),
    with the box « Heure de prélèvement inconnue du client » if 2.6 ships;
  - the hands' state is required (A1); the packaging question is gone (B3);
  - « Valider » no longer sends the report: « Valider et envoyer », or
    « Envoyer au client » later from « Validés — à envoyer » (D2);
  - reopening a report and cancelling a sample in analysis: validateur,
    Direction, admin (D1); merging a duplicate: the gestionnaire commercial
    too (E4); the réception and the préleveur create a client (E1);
  - changing a family on the programme removes its analyses (F6); after the
    programme only the responsable des paramètres changes analyses (F8);
  - reprinted protocoles and bons change wording (« Technicien de QUALILAB
    'X.NOM' », « mains en cours de travail », « Boîte exposée 30 min », no
    « analysé avec l'accord de »);
  - every page or phone opened before the deploy must be reloaded, and a
    visit in progress on a phone is submitted **before** the deploy (the old
    page sends no ambient temperature and is refused afterwards);
  - lot 2C: each new account, and each account whose password the
    administrator resets, chooses its own password at its first sign-in
    (H1); the client fiche has « IF » and « RC » next to the ICE, exported
    with the invoices (H2), and each address « Tout le client » or one site
    (H3); invoices and credit notes have a second button « PDF par
    paramètre » (H4); « Analyse sensorielle » removes the family's analyses
    on the programme sheet and says so (D-16);
  - the sign-out after inactivity, now on the server too: « Après la mise
    à jour, rechargez chaque onglet ouvert (ou reconnectez-vous) ; une
    session inactive depuis plus de 35 minutes est désormais fermée par le
    serveur. » (a tab opened before the deploy keeps the old page, which
    never reports a long entry to the server: its save would be refused
    after 35 minutes without a request).
- Outside the laboratory's hours.

### 1. Restore point (development machine)

```bash
git tag -a v1.4-avant-lot2-16-10 a1ad186 -m "Version stable avant le lot 2 du 16/10 et le lot 2C (6 migrations additives) — retour : DEPLOY.md « Point de retour — avant le lot 2 du 16/10 »"
git push origin v1.4-avant-lot2-16-10
git checkout master && git merge --ff-only lot2-retour-16-10 && git push origin master
```

`a1ad186` is what production runs: `52e0d27` plus documents
(`52e0d27..a1ad186` touches only `.md` files, checked 19/10).

### 2. On the VPS, as root

```bash
cd /opt/qualilab
sudo -u qualilab git rev-parse --short HEAD                     # → a1ad186 (52e0d27 if the documents were never pulled: same code)
set -a && . ./.env && set +a
docker compose exec -T db mysql -u qualilab -p"$DB_PASSWORD" qualilab -e \
  "SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY migration_name DESC LIMIT 1; SELECT COUNT(*) FROM _prisma_migrations WHERE finished_at IS NULL"
# → 20261013100000_retour_labo_1210 (finished) and 0 — anything else: stop
docker compose exec -T db mysql -u qualilab -p"$DB_PASSWORD" qualilab -e \
  'SELECT (SELECT COUNT(*) FROM `Sample`) s, (SELECT COUNT(*) FROM `Serie`) se, (SELECT COUNT(*) FROM `Report`) r, (SELECT COUNT(*) FROM `Client`) c, (SELECT COUNT(*) FROM `User`) u, (SELECT COUNT(*) FROM `EmailLog`) e, (SELECT COUNT(*) FROM `ProductType`) pt, (SELECT COUNT(*) FROM `Criterion`) cr'
# → write the eight counts down
sudo -u qualilab git pull --ff-only
sudo -u qualilab docker compose build                           # the old app keeps serving meanwhile
docker compose stop app                                         # freeze writes
docker compose exec -T db mysqldump --single-transaction --routines --triggers --no-tablespaces \
  -u qualilab -p"$DB_PASSWORD" qualilab | gzip > /var/backups/qualilab/qualilab_avant-lot2-16-10.sql.gz
gzip -t /var/backups/qualilab/qualilab_avant-lot2-16-10.sql.gz \
  && zcat /var/backups/qualilab/qualilab_avant-lot2-16-10.sql.gz | tail -n 1   # « -- Dump completed … »
chown qualilab: /var/backups/qualilab/qualilab_avant-lot2-16-10.sql.gz
docker compose exec -T db mysql -u qualilab -p"$DB_PASSWORD" qualilab -e \
  "UPDATE Session SET updatedAt = UTC_TIMESTAMP(3) WHERE expiresAt > UTC_TIMESTAMP(3)"   # the app is stopped: now, never after the next line
sudo -u qualilab bash scripts/deploy.sh   # up -d --build (cached) → migrate → app → health → prune
```

The dump's name is outside the rotation pattern; copy it off the machine
too when `BACKUP_REMOTE` is set (« Backups » above).

**The `UPDATE Session` line (idle sign-out on the server, 21/10).** From
this deploy on, the server closes a non-préleveur session idle for 35
minutes, read from `Session.updatedAt` (HANDOFF §3). The old code wrote that
stamp once a day, so without the line every staff session would be closed
at its first request after the deploy, a person still at work included.
It runs while the app is stopped, right before `deploy.sh`: the first
request the new code serves deletes the session it judges idle, and an
UPDATE run afterwards cannot bring it back. It is safe — the old code's
refresh only ever sets `updatedAt` to now — and changes nothing else (a
session the browser left idle is still closed by the browser on arrival,
or by the server 35 minutes later).

### 3. Checks right after

```bash
docker compose ps -a migrate                       # Exited (0)
docker compose logs migrate | tail -25             # six « Applying migration » (five `20261019…`, one `20261020100000…`), then « All migrations have been successfully applied. »
curl -s localhost:3000/api/health                  # {"status":"ok","database":"connected"}
docker compose exec -T db mysql -u qualilab -p"$DB_PASSWORD" qualilab -e \
  "SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations WHERE migration_name LIKE '20261019%' OR migration_name LIKE '20261020%'"
# → 6 rows (five 20261019…, 20261020100000_retour_labo_19_10_comptes_clients), finished_at set, rolled_back_at NULL
docker compose exec -T db mysql -u qualilab -p"$DB_PASSWORD" qualilab -e \
  "SHOW COLUMNS FROM User LIKE 'mustChangePassword'; SHOW COLUMNS FROM Client LIKE 'fiscalId'; SHOW COLUMNS FROM Client LIKE 'tradeRegister'; SELECT COUNT(*) FROM User WHERE mustChangePassword = 1"
# → tinyint(1) NOT NULL default 0 · varchar(191) NULL · varchar(191) NULL · 0 (no account flagged by the migration)
docker compose exec -T db mysql -u qualilab -p"$DB_PASSWORD" qualilab -e \
  "SHOW COLUMNS FROM Sample LIKE 'handsState'; SHOW COLUMNS FROM EmailLog LIKE 'type'"
# → enum('LAVEES','NON_LAVEES','ASEPTISEES') · enum('RAPPORT','ALERTE_CONTAMINATION','DESTRUCTION','NON_RECU')
docker compose logs app --since 10m                # no error
```

- The eight counts of step 2 again: equal.
- The two « prisma:warn … openssl » lines before the migrations are
  expected (section above) — for this deploy only: lot 2E's image no
  longer prints them.
- The image was rebuilt: run the tzdata check of « Time zone ».

### 4. Five-minute check — the owner, with their own accounts

- The demo panel is absent from the login page and a demo account cannot
  sign in.
- Each role's dashboard opens.
- An **old report** downloads with the 13/10 layout (« Lieu du
  prélèvement », « Dates Prod / Dates Exp », « … à HHhMM », the préleveur's
  full name) — and so does its duplicata.
- An old protocole and an old bon reprint with the new wording (the
  denomination, « mains en cours de travail », « Boîte exposée 30 min »).
- **The 21/10 batch (V18), in five minutes:** someone signed in before the
  deploy who reloads within 35 minutes is still signed in (step 2's
  `UPDATE Session` ran in time); a « TEST UI » invoice above 1 000 DH reads
  « 1 800,00 DH »-style figures on its page and in both PDFs (« PDF » and
  « PDF par paramètre »), never « 1800,00 »; /admin/envois opens, an alert
  without a report links to its sample or reads « non rattaché »; a
  /admin/parametres save answers 200 (or 409 « Recharger » if the row
  changed since the form opened); /validation/[id] of a sample with typed
  results shows « Saisi par … le … ».
- Then the production lines of `TESTPLAN.md` V16, V17 and V18, on « TEST UI
  2026-10-06 Traiteur », « TEST UI V16 … », « TEST UI V17 … » and
  « TEST UI V18 … » data only (V17-H1: a test account created after the
  deploy chooses its password first; V18-E: on a test account, never by
  ageing a real person's session).

### 5. Reprise F3 — « Catalogue de l'ancien logiciel » (operator, after the deploy)

The criteria of the hands, surface, water and air families **start to
apply the moment they are imported**, samples already at the bench
included. Run it outside the laboratory's hours, once the bench confirms
that no MAINS, SURFACE, EAU or AIR sample is in progress. The production
path was replayed once on 19/10 on a local schema rebuilt to production's
01/10 state (`HANDOFF.md` §8, wave 4).

1. **Restore point.** The code does not change: tag the deployed commit
   (proposed name `git tag -a v1.5-lot2-16-10 <commit> -m "Lot 2 du 16/10 en
   production, avant la reprise F3"`, then `git push origin
   v1.5-lot2-16-10`). On the VPS: `docker compose stop app`, a second
   labelled dump with the commands of step 2 and the name
   `qualilab_avant-reprise-F3.sql.gz` (`gzip -t`, « -- Dump completed »,
   `chown`), then `docker compose start app`.
2. **Files.** The three CSV of `legacy-export/` on the development machine
   (outside the repo, written by `scripts/legacy/extract-legacy.py`):
   `regulations.csv`, `types.csv` (its `echantillon` column is the type
   d'analyse), `criteria.csv`. As an ADMIN: `/admin/import` → « Catalogue de
   l'ancien logiciel » → the three files; leave « Créer les paramètres
   inconnus du catalogue… » ticked.
3. **Analyser.** Nothing is written. Read « Reprise du 16/10 »: types
   d'analyse, « Critères rattachés » (copies, old rows to deactivate,
   collisions), « Familles remplies », « Familles encore vides », the
   tolerances c without meaning to clear, « Paramètres à créer » (alert,
   « sans prix », look-alikes), « Familles modifiées à la main — non
   reprises », the food parameters left without criteria, and the samples in
   progress whose verdict changes.
4. **Aliases for the look-alikes.** For each « Ressemble à « X » » under
   « Paramètres à créer »: if it is the same germ, add the name to the
   existing parameter's « Autres libellés » in `/admin/parametres`, then
   **Analyser** again — it is no longer created. Distinct germs are confirmed
   at step 6.
5. **Samples in progress.** When the analysis counts samples whose verdict
   changes (« commencent à être jugés » / « perdent leurs critères », by
   status), check each one with the bench first. Best: zero.
6. **Importer…** The confirmation repeats the samples in progress (« J'ai
   vérifié ces échantillons avec la paillasse : importer quand même. ») and
   the look-alikes left (« Ce sont des germes distincts : les créer. »);
   **Importer** writes the analysed plan in one transaction, journalled
   `LEGACY_CATALOGUE_REPRISE` per family. A 409 « relancez l'analyse » means
   the catalogue changed since the analysis (another tab, another admin):
   nothing was written — analyse again, then import.
7. **Analyser once more: it must plan nothing** (no family, criterion, copy,
   link, parameter nor c to clear) — the reprise is idempotent.
8. **Afterwards.** In `/admin/utilisateurs`, check each préleveur's
   « Dénomination sur les documents » (left empty, it is computed from the
   name: « Technicien de QUALILAB 'I.NOM' »). Send the laboratory the list
   « Familles actives encore sans critère » — outside the repo (some families
   carry a client's name).

To undo the reprise only: restore `qualilab_avant-reprise-F3.sql.gz` with
`scripts/restore-db.sh` (the code stays; everything entered since is lost).

### 6. D-19 — chemistry parameters filed as microbiology (operator, after the deploy, before go-live)

Lot 2C's screen « Reclasser plusieurs paramètres » (/admin/parametres,
ADMIN) moves a ticked set of parameters to another domain in one
transaction, one `PARAMETER_UPDATED` per parameter (`RETOUR-LABO-19-10.md`
D-19). The local copy was reclassified with it on 20/10 (293 food
parameters MICRO → CHIMIE, 62 left in MICRO). Production very likely holds
the same rows. **Never by an UPDATE**: only the screen writes.

1. **The owner's review first:** `backups/D-19-parametres-a-reclasser-2026-10-20.md`
   (outside the repo: the list, the names not to tick, the procedure in
   French) — 59 names to leave in microbiology in production (53 germs and
   6 to confirm with the laboratory; the file's 3 other rows are local test
   germs). Nothing is run before that review.
2. **Read-only list, then an offline check.** On the VPS:
   `docker compose exec -T db mysql -B -N -u qualilab -p"$DB_PASSWORD" qualilab -e "SELECT name FROM AnalysisParameter WHERE category='ALIMENTAIRE' AND family='MICRO' ORDER BY name" > d19-prod-noms.txt`;
   on the development machine `node .ui-tests/d19-compare-names.mjs d19-prod-noms.txt`
   prints N (the list), the names to untick and X (to move), and **stops on
   any name unknown to the 20/10 list** — such a parameter is judged (germ
   or chemistry) before anything is ticked. Same catalogue as the local
   copy: N = 352, 59 to untick, X = 293.
3. **Restore point:** tag the deployed commit and take a labelled dump with
   the commands of step 2 (proposed name `qualilab_avant-D19.sql.gz`;
   `gzip -t`, « -- Dump completed », `chown`). Outside the laboratory's
   hours.
4. **The screen** (ADMIN, /admin/parametres): « Reclasser plusieurs
   paramètres », Catégorie « Alimentaire » + Domaine « Microbiologie »,
   **empty search**, « Tout cocher (N) » — N as the script said; untick the
   listed names one box at a time (a search may find a row, but never « Tout
   cocher » / « Tout décocher » while a search is active, and never tick
   through a short search such as « pH », « Cu », « As », « PCR »); empty
   the search, « Passer en Physico-chimie (X) »; the dialog says X, none
   refused, no listed name in it; « Confirmer (X) ». A refusal (409) writes
   nothing. Any gap: « Annuler », start again.
   **Tabs opened before the deploy:** before the reclassification, close
   or reload every /admin/parametres tab opened before the deploy. Such a
   tab can no longer save anything (409 « Cette page date d'avant la
   dernière mise à jour du logiciel… », `isOutdatedFormSave`), but
   reloading it avoids the surprise; a form opened after the deploy and
   saved after the reclassification gets 409 « Ce paramètre a été modifié
   entre-temps… » and « Recharger » (since 21/10).
5. **Afterwards:** Alimentaire + Microbiologie lists N − X rows (59 if the
   catalogue is the same); /admin/journal shows X « Paramètre modifié » of
   the same minute, and no other « Paramètre modifié » whose « après »
   domain differs from the target. To undo: the same screen the other way, or the dump (it
   loses everything entered since).

### 7. Rollback of the deploy

« Point de retour — avant le lot 2 du 16/10 » above: first the two counts
(`ASEPTISEES`, `NON_RECU`); both 0 → code only; otherwise check the tag out
**then** restore the dump — it loses everything entered since the deploy.

## Lot 2E (23–24/10) — deploy, then the reprise (f), then « Scinder par domaine »

Branch `lot2-retour-16-10` after `8454894` (= production's `4946ec3` +
documents): `236bf44` report numbers from the counter `RAPPORT`, `552c656`
the bench (« Saisi par », the technician's screens without the client —
re-ask 2.15 —, « Reprendre » — 2.13), `504f17f` « toute la série » at the
validation desk (2.16), `b1b8978` misc (the sign-in notice of a session
closed on purpose, the dialogs' labels, screen figures, **`openssl` in the
image**), `1130492` « Scinder par domaine », `8ad569f` the old software's
deleted rows (OBSOLETE = 2) and the reprise's step (f), then the documents
(`HANDOFF.md` §8 « 2026-10-24 », `TESTPLAN.md` V19). **No migration, no new
environment variable**; no change to `package*.json`, `docker-compose.yml`
or `scripts/*.sh`. The `Dockerfile` installs `openssl` in its `deps` and
`build` stages: the first rebuild re-runs `apt-get` and `npm ci` there
(network needed, as `npm ci` already did), and the two « prisma:warn …
openssl » lines are gone from the build and `migrate` logs.

The three re-ask proposals ship **on** (`src/lib/lab-proposals.ts`,
`HANDOFF.md` §9): should the laboratory answer otherwise, flip the switch
and redeploy — no row is rewritten.

### 0. Before the window

- Gates on the branch's head (green on 24/10: `npx tsc --noEmit -p .` 0,
  `npx eslint src` 0, `npx vitest run` 149 files / 2 971 tests,
  `npm run build` OK).
- Tell the laboratory (if anyone works in it by then): a technician's
  screens no longer name the client; « Reprendre » on a colleague's
  sample; « Valider la série » / « Envoyer la série au client » at the
  validation desk; a session the administrator closes now says why at the
  next sign-in.
- Outside the laboratory's hours.

### 1. Restore point

- **Code:** tag `v1.5-lot2-16-10` already marks what production runs
  (`4946ec3`); nothing else to tag. Then, on the development machine:
  `git checkout master && git merge --ff-only lot2-retour-16-10 && git push origin master`.
- **Database:** `/var/backups/qualilab/qualilab_avant-lot2e.sql.gz`, taken
  with the app stopped, right before `deploy.sh` (the commands of « Lot 2
  du 16/10 » step 2 with this name: `gzip -t`, « -- Dump completed »,
  `chown qualilab:`).

### 2. On the VPS, as root

As « Lot 2 du 16/10 » step 2, without the `UPDATE Session` line (the idle
stamp is already written by the code in production): `git rev-parse --short
HEAD` → `8454894` (or `4946ec3`: same code); the last migration
`20261020100000_retour_labo_19_10_comptes_clients`, none unfinished; the
eight counts written down; `git pull --ff-only`; `docker compose build`;
`docker compose stop app`; the dump of step 1; `bash scripts/deploy.sh`.

### 3. Checks right after

```bash
docker compose ps -a migrate                       # Exited (0)
docker compose logs migrate | tail -10             # « No pending migrations to apply. » — and no « prisma:warn … openssl »
curl -s localhost:3000/api/health                  # {"status":"ok","database":"connected"}
docker compose logs app --since 10m                # no error
```

- The eight counts again: equal.
- The image was rebuilt: the tzdata check of « Time zone ».
- `TESTPLAN.md` V19 « The deploy ».

### 4. The reprise (f) — the old software's deleted rows (operator, right after the deploy)

**Before any split** (rehearsed on the local copy 24/10,
`backups/operations-locales-2026-10-24.md`, outside the repo): step (f)
never touches a family whose grid was saved by hand, and a split counts as
such for **both** halves — split first, and the deleted rows of the split
families would stay active (on the local copy one such row, a
staphylococcus criterion, would have).

1. `docker compose stop app`, a labelled dump
   `qualilab_avant-reprise-f.sql.gz` (the commands of step 1),
   `docker compose start app`.
2. As an ADMIN, `/admin/import` → « Catalogue de l'ancien logiciel » → the
   three CSV of `legacy-export/` (`regulations.csv`, `types.csv`,
   `criteria.csv`; « Créer les paramètres inconnus… » ticked, as for F3)
   → **Analyser**. Read « Lignes supprimées dans l'ancien logiciel : N à
   désactiver dans K familles » (≈ 268 rows expected — the 23/10 count of
   deleted rows F3 imported active), the samples in progress (expected 0)
   and « laissées actives » (expected none: nothing is split yet).
3. **Importer…**: one transaction; it only deactivates (never deletes) and
   clears what « tolérance c sans objet » lists; journal
   `LEGACY_CATALOGUE_REPRISE` with `retired` per family. A 409 « relancez
   l'analyse »: nothing written — analyse again.
4. **Analyser** once more: « 0 à désactiver », nothing else planned. The
   Listeria row (NM ISO 11290-2:2017, m = 100) of « PRODUITS CUITS A BASE
   DE VOLAILLE … PANES CUITS » is inactive.

To undo it only: restore `qualilab_avant-reprise-f.sql.gz`.

### 5. « Scinder par domaine » — the six merged families (operator, after step 4)

As an ADMIN, on each family's page (`/admin/types-produits/[id]`), card
« Scinder par domaine » → read the preview (rows and germs that leave, the
proposed name and type d'analyse, no refusal, the amber warnings) →
« Scinder (N critères) ». The six families: **AUTRES** (its physico-chimie
leaves: ≈ 299 rows into « AUTRES — physico-chimie »), **HUILE** (its
microbiology leaves), **FARINE DE POISSON** (its microbiology leaves), and
the three families named after a client listed in
`backups/operations-locales-2026-10-24.md` (outside the repo — one of them
inactive: the new family is inactive too; one water family is left with
no criterion, for the laboratory to fill or archive). A refusal (409:
changed since the preview, open samples that would lose a criterion — the
list says which, a name taken) writes nothing: settle it, reopen the card.

Then:
- `/admin/import` → **Analyser** again: « 0 à désactiver » and **no family
  « laissée telle quelle »**.
- If the laboratory confirms it: « Réglementation » 1895 (« Critères
  clients ») on « AUTRES — physico-chimie » (the split copies the source's
  regulation).
- `TESTPLAN.md` V19 production lines, « TEST UI » data only. The série's
  check approves **one 2-sample « TEST UI V19 » série only**: every approval
  uses up a number of the laboratory's official RAP sequence (numbers are
  never reused) — write the numbers down.

### 6. Rollback

Code only is safe: lot 2E writes no value the previous code cannot read
(`Counter` rows of kind `RAPPORT` — `kind` is a string, the old code reads
the reports' highest number instead —, `Verification` markers, a journal
code it shows raw, `viaSerie` keys, criteria deactivated or copied through
existing columns). `sudo -u qualilab git fetch --tags && sudo -u qualilab
git checkout v1.5-lot2-16-10 && sudo -u qualilab bash scripts/deploy.sh`.
The reprise (f) and the splits stay (data); undo them with their dumps
(steps 4 and 1), which lose everything entered since.

## Lot 3 (01/11) — the laboratory's answers of 28/10: deploy, the owner's settings, S3

Branch `lot2-retour-16-10` after `8970d0a`: lot 3A `ec792dc` (réception,
comptoir, rapport), lot 3D `cd9837c` (Achat & Stock), the documents
`78ebd20`, the merges of lot 3B `0d6ebc7` (paillasse), lot 3C `7082811`
(réception, rapport, exports, exploitation) and lot 3E `5f78071` (rapport
ONSSA), then the integration's documents (`HANDOFF.md` §8 « 2026-11-01 —
lot 3 », `TESTPLAN.md` V21). Production runs `e8cbfe1`.

**Eight additive migrations**, applied by the image's `migrate` service
(`prisma migrate deploy`): `20261101200001_lot3b_alerte_sans_critere`,
`20261101200002_lot3b_dilution_saisie`,
`20261101300000_lot3c_reception_rapport_exports`,
`20261101300001_lot3c_images_figees`, `20261101300002_lot3c_delai_par_type`,
`20261101400000_lot3d_achat_stock` (its only MODIFY adds `ANNULEE` to
`PurchaseInvoice.status`), `20261101400001_lot3d_retenue_base_attestation`,
`20261101500000_lot3e_rapport_onssa`. New columns are nullable or have a
default; new tables (`AlertCopyAddress`, `AlertCopyClient`,
`ReportImageArchive`, `AchatStockSettings`, `PurchasePayment`,
`OnssaProductGroup`) start empty. **What the migrations switch on by
themselves:** `LabSettings.dueDaysMicro = 5`, `dueDaysChimie = 7` (K5 — the
programme sheet proposes « à rendre le », step 4).

**Changed outside `src/`:** `docker-compose.yml` (the app gets
`BACKUP_JOURNAL_PATH` and a read-only mount of
`${BACKUP_DIR:-/var/backups/qualilab}/journal`), `scripts/backup-db.sh`
(one journal line per run, exit code unchanged), `.env.example`
(`EMAIL_FROM` example, a real mailbox), the new
`scripts/s3-contamination-alerts.mts`. No new package.

The unconfirmed behaviours ship **behind switches** (`src/lib/lab-proposals.ts`,
`HANDOFF.md` §9 « Lot 3 — switches and hypotheses »): flip one and redeploy
— no row is rewritten.

### 0. Before the window

- Gates on the branch's head (green on 01/11: `npx tsc --noEmit -p .` 0,
  `npx eslint src` 0, `npx vitest run` 188 files / 3 442 tests,
  `npm run build` OK; e2e v16-1 → v20 and `v21-lot3-local.mjs` 123/123 on
  the local copy).
- **The owner decides first:** `Invoice.clientSnapshot` (`HANDOFF.md` §9 —
  the prerequisite of I5, the gestionnaire attaching a client as a site);
  L1's values for the report-reading roles only (R-21); keep or empty the
  K5 proposal (step 4).
- Tell the laboratory what changes for them (`RETOUR-LABO-28-10.md` §9):
  the T° au prélèvement now required at the visit for a food, a water, a
  surface (a blocking rule on the phones); « Prélevé le » optional at the
  counter; « Tous exploitables et bien identifiés »; the first send of a
  report is the validator's / the Direction's; the note of an analysis is
  internal; the bench's « Dilution lue », quick buttons, « précédent /
  suivant »; Achat & Stock (HT / TVA, payments, journals, imports); the
  ONSSA screen.
- Outside the laboratory's hours.

### 1. Restore point

- **Code:** `git tag v1.6-avant-lot3 e8cbfe1 && git push origin v1.6-avant-lot3`
  (what production runs); then `git checkout master && git merge --ff-only
  lot2-retour-16-10 && git push origin master`.
- **Database:** `/var/backups/qualilab/qualilab_avant-lot3.sql.gz`, taken
  with the app stopped, right before `deploy.sh` (the commands of « Lot 2
  du 16/10 » step 2 with this name: `gzip -t`, « -- Dump completed »,
  `chown qualilab:`).

### 2. On the VPS, as root

- `sudo -u qualilab git rev-parse --short HEAD` → `e8cbfe1`; the last
  migration `20261020100000_retour_labo_19_10_comptes_clients`, none
  unfinished; the eight counts written down (« Lot 2 du 16/10 » step 2).
- **L2, before the pull:** `install -d -o qualilab -g qualilab -m 755
  /var/backups/qualilab/journal` — the backup cron (`scripts/backup-db.sh`,
  run as `qualilab`) appends to `journal/backup-journal.csv`, the app reads
  it through the read-only mount; created by hand so Docker never creates
  it as root.
- **L4:** `grep EMAIL_FROM /opt/qualilab/.env` — a `no-reply@…` value is
  skipped by the app, but replace it with a real mailbox of the laboratory
  (R-20) or set « Envoi des e-mails » in /admin/entreprise after the deploy.
- `sudo -u qualilab git pull --ff-only`; `docker compose build`;
  `docker compose stop app`; the dump of step 1; `bash scripts/deploy.sh`.

### 3. Checks right after

```bash
docker compose ps -a migrate                       # Exited (0)
docker compose logs migrate | tail -15             # the eight 202611010… migrations applied
curl -s localhost:3000/api/health                  # {"status":"ok","database":"connected"}
docker compose logs app --since 10m                # no error
docker compose exec app ls -l /app/backup-journal  # the mount is there (empty until the next backup)
```

- The eight counts again: equal.
- Run the backup once by hand, with the cron line's environment (`sudo` resets it:
  without `.env`, `DB_PASSWORD` is unset and the run is journalled « echec »):
  `sudo -u qualilab bash -c 'cd /opt/qualilab && set -a && . ./.env && set +a && bash scripts/backup-db.sh'`
  — it exits 0 and Administration → « Sauvegardes » lists the run.

### 4. The owner's settings (Administration → Réglages, journalled)

- **S1** — the kinds whose temperature is required at the reception: `ALIMENT, EAU`
  (`LabSettings.temperatureRequiredKinds`), with I2.
- **S2** — the contamination alert at the technical validation: **off**
  (`alertAfterTechnicalValidation = false`): the alert leaves at the
  administrative validation (K3 keeps `ALERTS_AT_VALIDATION` on).
- **K5** — « Délais de rendu »: the migration set 5 (microbiologie) and 7
  (physico-chimie) working days. Keep them, or empty the two fields until
  the laboratory answers R-18. No type d'analyse has its own delay.
- **S4** — /admin/documents: protocole PG04/EN01 version G, bon PG05/EN04
  version H (unchanged from the plan, `RETOUR-LABO-28-10.md` §7).
- **K4** — nothing until the laboratory sends the logo and the stamp: then
  upload them in /admin/entreprise; each version issued after the upload
  freezes them (`ReportImageArchive`, append-only — never purge it). Set the
  parameters' accreditation in /admin/parametres (« Accréditation des
  paramètres », proposed from the old marks).
- **L5** — « Copies internes des alertes » in /admin/entreprise when the
  laboratory confirms the addresses (R-16).
- **Achat & Stock (admin, /magasin/reglages)** — the retenue à la source
  stays « Aucun » until the accountant answers R-24; the expiry window 30
  days.
- **ONSSA (admin, /admin/onssa)** — « Proposer la liste » for the product
  groups, then the correspondences (R-22 still open).

### 5. S3 — the analyses that raise the contamination alert (operator, owner's approval first)

`scripts/s3-contamination-alerts.mts` (RETOUR-LABO-28-10.md §5 3A, §7 S3)
sets `alertOnExceed` through `PATCH /api/parameters/[id]` as the demo admin
(panel login, no password typed). **It sets the flag only** (final review,
01/11): a detection parameter (« /25 g », « /5 L », « /cm² », no UFC)
without a limit stays without one — unjudged (J3) and alerting on the
germ's detection alone (O-12); the admin route accepts a sensitive
parameter without a limit while `NO_CRITERION_NO_INTERPRETATION` is on
(hypothèse R-28). Only with that switch off would the script also write
`limitValue: 0` (« Absence ») — then judged at the bench
(`valueAgainstLimit`). The **owner approves** the plan (the dry run's
output) before the real run.

1. `npx tsx scripts/s3-contamination-alerts.mts --base <prod url> --dry-run`
   — read the plan: « To set » (no « limite 0 » mark while J3 is on), « Enumeration without a limit »
   (enumerations, never flagged — R-14), « Already set », « Flagged, not named »
   (left as they are), « Listeria … waiting for R-14 » (never touched).
2. The owner approves → the same command without `--dry-run`; read back
   « 0 left to set »; `PARAMETER_UPDATED` rows in the journal.
3. Listeria: **not** before R-14 — the default is `--listeria none`. After the
   answer: `--listeria all` (the genus as written) or `--listeria monocytogenes`.
4. The JSON report lands in `.ui-tests/` (git-ignored) — keep it with the
   deploy notes.

### 6. Production recette (demo accounts, « TEST UI » only)

`TESTPLAN.md` « Checkpoint V21 », production lines: never a password typed
on production (the demo panel), only the « TEST UI » client; then tell the
owner.

### 7. Rollback

Code only is **not** clean: the old code does not know the new columns and
tables (harmless — it never reads them) but the `ANNULEE` purchase status
and the payments of lot 3D would be misread by the old screens. Prefer a
fix forward. Full rollback = `git checkout v1.6-avant-lot3 && bash
scripts/deploy.sh` + restore `qualilab_avant-lot3.sql.gz` (loses everything
entered since). The `docker-compose.yml` mount is harmless to the old code.

## Lot 4 (05/11) — the laboratory's answers of 04/11: deploy, the owner's settings, S10, S12, the client prices

Branch `lot2-retour-16-10` after `857a1b5` (the analysis): lot 4A `149c3b2`
(K7, K8, K9, J5, K10, S10 `--enumerations`) and `05637a0` (its documents),
the merges of lot 4B `c14b596` (I9, L6) and lot 4H `f330419` (H5), then
S12's first pass (`scripts/s12-accreditation.mts`; old-software marks only
by default, microbiology + histamine only behind `--domains`), the
integration's documents (`HANDOFF.md` §8 « 2026-11-05 — lot 4 »,
`TESTPLAN.md` V22) and the fixes of the final review (S12 opt-in, J5
count, K7 badge after an amendment).
Production runs `19d21af`.

**Four additive migrations**, applied by the image's `migrate` service
(`prisma migrate deploy`):
`20261105020000_lot4b_rejete_a_reception` (its only MODIFY appends
`REJETE_A_RECEPTION` to `Sample.cancelReason`),
`20261105020001_lot4b_copies_internes_rapports` (`AlertCopyAddress.forAlerts`
default true, `forReports` default false — the L5 addresses stay « alertes »
only), `20261105030000_lot4h_prix_clients` (new table `ClientPrice`, empty),
`20261105030001_lot4h_prix_retires_origine_ligne` (`ClientPrice.removedAt`,
`InvoiceItem.priceSource`, both nullable). **Nothing switches on by itself
in the data**; the behaviour changes are in the code (`HANDOFF.md` §9
« Lot 4 — switches and hypotheses »): the alert leaves with the report only
(K7), the gestionnaire no longer sends nor resends (K8), « Moyen de
prélèvement » for the air only (K9), n = 1 → c without effect (J5), the
logo box (K10). No new package, nothing changed outside `src/`, `prisma/`
and `scripts/`.

### 0. Before the window

- Gates on the branch's head (green on 05/11: `npx tsc --noEmit` 0,
  `npx eslint src` 0, `npx vitest run` 196 files / 3 621 tests after the final review's fixes,
  `npm run build` OK; e2e v16-1 → v21 and `v22-lot4-local.mjs` 93/93 on
  the local copy).
- **Prepare the client-price file on this machine** (the legacy base is
  local only, `qlabo-fb`, read only):
  `python scripts/legacy/extract-client-prices.py --container qlabo-fb --out backups`
  → `backups/prix-clients-ancienne-base.csv` (names clients: it stays in
  `backups/`, never in the repo; it carries the `tarifAncien` column).
- Tell the laboratory what changes (`RETOUR-LABO-04-11.md` §9 step 5): the
  alert leaves with the report; the gestionnaire no longer sends; no
  « Moyen de prélèvement » outside the air; n = 1 and c = 1: one unit above
  = « Non satisfaisant » (send the example C-5); « Rejeter (rendu au
  client) »; the logo box.
- Outside the laboratory's hours.

### 1. Restore point

- **Code:** `git tag v1.7-avant-lot4 19d21af && git push origin v1.7-avant-lot4`
  (what production runs); then `git checkout master && git merge --ff-only
  lot2-retour-16-10 && git push origin master`.
- **Database:** `/var/backups/qualilab/qualilab_avant-lot4.sql.gz`, taken
  with the app stopped, right before `deploy.sh` (the commands of « Lot 2
  du 16/10 » step 2 with this name: `gzip -t`, « -- Dump completed »,
  `chown qualilab:`).

### 2. On the VPS, as root

- `sudo -u qualilab git rev-parse --short HEAD` → `19d21af`; the last
  migration `20261101500000_lot3e_rapport_onssa`, none unfinished; the
  eight counts written down (« Lot 2 du 16/10 » step 2).
- `sudo -u qualilab git pull --ff-only`; `docker compose build`;
  `docker compose stop app`; the dump of step 1; `bash scripts/deploy.sh`.

### 3. Checks right after

```bash
docker compose ps -a migrate                       # Exited (0)
docker compose logs migrate | tail -12             # the four 20261105… migrations applied
curl -s localhost:3000/api/health                  # {"status":"ok","database":"connected"}
docker compose logs app --since 10m                # no error
```

- The eight counts again: equal. `SELECT COUNT(*) FROM ClientPrice` → 0;
  `SELECT COUNT(*) FROM AlertCopyAddress WHERE forAlerts = 1 AND forReports = 0`
  = the number of L5 addresses.
- **J5 — results saved before the deploy and still « Acceptable »** (read
  only; codes and parameter names only, never a client name). J5 does not
  re-judge a saved result: a single-limit criterion with n = 1 and c ≥ 1 that
  read one unit above the limit stays `ACCEPTABLE` / conform, would print
  « Acceptable » and would never alert (`ALERT_RESULT_WHERE`). Count them on
  the samples not yet approved:

  ```sql
  SELECT s.code, s.status, p.name FROM Result r JOIN Sample s ON s.id = r.sampleId JOIN AnalysisParameter p ON p.id = r.parameterId
  WHERE r.interpretation = 'ACCEPTABLE'
    AND JSON_EXTRACT(r.criterion,'$.n') = 1 AND JSON_EXTRACT(r.criterion,'$.c') >= 1
    AND (COALESCE(JSON_TYPE(JSON_EXTRACT(r.criterion,'$.bigM')),'NULL') = 'NULL'
         OR COALESCE(JSON_TYPE(JSON_EXTRACT(r.criterion,'$.m')),'NULL') = 'NULL'
         OR JSON_EXTRACT(r.criterion,'$.m') = JSON_EXTRACT(r.criterion,'$.bigM'))
    AND s.status NOT IN ('VALIDE','RAPPORT_ENVOYE','ANNULE');
  ```

  Expected: 0 rows (0 on the local copy on 05/11). Any row: before those
  samples are approved, the bench re-saves those lines (the results PUT
  re-judges them through `judgeUnits` under `SINGLE_UNIT_NO_TOLERANCE`);
  write the codes down for the owner.

### 4. The owner's settings (demo panel admin — never a password typed; each journalled)

From this machine, `PROD=http://185.217.126.53`; each command signs in by
clicking « admin » in « Comptes de démonstration » (headless Chrome).

- **S9** — Administration → Réglages → « Délais de rendu par type
  d'analyse »: microbiologie **8**, physico-chimie **10**, autre empty,
  « jours ouvrés » → Enregistrer. The screen sends
  `PUT /api/admin/due-delays {"dueDaysMicro":8,"dueDaysChimie":10,"dueDaysAutre":"","dueCalendarDays":false}`
  (10 is provisional until C-2).
- **S11** — Administration → Entreprise → « Accréditation et cachet
  (rapport d'essai) » → « Logo d'accréditation » → « Déposer le fichier »:
  `backups/fichiers-labo-28-10/logo-accreditation-semac-560.png` (under the
  300 KB limit; saved on pick — `PUT /api/admin/company/images {"accreditationLogoData":"data:image/png;base64,…"}`,
  journal REPORT_IMAGES_UPDATED). **No stamp** (none received — never one
  made up). The **RIB**: the owner types it himself in Administration →
  Entreprise from `backups/fichiers-labo-28-10/attestation-rib.pdf` — never
  in the repo, never by the operator.
- **S12 — old-software marks only** (« * » → non accrédité, « (SA) » /
  « (SN) » → sous-traité), through `PATCH /api/parameters/accreditation`:
  1. `npx tsx scripts/s12-accreditation.mts --base $PROD --dry-run` — the
     script prints « Portée : marques de l'ancien logiciel seulement »; read
     the plan with the owner: « already recorded » (left), « to set » (only
     MARQUE_ANCIEN_LOGICIEL rows), « left à préciser ».
  2. The owner approves → `npx tsx scripts/s12-accreditation.mts --base $PROD`;
     read back « 0 left to set »; one PARAMETER_ACCREDITATION_UPDATED row.
     The JSON report lands in `.ui-tests/s12-accreditation.185.217.126.53.json`.
  3. **Never `--domains` before the laboratory's list (C-4).** The lab wrote
     « en microbiologie et histamine, ça dépend des cas »: a blanket
     « Accrédité » would print the accreditation logo (S11,
     `ACCREDITATION_LOGO_ON_MIXED_REPORT`) on reports the lab never
     confirmed (ISO 17025 §7.8, the accreditation body's rules on its mark).
     The microbiology and histamine list comes from the laboratory and
     replaces this row by row in /admin/parametres.
- **S10** — `scripts/s3-contamination-alerts.mts` (lot 3 step 5 explains the
  sections):
  1. `npx tsx scripts/s3-contamination-alerts.mts --base $PROD --listeria monocytogenes --enumerations --dry-run`
     — read « To set » (L. monocytogenes, and the cited enumerations E. coli
     surfaces / mains, E. coli présumés, L. monocytogenes des eaux, flagged
     without a limit — they alert as soon as > 0), « Listeria outside the
     scope » (a Listeria other than monocytogenes already flagged: untick it
     by hand in /admin/parametres).
  2. The owner approves → the same command without `--dry-run`; read back
     « 0 left to set »; PARAMETER_UPDATED rows in the journal.
- **H5, the client prices** (Administration → Import → « Prix propres aux
  clients », the screen calls `POST /api/admin/import/prix-clients`):
  1. Compare the old tariff with the production catalogue first (the
     analysis counts the prices equal to the old tariff apart — not taken
     while `CLIENT_PRICE_SKIP_LEGACY_TARIFF`, C-8 (e)).
  2. Choose `backups/prix-clients-ancienne-base.csv` → **Analyser**
     (`{"mode":"analyse"}`, nothing written): read with the owner the
     counts — to create, equal to the old tariff, duplicates and the
     conflicts list (`CLIENT_PRICE_OWN_BEFORE_SITE`, C-8 (c)), at 0, client
     not found, ambiguous, analysis not found, removed by hand.
  3. The owner approves → **Importer les prix** (`{"mode":"commit"}`);
     journal CLIENT_PRICES_IMPORTED; a second « Analyser » shows 0 to write.
  4. Aliases for the analyses not found only if the laboratory confirms the
     equivalences (C-8), then a second run (idempotent).
- **L6** — « Copies internes (alertes et rapports) » in Administration →
  Entreprise once the laboratory gives its two addresses (§8, Q11).

### 5. Production recette (demo accounts, « TEST UI » only)

`TESTPLAN.md` « Checkpoint V22 », production lines: never a password typed
on production (the demo panel), only the « TEST UI » client; then tell the
owner.

### 6. Rollback

Code only is **not** clean: the old code does not know
`REJETE_A_RECEPTION` (a rejected sample would be misread) nor the client
prices. Prefer a fix forward; each behaviour change is a switch in
`src/lib/lab-proposals.ts` (flip and redeploy, no row rewritten). Full
rollback = `git checkout v1.7-avant-lot4 && bash scripts/deploy.sh` +
restore `qualilab_avant-lot4.sql.gz` (loses everything entered since).

## Lot 5 (21/11) — the laboratory's answers of 20/11: 5A (J6, I10, J7, J8, K11, the owner's steps S13–S16) and 5B (the old software's history, HA1–HA7)

Integrated on `lot2-retour-16-10` (5A `3927034` + `2e1f2eb`, merge of `lot5b`
`1d14871`, then the integration commit; `RETOUR-LABO-20-11.md` §5–§6,
`LOT5-AVANCEMENT.md`, `HANDOFF.md` §8 « 2026-11-21 — lot 5 », TESTPLAN
« Checkpoint V23 »). Production runs `4ebb146` (lot 4). **Two additive
migrations**, applied by the `migrate` service in this order:

| Migration | What | Touches existing rows? |
|---|---|---|
| `20261121010000_lot5a_correction_avant_envoi` | `ReportVersion.correctedBeforeSend` JSON NULL (K11's internal trace) | no |
| `20261121020000_lot5b_historique_ancien` | tables `LegacyClientLink`, `LegacySample`, `LegacyResult`, enum `LegacyLinkSource`, foreign keys to `Client` / `Site` | no |

Nothing switches on by itself in the data; the behaviour changes are in the
code, each behind its switch (`lab-proposals.ts` « Lot 5A » and « Lot 5B »).
The history stays empty until the owner imports it (step 5). **5A and 5B ship
in the same image**; 5B's data steps (5) may wait for the owner.

### 0. Before the window

- Gates on the branch's head: `npx tsc --noEmit -p .` 0, `npx eslint src` 0,
  `npx vitest run` (206 files / 3 787 on 21/11 after the integration's
  review), `npm run build`; the local recette
  `node .ui-tests/v23-lot5-local.mjs` (74/74 on 21/11 after the review) and
  the regressions v16-1 → v22.
- **K11 against the local database**: `npx vitest run src/lib/report-correction.db.test.ts`
  (5 scenarios — the fifth: two corrections in a row, the alert of the value
  the first one brought still leaves once; skipped when the local DB does
  not answer).
- **K11 — count the amendments pending on a version never sent** (production,
  read only; expected 0 — such an amendment would read « Correction avant
  envoi » on the screens while still being issued as an amendment):
  `SELECT COUNT(*) FROM Report r JOIN Sample s ON s.id = r.sampleId WHERE r.amendmentPending = 1 AND (r.sentAt IS NULL OR (r.amendedAt IS NOT NULL AND r.sentAt <= r.amendedAt));`
  Not 0: finish those amendments (validation technique, then administrative)
  before the deploy.
- **J6 — count the surfaces described in words still in the circuit**
  (production, read only): `SELECT COUNT(*) FROM Sample WHERE lineKind = 'SURFACE' AND TRIM(COALESCE(surfaceAreaNote, '')) <> '' AND status IN ('PROGRAMME', 'EN_ANALYSE', 'RESULTATS_SAISIS');`
  Their family's criterion « /cm² » now judges them, against its plan (47 of
  the 86 local surface criteria have n = 5); the programme sheet keeps
  proposing the n of before lot 5A for them (`SURFACE_DESCRIBED_N_FROM_CRITERION`
  off, hypothèse D-4), so one programmed with n = 1 under an n = 5 criterion
  reads an **indicative** verdict (« Non satisfaisant » above the limit, the
  alert still leaves) — finish them before the deploy, or accept it (0 on the
  local copy). A germ under alert read « Présence » against a numeric limit
  now waits for the technician's conformity choice (the submission is refused
  until then — HANDOFF §9).
- **5B — before importing anything (owner):** read the counts of
  `RETOUR-LABO-20-11.md` §6 « 5B — tel que construit »; compare 20 samples
  drawn at random with their signed PDFs (risk 2); check the VPS disk
  (≈ 310 Mo more in the base) and the nightly dump / restore times
  (`df -h /var/lib/docker`, the size of last night's dump).
- Tell the laboratory (`RETOUR-LABO-20-11.md` §9 step 4): a surface is
  judged by its value whatever the unit, the unit chosen at entry (a sensitive
  germ within its limit no longer alerts on its presence alone) — **hypothèse,
  à confirmer par D-4: the criterion's n is not proposed for a surface
  described in words, so a couteau read once (n = 1) under an n = 5 criterion
  gets an indicative « Non satisfaisant », not the official « non conforme »
  of their example « 120 UFC/couteau face à ≤ 100 »**; identification
  « Non » = « à vérifier »; « À prendre » by N° de série (or N° de contrôle);
  « Corriger avant envoi » for a report never sent; (J7) the colleagues'
  samples hidden, the administrator's « Libérer » hands one over; (5B) the
  history of the old software on the portal, « le rapport signé fait foi »;
  with D-1 … D-7.

### 1. Restore point

- **Code:** `git tag v1.8-avant-lot5 4ebb146 && git push origin v1.8-avant-lot5`;
  then the fast-forward of `master` to the integrated head, as for lot 4.
- **Database:** `/var/backups/qualilab/qualilab_avant-lot5.sql.gz`, app
  stopped, right before `deploy.sh` (as « Lot 4 » step 1).

### 2. Deploy and check

- `bash scripts/deploy.sh` on the VPS (as « Lot 4 » steps 2 and 3).
- `docker compose logs migrate` shows both migrations applied; then, read only:
  - `SHOW COLUMNS FROM ReportVersion LIKE 'correctedBeforeSend';` → one row;
  - `SHOW TABLES LIKE 'Legacy%';` → `LegacyClientLink`, `LegacyResult`, `LegacySample`;
  - `SELECT COUNT(*) FROM LegacySample;` → 0 (nothing imported yet).
- `curl -s localhost:3000/api/health` → ok; /login → 200.

### 3. The owner's steps S13–S15 (demo panel admin — never a password typed; each journalled by its route)

From the operator's machine, the repository checked out at the deployed head
(`--login panel` is the default outside localhost). Dry run first, read the
plan, then the real run without `--dry-run`:

```bash
PROD=http://<the production address>
npx tsx scripts/lot5a-owner-steps.mts --base $PROD --step s13 --dry-run   # PUT /api/stock/settings
npx tsx scripts/lot5a-owner-steps.mts --base $PROD --step s14 --dry-run --csv backups/prix-clients-ancienne-base.csv   # PATCH /api/parameters/[id] aliases + POST /api/admin/import/prix-clients (analyse)
npx tsx scripts/lot5a-owner-steps.mts --base $PROD --step s15 --dry-run   # PUT /api/product-types/[id]/criteria, sensory n = 1
# then the same three lines without --dry-run; the report lands in .ui-tests/lot5a-owner-steps.<host>.json
```

- S13: base TVA, 75 % / 100 %, « fournisseurs soumis » — tick « soumis à la
  retenue » supplier by supplier when the laboratory names them; the
  attestation's validity stays 3 months until D-3.
- S14: the two water aliases, then the prices' analysis and (real run) the
  import of the same file — idempotent, a price removed by hand never comes
  back. The CSV holds client names: it stays outside the repository.
- S15: the sensory family « PRODUIT ALIMENTAIRE » under « Analyse
  sensorielle », n = 1 on its active criteria (7 criteria, 5 changed on the
  local copy). Since 21/11 the script looks the family up per type d'analyse
  (the families' list is capped at 400).
- **S16** by hand: /admin/entreprise « Copies internes (alertes et rapports) »
  (`POST /api/admin/alert-copies`) — the **first** address of
  `backups/retour-labo-20-11/adresses.md`, « Alertes » and « Rapports », all
  clients; the second only once D-5 has completed it.
- S12 (accreditation line by line) waits for the scope (D-6); S17 (counters)
  only on the owner's decision (Q19).

### 4. Production recette 5A (demo accounts, « TEST UI » only)

TESTPLAN « Checkpoint V23 », the 5A lines, on « TEST UI » only, never a
password typed (the demo panel): a couteau with its unit chosen and judged,
« Corriger avant envoi » on a report never sent (same number), « À prendre »
by number, C5 « Non » « à vérifier », J7 with tech1 / tech2; every record
created cancelled at the end. Then tell the owner.

### 5. Lot 5B — the history (when the owner says; the app's own routes, ADMIN through the demo panel)

1. **Extract, locally** (the old base restored in Docker `qlabo-fb`, read
   only; Docker Desktop's stale-socket note first): from the repository root,
   `python scripts/legacy/extract-legacy-history.py --container qlabo-fb --out backups/historique-ancien`
   — 117 monthly files `historique-AAAA-MM.ndjson` (≤ 8 Mo each, with the
   `cancelled` / `withdrawn` stubs) and `clients.csv`. **Re-run it before
   production**: the files of 21/11 predate the `withdrawn` stubs. The files
   name clients: they never enter the repository; carry them to the
   administrator's machine.
2. **Link the clients**: /admin/import « Importer l'historique de l'ancien logiciel » →
   « Rattacher les clients » with `clients.csv` → **Analyser**
   (`POST /api/admin/import/historique {"step":"clients","mode":"analyse"}`):
   expect ≈ 888 certain, 13 ambiguous, 45 not found → **Rattacher**
   (`"mode":"commit"`, journal LEGACY_HISTORY_CLIENTS_LINKED — certain links
   only).
3. **Decide by hand** the ambiguous and the not found that matter, those with
   the most samples first: on the screen's list, or on the client's fiche
   « Vérifier ce numéro » then « Rattacher » / « Déplacer sur cette fiche »
   / « Ne pas reprendre » (`PUT /api/admin/historique/liens`).
4. **Import the months**: select the 117 files → **Analyser** (one
   `{"step":"mois","mode":"analyse"}` per file), read the totals →
   « Importer les mois » (one call per month, one transaction each, ≈ 2–7 s; journal
   LEGACY_HISTORY_IMPORTED per month). A second run writes 0.
5. **Check** (read only): the follow-up on /admin/import (samples per year,
   links, months); `SELECT COUNT(*) FROM LegacySample WHERE cancelled = 0;`
   (≈ 185 000 with the links of the rehearsal); one real client's fiche card
   and `/commercial/[id]/historique` with the demo admin, read only; the
   portal on « TEST UI » (none for it: nothing to see — the menu entry stays
   hidden); `/api/portail/historique/<an id of another client>` → 404.
6. **Monthly while the old software runs**: re-run the extraction and import
   the changed months (idempotent; a sample changed or moved in the old
   software is rewritten or removed); once more when it is switched off.

### 6. Rollback

`git checkout v1.8-avant-lot5`, rebuild, restore the dump of step 1 (the
column and the three tables added by the migrations are ignored by the old
code; restoring the dump removes them). A single behaviour can be turned
back by its switch instead (5A: `lab-proposals.ts` « Lot 5A »; 5B:
`LEGACY_HISTORY_ON_PORTAL` off hides the portal screen and routes — 404 —
while the fiche keeps its card). To withdraw the history only:
« Ne pas reprendre » per link, or `DELETE FROM LegacyResult; DELETE FROM LegacySample; DELETE FROM LegacyClientLink;` after a dump.

## Lot performance (23/11) — code, one migration, then nginx and MySQL by hand

Built and verified locally on `lot2-retour-16-10` (commits « Perf 1 », « Perf 2 »,
« Perf 3 », « Perf : corrections de la relecture » `c61845a`, « Perf : corrections
de la vérification » `eb55427`; `PERF-AVANCEMENT.md`, `HANDOFF.md` §8 « 2026-11-23 — lot
performance », plan `.ui-tests/perf/plan.md`, a local file that is not committed). Production runs
`0305d67` (lot 5). **Nothing changes for the laboratory:** roles, guards, French
texts and switches are unchanged. What changes: links prefetch only on intent (hover, focus, touch), the
longest lists show 100 rows then « Afficher les N suivants », /commercial,
/programmation/[id] and /recherche send less, and /admin and /preleveur arrive with
their first data.

**One additive migration**, applied by the `migrate` service:

| Migration | What | Touches existing rows? |
|---|---|---|
| `20261123010000_perf_index_additifs` | indexes only: `LegacySample (clientId, cancelled, year)`, `(clientId, cancelled, receivedAt)`, `(clientId, cancelled, siteId)`; `AuditLog (actorId, createdAt)`; `Sample (clientId, receivedAt)` | no (built online, seconds on ≈ 190 000 legacy rows) |

**One new environment variable:** `DB_POOL_SIZE` (connections the app keeps to
MySQL, whole number 1–50; the code defaults to 5 when it is unset or invalid).
`docker-compose.yml` passes `${DB_POOL_SIZE:-15}`, so production gets **15**
with nothing to add to `.env` (set it there only to choose another value;
`.env.production.example`).

### 0. Before the window

- Gates on the branch's head: `npx tsc --noEmit -p .` 0, `npx eslint src` 0,
  `npx vitest run` (214 files / 3 844 on 24/11), `npm run build`; the local
  regressions v16-1 → v23 (`HANDOFF.md` §8 « 2026-11-23 — lot performance »).
- Baseline measures on production, read only, with a label:
  `node .ui-tests/perf-prod.mjs before2`, `node .ui-tests/perf-prod-2.mjs before2`,
  `node .ui-tests/perf-count.mjs` (references `perf-prod.before.json`,
  `perf-prod-2.before.json`).

### 1. Restore point

- **Code:** `git tag v1.9-avant-perf 0305d67 && git push origin v1.9-avant-perf`;
  then fast-forward `master` to the verified head, as for lot 5.
- **Database:** `/var/backups/qualilab/qualilab_avant-perf.sql.gz`, app stopped,
  right before `deploy.sh` (as « Lot 4 » step 1).
- **nginx:** `sudo cp /etc/nginx/sites-available/qualilab /etc/nginx/sites-available/qualilab.avant-perf`
  (outside `sites-enabled`).

### 2. Deploy the code and check

- `bash scripts/deploy.sh` on the VPS (as « Lot 4 » steps 2 and 3).
- `docker compose logs migrate` shows `20261123010000_perf_index_additifs`
  applied; then, read only:
  - `SHOW INDEX FROM LegacySample WHERE Key_name LIKE '%cancelled%';` → three indexes;
  - `SHOW INDEX FROM AuditLog WHERE Column_name = 'actorId';` → includes `(actorId, createdAt)`;
  - `docker compose exec app printenv DB_POOL_SIZE` → `15`.
- « After every deploy — 5-minute check » below, plus: /commercial shows 100
  clients then « Afficher les N suivants » (the search still filters every client);
  hovering a link on /admin sends at most 2 `?_rsc` requests (DevTools); a
  report PDF opens (Chromium is now warmed at start-up, `src/instrumentation.ts`);
  `curl -sI http://127.0.0.1:3000/favicon.ico` → 307 to `/qualilab-logo-nobg.png`.

### 3. nginx — by hand, reload only (plan P1-2 and P3-5)

Edit `/etc/nginx/sites-available/qualilab`, then `sudo nginx -t && sudo systemctl reload nginx`.
No container restarts. Keep `proxy_set_header X-Real-IP $remote_addr;`
exactly as it is (Better Auth's sign-in rate limit depends on it; « Deploying an update »).

```nginx
# Top of the file (http level): per-request timing (P1-2) and upstream keepalive (P3-5).
log_format qualilab_timing '$remote_addr [$time_local] "$request" $status $body_bytes_sent '
  'rt=$request_time uct=$upstream_connect_time uht=$upstream_header_time urt=$upstream_response_time '
  'pf=$http_next_router_prefetch seg=$http_next_router_segment_prefetch rsc=$http_rsc';
map $http_upgrade $connection_upgrade { default upgrade; '' ''; }
upstream qualilab_app {
    server 127.0.0.1:3000;
    keepalive 32;
    keepalive_timeout 4s;   # MUST stay below Node's 5 s keep-alive timeout (502s otherwise)
}

server {
    # … listen / server_name / client_max_body_size unchanged …
    access_log /var/log/nginx/qualilab-timing.log qualilab_timing;

    location / {
        proxy_pass http://qualilab_app;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;    # P1-2: the shell and loading.tsx skeletons stream
        proxy_read_timeout 60s;
    }
}
```

- **Check:** `curl -sN -o /dev/null -H 'Accept-Encoding: gzip' -H 'Cookie: …' -w 'ttfb=%{time_starttransfer} total=%{time_total}\n' http://127.0.0.1/technicien/temperatures`
  (through nginx) against the same URL on `:3000`: the TTFB through nginx should now match the direct one
  instead of the total; `ss -tn dst 127.0.0.1:3000 | wc -l` small and stable;
  `grep -c ' 502 ' /var/log/nginx/qualilab-timing.log` → 0.
- Copy the final file into `deploy/nginx.conf.example` (the repo still has
  the old one) in the next commit.
- The logo / favicon caching (P2-8) is in the code (`next.config.ts`), not in nginx.
- HTTP/2 + TLS (P2-9) stays blocked until the domain exists.

### 4. MySQL buffer pool 1 GB — by hand (plan P2-3)

- **Online, off-hours, no restart:**
  `docker compose exec db sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e "SET GLOBAL innodb_buffer_pool_size=1073741824; SHOW STATUS LIKE \"Innodb_buffer_pool_resize_status\";"'`
  (the resize briefly blocks new InnoDB work).
- **Durable, at the next planned db recreate:** add under `db:` in
  `docker-compose.yml` `command: ["--innodb-buffer-pool-size=1G"]`, then
  `docker compose up -d db` (the app loses its connections for 10–20 s). This line
  is **not** in the repo yet: commit it with that recreate.
- **Never** use `SET PERSIST` (it hides the value in the volume) or
  `innodb_dedicated_server` (≈ 6 GB).
- **Check:** `SELECT @@innodb_buffer_pool_size;` → 1073741824; after a day,
  `Innodb_buffer_pool_reads / Innodb_buffer_pool_read_requests` ≈ 0.

### 5. Measure after

`node .ui-tests/perf-prod.mjs after`, `node .ui-tests/perf-prod-2.mjs after`,
`node .ui-tests/perf-count.mjs`. Expected: 0–2 `?_rsc` per page view (before: 25–59), get-session
under 0.4 s on `tech1 /technicien/<id>` (before: up to 6.5 s), /commercial about
0.3 MB (before: 2 MB), /programmation/<id> about 0.4–0.5 MB (before: 1 MB). Also read
the `uht` / `urt` values in `/var/log/nginx/qualilab-timing.log`. Write the numbers in `PERF-AVANCEMENT.md`.

### 6. Rollback

- **Code:** `git checkout v1.9-avant-perf` + `bash scripts/deploy.sh`. The
  migration only adds indexes, which the old code ignores: leave them. Restoring
  the dump of step 1 is needed only if data went wrong, not for this lot.
  `DB_POOL_SIZE` is ignored by the old code (its pool is 5).
- **nginx:** `sudo cp /etc/nginx/sites-available/qualilab.avant-perf /etc/nginx/sites-available/qualilab && sudo nginx -t && sudo systemctl reload nginx`.
- **Buffer pool:** `SET GLOBAL innodb_buffer_pool_size=134217728;` (and remove
  the compose line if it was added).

## Connexion (25/11) — code only: no migration, no new variable, just deploy

Built and verified locally on `lot2-retour-16-10` (`3cfa462`, « Connexion :
corrections de la relecture » `dc4e5dd`; `HANDOFF.md` §8 « 2026-11-25 — connexion »).
Production runs `41114c3` (lot performance). What changes for the laboratory: the
sign-in form says why a sign-in is refused (wrong password, disabled account, too
many sign-ins from the network with a countdown, too many wrong passwords for the
account); colleagues signing in one after the other from the laboratory's shared
address are no longer refused (30 sign-ins per sliding minute per address instead
of Better Auth's « 3 in a row »); the demo panel offers only the accounts that can
sign in (production has no `direction1`: it is no longer offered).

1. **Restore point:** `git tag v1.10-avant-connexion 41114c3 && git push origin v1.10-avant-connexion`;
   fast-forward `master` to the verified head. No dump needed (no data touched).
2. **Deploy:** `bash scripts/deploy.sh` as usual. Nothing to change in nginx (it
   already sends `X-Real-IP $remote_addr`, which the limits read) nor in `.env`.
3. **Check:** `/login` 200; open the demo panel — every account listed signs in,
   one after the other from one PC without waiting (`.ui-tests/demo-login-all-prod.mjs`,
   panel clicks only, may drop its 4 s pause); `POST /api/auth/sign-in/email` → 404;
   a username that does not exist (e.g. `inconnu-test`, any text as password)
   shows « Identifiants incorrects. ».
4. **Rollback:** `git checkout v1.10-avant-connexion` + `bash scripts/deploy.sh`
   (the counters live in memory: nothing to clean).

## Lot 6 (26/11) — the laboratory's files of 25/11: stock workbook (6A), purchase journal (6B), ONSSA canevas (6C)

Built and verified locally on `lot2-retour-16-10` (plan `c1548b9`, 6A `a4e13a9`, 6B
`35dd916`, 6C `f81f655`, review fixes `08f67d0`, final verification « Lot 6 :
vérification finale »; `RETOUR-LABO-25-11.md`, `LOT6-AVANCEMENT.md`, `HANDOFF.md` §8
« 2026-11-26 — lot 6 », TESTPLAN « Checkpoint V24 — Lot 6 »). Production runs
`c608cf7` (connexion). **Two additive migrations**, applied by the `migrate` service in
this order:

| Migration | What | Touches existing rows? |
|---|---|---|
| `20261125010000_lot6_imports` | `StockMovement.orderReference` VARCHAR(64) NULL, `StockMovement.importKey` VARCHAR(64) NULL + unique index, `PurchaseInvoice.importedFrom` VARCHAR(191) NULL | no |
| `20261125020000_lot6_purchase_import_key` | `PurchaseInvoice.importKey` VARCHAR(64) NULL + unique index | no |

Nothing is imported by the deploy: the data arrive only through the owner's steps (4),
analysis first. What changes for the laboratory once deployed: /magasin/import reads
the stock workbook « one tab per article » and the « Journal Achat » (saved as .xlsx);
the movements' journal (screen and export) carries the « Bon de commande »; the
supplier invoices list says « Reprise du journal des achats (fichier, jour) » on the
imported ones; /qualite/onssa downloads the report **in the ONSSA's new canevas** (the
lot 3E extract stays one click away). Switches: `lab-proposals.ts` « Lot 6A / 6B / 6C ».

### 0. Before the window

- Gates on the branch's head: `npx tsc --noEmit -p .` 0, `npx eslint src` 0,
  `npx vitest run` (223 files / 4 065 on 26/11), `npm run build`;
  `npm run scan:labo -- --range c608cf7..HEAD` (the repository is public: only the
  known coincidences may remain); the local recette
  `node .ui-tests/v24-lot6-local.mjs` (51/51 on 26/11) and the rehearsal with the real
  files `node .ui-tests/v24-lot6-real-local.mjs` (21/21), then the regressions v16-1,
  v17, v19, v22-lot4, v23-lot5, v24-refresh-back.
- **The files, on the operator's machine only** (never in the repository, never on the
  VPS): `backups/fichiers-labo-25-11/Consommable labo.xlsx` and
  `backups/fichiers-labo-25-11/Journal Achat 2026.xlsx` — the **.xlsx copy** of
  « Journal Achat 2026.xls » (Excel → Fichier → Enregistrer sous → « Classeur Excel
  (.xlsx) »; the app refuses the .xls with that sentence). Close Excel first (a
  `~$…` lock file next to it means the workbook is open).
- Expected on the local copy (production may differ only by what was typed there
  before: an article of the same name is « suivi à la main — non touché », a supplier
  of the same name is matched, a supplier + number already typed is « déjà
  enregistrée », skipped):
  - stock — format « par-article » detected, 21 tabs, 24 tables, 28 rows read,
    **24 articles to create, 27 movements, 2 adjustments**, 1 row refused (« à saisir
    à la main »), 14 to check, 4 texts outside the tables;
  - journal — 580 rows, 11 template rows, **486 invoices to create (419 paid, 67 to
    pay), 293 payments, 84 suppliers to create**, 4 groups « à trancher » (10 rows),
    83 rows refused (70 « montant en DH manquant » — the euro rows wait for E-3's rate,
    10 « à trancher », 3 single rows), 66 to check.

### 1. Restore point

- **Code:** `git tag v1.11-avant-lot6 c608cf7 && git push origin v1.11-avant-lot6`;
  then `git checkout master && git merge --ff-only lot2-retour-16-10 && git push
  origin master`.
- **Database:** `/var/backups/qualilab/qualilab_avant-lot6.sql.gz`, the app stopped,
  right before `deploy.sh` (the commands of « Lot 2 du 16/10 » step 2 with this name:
  `gzip -t`, « -- Dump completed », `chown qualilab:`).

### 2. Deploy and check (on the VPS, as root)

- `sudo -u qualilab git rev-parse --short HEAD` → `c608cf7`; the last migration
  `20261123010000_perf_index_additifs`, none unfinished.
- `sudo -u qualilab git pull --ff-only`; `docker compose build`; `docker compose stop app`;
  the dump of step 1; `bash scripts/deploy.sh`.
- Then:

```bash
docker compose ps -a migrate                     # Exited (0)
docker compose logs migrate | tail -12           # 20261125010000_lot6_imports, 20261125020000_lot6_purchase_import_key applied
curl -s localhost:3000/api/health                # {"status":"ok","database":"connected"}
docker compose logs app --since 10m              # no error
```

- Read only: `SHOW COLUMNS FROM StockMovement LIKE 'orderReference';`,
  `SHOW COLUMNS FROM StockMovement LIKE 'importKey';`,
  `SHOW COLUMNS FROM PurchaseInvoice LIKE 'importedFrom';`,
  `SHOW COLUMNS FROM PurchaseInvoice LIKE 'importKey';` → one row each;
  `SELECT COUNT(*) FROM StockMovement WHERE importKey IS NOT NULL;` → 0;
  `SELECT COUNT(*) FROM PurchaseInvoice WHERE importKey IS NOT NULL OR importedFrom IS NOT NULL;` → 0.
  Write down `SELECT COUNT(*) FROM StockItem`, `StockMovement`, `Supplier`,
  `PurchaseInvoice`, `PurchasePayment` (step 4 compares).

### 3. The owner's steps (production, through the app, ADMIN by the demo panel — never a password typed; each journalled by its route)

Either on /magasin/import with the demo « admin » (« Analyser », read, then
« Importer »), or scripted from the operator's machine with the session cookie the demo
panel gives (click « admin » in « Comptes de démonstration » on /login, as
`scripts/lot5a-owner-steps.mts --login panel` does). Every call: `Cookie: <the panel
session>`, `Origin: <the production address>`, body `multipart/form-data`.

1. **Stock — analysis.** `POST /api/stock/import` with `file` = « Consommable
   labo.xlsx », `mode=analyse` (`format` left out = `auto`). 200 JSON:
   `{ mode, format: "par-article", detected, file, sheets, tables, dataRows,
   totals: { toCreate, resumed, untouched, movements, adjustments, skipped, changed,
   refused }, articles[], warnings[], ignored[], written: null }`. Compare with step 0;
   stop on any difference not explained there.
2. **Stock — import.** The same call with `mode=commit`, `format=par-article`. 200 with
   `written: { articlesCreated, articlesResumed, movements, adjustments }` = the
   analysis' `toCreate`, `resumed`, `movements`, `adjustments`; journal
   `STOCK_IMPORTED`. 409 (« Le stock a changé pendant l'import ») → analysis again,
   then import: what is written is skipped. **Then once more `mode=commit`: `written`
   all 0** (idempotent).
3. **Purchase journal — analysis.** `POST /api/purchase-invoices/import` with `file` =
   « Journal Achat 2026.xlsx » (the .xlsx copy), `mode=analyse`, **no `eurRate`**
   (E-3 unanswered: the euro rows stay refused, to be imported later with the rate).
   200 JSON: `{ mode, file, eurRate: null, rows, templateRows, suppliers: { toCreate[],
   matched }, totals: { invoices, paid, toPay, late, payments, ht, vat, ttc, withheld,
   generatedNumbers }, invoices[], existing[], conflicts[], refused[], warnings[],
   labels, written: null }`. Compare with step 0.
4. **Purchase journal — import.** The same call with `mode=commit`. 200 with
   `written: { suppliersCreated, invoices, payments }` = the analysis'
   `suppliers.toCreate.length`, `totals.invoices`, `totals.payments`; journal
   `PURCHASE_INVOICES_IMPORTED`; one transaction (≈ 1–2 s). 409 → analysis again,
   then import. **Then once more `mode=commit`: `written` all 0**, `existing` = the
   invoices written, every `same: true`.
5. **Counts** (read only): the five counts of step 2 grew by exactly what step 2 and 4
   wrote (`StockItem` + articlesCreated, `StockMovement` + movements + adjustments,
   `Supplier` + suppliersCreated, `PurchaseInvoice` + invoices, `PurchasePayment` +
   payments); /magasin/stock lists the articles, /magasin/stock/journal shows
   « Fiche de stock importée … » and the « Bon de commande », /magasin/factures shows
   « Reprise du journal des achats (Journal Achat 2026.xlsx, <jour>) ».
6. **ONSSA — download check.** `GET /api/onssa/rapport?mois=<a past month with
   samples, AAAA-MM>&format=canevas` (VALIDATEUR, DIRECTION or ADMIN) → 200,
   `Content-Disposition: attachment; filename="rapport-activite-onssa-AAAA-MM.xlsx"`;
   it opens with the 7 sheets of the canevas in order (« P,Garde », « Plan »,
   « TUTORIEL », « I-AGL », « II-AT  », « III-AD », « IV-Autres informations ») then
   « Notes Qualilab » (not to send); I-AGL E7 = the II-1 total = the II-2 total; III-6-3
   lists the samples received non conformes in the month (not only the cancelled ones)
   and the rejections / destructions at reception. `format=extrait` still gives the lot
   3E workbook (Feuil1–3 + Notes); an unknown format → 400. On /qualite/onssa: two
   downloads and the card « Sections III et IV du canevas ».
7. **Later, the owner's decisions** (not part of the deploy): S20 tick « soumis à la
   retenue » on the suppliers the laboratory names; S22 « Groupes du nouveau canevas »
   on /admin/onssa (`POST /api/admin/onssa/groups {"canevas": true}`, creates the 5
   missing groups, nothing archived) then archive the lot 3E groups and map natures /
   families to them before sending a canevas to the ONSSA; the 4 groups « à trancher »
   and the euro rate (E-3, E-4) — re-import the journal after the answers: only the
   new rows are written.

### 4. Production recette

Steps 3.1–3.6 are the recette (counts only in any note — the files' values never leave
the machine). Guards, read only: `magasin1` (or `tech1`) → `GET /api/onssa/rapport?…`
→ 403; `tech1` → `POST /api/stock/import` and `POST /api/purchase-invoices/import` →
403 (an empty form is enough: the guard answers first).

### 5. Rollback

`git checkout v1.11-avant-lot6` + `bash scripts/deploy.sh`, then restore the dump of
step 1 (the four columns and two indexes added by the migrations are ignored by the
old code; restoring the dump removes them and every imported row). To withdraw the
imports only (after a dump): the purchase journal —
`DELETE pp FROM PurchasePayment pp JOIN PurchaseInvoice p ON p.id = pp.invoiceId WHERE p.importedFrom LIKE '%|Journal Achat 2026.xlsx';`
then `DELETE FROM PurchaseInvoice WHERE importedFrom LIKE '%|Journal Achat 2026.xlsx';`
then the suppliers it created (those of the import's minute that no invoice uses any
more); the stock — the movements whose `note` starts with « Fiche de stock importée
« Consommable labo.xlsx » » or « Niveau de la fiche importée « Consommable labo.xlsx » »
and the articles created by the import (same minute, no other movement). A single
behaviour can be turned back by its switch instead (`ONSSA_EXPORT_LAYOUT` « EXTRAIT_2025 »
makes the lot 3E workbook the default again).

## Lot 7 (06/12) — the purchase journal of 06/12: due dates (7A), the journal as the laboratory's file (7B), suppliers' payments (7C), plus the audit fixes of 06/12

Built and verified locally on `lot2-retour-16-10` (`RETOUR-LABO-06-12.md`,
`LOT7-AVANCEMENT.md`, `HANDOFF.md` §8 « 2026-12-06 — lot 7 + audit », TESTPLAN
« Checkpoint V25 »): plan `92fbc94`, 7A `2d89a65`, 7B `08e9df7`, 7C `68402ae`, review
fixes `ce07ac5`, audit fixes `1a4feb5` `8e08bc1` `5ec6511` `19526d8` `dd4b520`, then
« Lot 7 : vérification finale, DEPLOY « Lot 7 » ». Production runs `b375783` (lot 6).
**Three additive migrations**, applied by the `migrate` service in this order — no
existing row rewritten (the audit fixes add none). Order of the window: steps 0–2
below, then the owner's steps « 7C » (read the settings) and « 7B » (attach the cells),
then the recette (step 3), rollback in step 4.

| Migration | What | Touches existing rows? |
|---|---|---|
| `20261206010000_lot7_echeance` (7A) | `PurchaseInvoice.paymentTermDays` INT NULL, `PurchaseInvoice.dueDateManual` BOOLEAN NULL | no |
| `20261206020000_lot7_journal_cellules` (7B) | `PurchaseInvoice.importedCells` JSON NULL, `PurchaseInvoice.importedLine` INT NULL | no |
| `20261206030000_lot7_fournisseurs_paiements` (7C) | `Supplier.kind` ENUM NOT NULL DEFAULT 'NATIONAL', `Supplier.currency` NULL; `PurchaseInvoice.taxCertificateAnswer` ENUM NULL + `taxCertificateAnsweredAt` NULL; `PurchasePayment.currency` / `amountForeign` / `exchangeRate` NULL | no (every supplier reads NATIONAL through the default; no UPDATE) |

Read only, after the deploy: `SHOW COLUMNS FROM PurchaseInvoice LIKE 'importedCells';`
and `… LIKE 'importedLine';` → one row each;
`SELECT COUNT(*) FROM PurchaseInvoice WHERE importedLine IS NOT NULL;` → 0;
`SHOW COLUMNS FROM Supplier LIKE 'kind';`, `SHOW COLUMNS FROM PurchaseInvoice LIKE 'taxCertificateAnswer';`,
`SHOW COLUMNS FROM PurchasePayment LIKE 'exchangeRate';` → one row each;
`SELECT kind, COUNT(*) FROM Supplier GROUP BY kind;` → NATIONAL only.

### 7C — the settings of the retenue (read only, then the admin's step if they differ)

The owner's rule (switch `WITHHOLDING_ANSWER_PER_INVOICE`) reads the settings' scope, base
and both rates. **Before** opening the application to the laboratory:

1. Read only: `SELECT withholdingScope, withholdingBase, withholdingRateWithCertificate,
   withholdingRateWithoutCertificate FROM AchatStockSettings;` → expected
   `FOURNISSEURS_SOUMIS | TVA | 75.00 | 100.00` (set by S13 on 21/11). With `AUCUN`
   nothing is withheld and no invoice asks the answer; with another base or other
   rates « Oui » is not « 75 % de la TVA ».
2. If they differ: /magasin/reglages (demo « admin »), « Retenue à la source » →
   « Fournisseurs marqués soumis », base « Montant de la TVA », 75 / 100 → save
   (journalled). Read step 1 again. (« Tous les fournisseurs » reads as « soumis »
   under the switch — question to the owner, see `LOT7-AVANCEMENT.md`.)
3. **Expect « attestation à renseigner »**: once deployed, every invoice still to pay of a
   national « soumis » supplier without an answer (all the imported ones) shows the
   badge and **cannot be paid (409) until it is answered** (« Renseigner
   l'attestation »). Count them, read only:
   `SELECT COUNT(*) FROM PurchaseInvoice i JOIN Supplier s ON s.id = i.supplierId
   WHERE i.status = 'A_PAYER' AND i.taxCertificateAnswer IS NULL AND s.kind =
   'NATIONAL' AND s.withholdingSubject = 1;` — the same figure as the banner
   « attestation à renseigner » and the view `vue=attestation`; tell the laboratory
   before the deploy.
4. **Invoices in a currency are paid in it** (`paysInCurrency`, whatever the supplier's
   type: an amount in a currency and nothing withheld) — the payment asks the amount in
   the currency and **the day's rate**; before lot 7C it was a DH payment. Count, read
   only: `SELECT COUNT(*) FROM PurchaseInvoice WHERE status = 'A_PAYER' AND amountForeign
   > 0 AND (withholdingAmount IS NULL OR withholdingAmount = 0);`. A supplier invoicing
   in a currency is proposed « Marquer international » (/magasin/fournisseurs, « À
   vérifier — factures en devise »): the owner's / laboratory's gesture, never automatic.

### 7B — « Rattacher les cellules d'origine » (owner's step, production, through the app)

The 486 invoices imported on 26/11 have no original cells: until this step the
« Journal des achats » export writes them in the file's conventions (§4.2 of
`RETOUR-LABO-06-12.md`: names and numbers trimmed, amounts to the centime, the file's
words for « Statut » / « Mode »). The step gives the **same file** again; it writes
`importedCells` / `importedLine` only — no other column, no invoice created — and a
second pass writes 0. Rehearsed locally on 06/12 with the real file
(`node .ui-tests/v25-lot7b-roundtrip-local.mjs`: 486 attached, second pass 0, nothing
else changed, the export against the original .xls 0 difference).

1. The file on the operator's machine only: `backups/fichiers-labo-25-11/Journal Achat
   2026.xlsx` — **the same .xlsx copy** as the import of 26/11 (each row is found by
   the import's own key: the file's supplier + number, or its day and amounts).
2. Write down `SELECT COUNT(*) FROM PurchaseInvoice WHERE importedFrom LIKE '%|Journal Achat 2026.xlsx';`
   (486 on 26/11).
3. **Analysis.** /magasin/import → « Factures fournisseurs (« Journal Achat ») » →
   choose the file → « Analyser le rattachement » (demo « admin » or « magasin1 »);
   or `POST /api/purchase-invoices/import` with `file`, `mode=cellules`, no `eurRate`
   (the import of 26/11 had none). 200 JSON `{ mode: "cellules", rows: 580,
   templateRows: 11, toAttach, already: 0, notFound: [], refused[], conflicts[],
   mismatch: [], written: null }`. Expected: **`toAttach` = the count of step 2,
   `notFound` and `mismatch` empty**; stop on anything else. (`mismatch`: rows whose
   date, due day, HT, TVA, TTC or euros differ from the invoice imported from them —
   another or an edited file; such rows are never attached.)
4. **Attachment.** « Rattacher N factures » (or `mode=cellules-commit`). 200 with
   `written: { attached }` = `toAttach`; journal `PURCHASE_IMPORT_CELLS_ATTACHED`
   (≈ 3 s). **Then once more: `written.attached` = 0, `already` = the count.**
5. Read only: `SELECT COUNT(*) FROM PurchaseInvoice WHERE importedLine IS NOT NULL;` =
   the count of step 2; the counts of `PurchaseInvoice`, `PurchasePayment` and
   `Supplier` unchanged.
6. Check: /magasin/factures → « Exporter le journal des achats (Excel) » → « Une
   année » 2026 → « Exporter le journal des achats »: one sheet « Journal  », the 13
   headers of the file, no totals row; the imported rows read as in the file. The only
   differences allowed with the file are D1–D8 of `RETOUR-LABO-06-12.md` §4.4 (template
   rows and rows not imported absent, formulas as values, nothing outside A:M, no
   active filter, .xlsx, a month's export follows the date; the three payment columns
   — or a corrected column — written again for an invoice paid or corrected in the
   application since the import). « Journal détaillé » gives the export of before
   lot 7 (27 columns since 7C — « Type de fournisseur » and « Attestation avec la
   facture » added —, 3 sheets; a note under the totals when an invoice is paid in its
   currency: Payé + Reste may differ from the net, exchange gap).

Rollback of this step alone (after a dump): `UPDATE PurchaseInvoice SET importedCells =
NULL, importedLine = NULL WHERE importedFrom LIKE '%|Journal Achat 2026.xlsx';` — the
export then writes those invoices in the conventions again. The switch
`PURCHASE_JOURNAL_LAB_LAYOUT` off makes the detailed journal the default again.

### Audit 06/12 — code only (no migration, no new variable)

- `next.config.ts`: `images: { unoptimized: true }` — `/_next/image` answers 404 (no
  page uses next/image). Check after the deploy: `curl -s -o /dev/null -w "%{http_code}"
  "http://<host>/_next/image?url=%2Fqualilab-logo.png&w=64&q=75"` → 404.
- Optional ops step (owner): expired login sessions are never deleted by Better Auth —
  `scripts/purge-expired-sessions.sh` deletes them (cron line in its header, once a week
  after the backup). Nothing a user sees changes.
- Dependencies: see LOT7-AVANCEMENT.md « Audit 06/12 » (security advisories, versions).

### Lot 7 — 0. Before the window

- Gates on the branch's head (06/12): `npx tsc --noEmit -p .` 0, `npx eslint src` 0,
  `npx vitest run` (237 files / 4 214), `npm run build`; `npm run scan:labo -- --range
  5448da7..HEAD` (the repository is public: no real supplier, number or amount — on 06/12
  4 known coincidences: a common French word in three places and the synthetic product 1 000 € × 10,8);
  local recette V25 (`v25-lot7a-local` 46/46, `v25-lot7b-ui-local` 24/24, `v25-lot7b-roundtrip-local` 19/19 with
  `DUMP=<a directory outside the repo>`, `v25-lot7c-local` 58/58, `v25-lot7-relecture-local` 4/4) and the
  regressions (TESTPLAN « Checkpoint V25 »).
- **Dependencies change with this deploy**: `package-lock.json` moves next 16.2.9 →
  **16.4.6** and mariadb → 3.5.x (adapter's copy pinned 3.4.8 by `overrides`) — the
  image's `npm ci` installs them. Verified on 06/12 in a separate worktree: `npm ci`,
  tsc, eslint, vitest, `next build`, and on 06/12 that build served with `next start` (port 3221,
  `AUTH_COOKIE_SECURE=false` as production over HTTP, local database): `v25-lot7a-local` 46/46,
  `v25-lot7c-local` 58/58, `v23-lot5-local` 74/74, the production recette script 38/38 (twice:
  creation, then the restore path). The operator's main tree still has next
  16.2.9 in `node_modules` until `npm ci` is run there (the local dev server held it).
- Tell the laboratory **before** the deploy (7C step 3 below): every invoice still to
  pay of a national « soumis » supplier without an answer shows « attestation à
  renseigner » and cannot be paid until « Oui » / « Non » is given.

### Lot 7 — 1. Restore point

- **Code:** `git tag v1.12-avant-lot7 b375783 && git push origin v1.12-avant-lot7`; then
  `git checkout master && git merge --ff-only lot2-retour-16-10 && git push origin master`.
- **Database:** `/var/backups/qualilab/qualilab_avant-lot7.sql.gz`, the app stopped,
  right before `deploy.sh` (the commands of « Lot 2 du 16/10 » step 2 with this name:
  `gzip -t`, « -- Dump completed », `chown qualilab:`).

### Lot 7 — 2. Deploy and check (on the VPS, as root)

- `sudo -u qualilab git rev-parse --short HEAD` → `b375783` (or `5448da7`, its docs
  commit); the last migration `20261125020000_lot6_purchase_import_key`, none unfinished.
- Read only, written down for step 4: `SELECT COUNT(*) FROM Supplier`, `PurchaseInvoice`,
  `PurchasePayment`; `SELECT COUNT(*) FROM PurchaseInvoice WHERE importedFrom IS NOT NULL;`
  (486 on 26/11); `SELECT status, COUNT(*) FROM PurchaseInvoice GROUP BY status;`.
- `sudo -u qualilab git pull --ff-only`; `docker compose build` (installs next 16.4.6);
  `docker compose stop app`; the dump of step 1; `bash scripts/deploy.sh`.
- Then:

```bash
docker compose ps -a migrate                     # Exited (0)
docker compose logs migrate | tail -12           # the three 20261206…_lot7_* migrations applied
curl -s localhost:3000/api/health                # {"status":"ok","database":"connected"}
docker compose logs app --since 10m              # no error
docker compose exec app node -e "console.log(require('next/package.json').version)"   # 16.4.6
curl -s -o /dev/null -w "%{http_code}\n" "http://localhost:3000/_next/image?url=%2Fqualilab-logo.png&w=64&q=75"   # 404
```

- Read only: the `SHOW COLUMNS` / `COUNT` lines under the migrations' table above;
  the counts written down before the deploy **unchanged** (the migrations add columns
  only; every supplier reads `NATIONAL`).
- **No backfill runs with the deploy.** The only data steps are the owner's, through the
  app, after reading: 7C (settings of the retenue, read only first) and 7B (« Rattacher
  les cellules d'origine »), both described above with their exact route
  (`POST /api/purchase-invoices/import`, `mode=cellules` then `mode=cellules-commit`)
  and expected figures. Order: 7C step 1 (read) → 7B steps 1–6 → the recette (step 3
  below).

### Lot 7 — 3. Production recette (« TEST UI » only, demo panel — never a password typed)

- From the operator's machine, after the deploy: `node .ui-tests/v25-lot7-prod.mjs`
  (`.ui-tests/` is git-ignored: the script stays on the operator's machine). It signs in
  `magasin1` by the demo panel (`prod-session.mjs`), takes a **read-only snapshot** of
  the real data (suppliers, invoices by status, imported rows, the default « Journal des
  achats »: one sheet, exactly the 13 headers, row count) and the retenue settings
  (expects `FOURNISSEURS_SOUMIS` / TVA / 75 / 100), then works only on « TEST UI
  Fournisseur national » (soumis, 30 j) and « TEST UI Fournisseur international » (EUR,
  60 j): due date computed in the form, Oui 75 % / Non 100 %, badges, « Échéances du
  mois », an EUR invoice paid in EUR with the day's rate, « Paiements fournisseurs »
  filters (type, supplier, mode, period) and page, both exports downloaded from
  /magasin/factures. Clean-up: payments removed (« Rouvrir »), the invoices cancelled
  (« Annuler la saisie », reason « TEST UI … »), both suppliers archived; the snapshot is
  taken again and must equal the first. **What stays on production** (no hard delete in
  the app, by design): the two archived « TEST UI » suppliers, their cancelled invoices
  (out of every total, alert and export) and the audit-journal lines. A second run
  restores and reuses the two suppliers.
- Then the 5-minute check below and the regression smoke of the other roles
  (`demo-login-all-prod.mjs`).

### Lot 7 — done on 06/12

Deployed `fd05616` on 06/12 following steps 0–3: migrations applied, counts unchanged, 7B attached 486 (second pass 0), recette 38/38. One addition found in production: next 16.4.6 creates `.next/cache` at start; the run image now creates it owned by `qualilab` (Dockerfile) — without it the logs show « EACCES: permission denied, mkdir '/app/.next/cache' » (unhandled rejection, the app still served).

### Lot 7 — 4. Rollback

`git checkout v1.12-avant-lot7` + `docker compose build` (next 16.2.9 again from that
lock file) + `bash scripts/deploy.sh`, then restore the dump of step 1 — the columns
added by the three migrations are ignored by the old code; restoring the dump removes
them, every answer « Oui / Non », every payment in a currency and every attached cell.
Without restoring the dump (keeping what was typed since): the old code simply ignores
the new columns; only payments typed in a currency since the deploy would read as DH
payments of their DH amount. A single behaviour can be turned back by its switch in
`src/lib/lab-proposals.ts` (`PURCHASE_JOURNAL_LAB_LAYOUT` off: the detailed journal is
the default export again; `WITHHOLDING_ANSWER_PER_INVOICE` off: the retenue follows the
supplier's attestation as before 7C), then a deploy. 7B alone: the `UPDATE` above.

## Lot 8 (07/12) — stock valuation (A), « Photos du prélèvement » (B), « Lignes non reprises » + ONSSA canevas (C)

> **DEPLOYED on 07/12/2026 at `3597b4f`** (VPS 03:21:47; restore tag `v1.13-avant-lot8` on `fd05616`,
> dump `/var/backups/qualilab/qualilab_avant-lot8.sql.gz`, 25 491 815 bytes). Steps 0–3: 16/16.
> Host: group 997 is the system group **`crontab`** on this VPS, so the backup cron runs as
> **root** (`/etc/cron.d/qualilab-backup`, user field only; original in
> `/root/qualilab-backup.cron.avant-lot8`). Production recette (step 5, « TEST UI » only, demo
> panel): **A 37/37, B 51/51 (phone emulation; real phones still to do by the owner), C
> 27/27**, `demo-login-all-prod` 11/11, `v25-lot7-prod` 38/38, sample walk + report PDF OK; test
> data purged (0 photo row, 0 file, sweep 0 / 0). Hostile re-check (read-only): **PRÊT**, no
> write on real data. Step 4.1 was already done on 06/12 (see below). Still open: 4.2 BP 55mm
> (Q1), 4.3 S22 (C2), 4.4 send the « Lignes non reprises » file, 5 B on real phones, `BACKUP_REMOTE`,
> the demo panel. Detail: `LOT8-AVANCEMENT.md` « Journal » 07/12.

Built in three branches and merged on `lot2-retour-16-10` (`LOT8-AVANCEMENT.md` §3 and
« Journal », `HANDOFF.md` §8 « 2026-12-07 — lot 8 »): A `854428c` (merge `40a94c7`),
B `57dfae5` `6041240` (merge `7342d9e`), C `e91f0fc` `fdacb4b` (merge `cd27bf4`), then the
integration commit. Production runs `fd05616` (lot 7) plus docs commits. **One additive
migration** (B), **one new host folder** (B), **one optional variable**; A and C are code
only. The data fixes (BP 55mm, S22) are **not** part of the deploy: they wait for the
laboratory's answers (Q1, C2).

| Migration | What | Touches existing rows? |
|---|---|---|
| `20261207020000_lot8_photos_prelevement` (B1) | new table `SampleLinePhoto` (unique `serieId, lineNumber, slot`; FK `Serie` ON DELETE CASCADE, FK `User` `takenById` ON DELETE RESTRICT) | no |

### Lot 8 — 0. Before the window

- Gates on the merged head (07/12, see `LOT8-AVANCEMENT.md` « Journal »): tsc 0, eslint 0,
  vitest 246 files / 4 358, `npm run build` OK — on the main tree **and** on next 16.4.6 in a
  throwaway worktree (`npm ci --offline`), which is what the image installs. Local recette
  on `next dev` (main tree) **and** on the 16.4.6 build served by `next start`
  (`AUTH_COOKIE_SECURE=false`, as production over HTTP): `v26-photos-local` 49/49,
  `v27-lot8-integration-local` 28/28 (A + C), regressions `v24-lot6-local` 51/51,
  `v25-lot7a-local` 46/46, `v25-lot7c-local` 58/58; on `next dev` also
  `v25-lot7-relecture-local` 4/4, `v25-lot7b-roundtrip-local` 19/19 (real journal, 0
  difference), `v25-lot7b-ui-local` 24/24.
- `npm run scan:labo -- --range 5ea07cb..HEAD` → 0 lab values (the repository is public).
- **Behaviour change to tell the magasinier:** a row of the stock workbook whose quantity ×
  price ≠ total (no pack size known) is now **refused** (« Corrigez le fichier ou saisissez
  l'entrée à la main »), even with `STOCK_IMPORT_QUANTITY_FROM_PRICE`, and the sheet's
  « Stock » of that article is then **not** used to level it (« Niveau de la fiche … non
  repris »: the level stays the imported rows'); a manual entry — or an ADMIN « Corriger »
  — over 100 000 DH HT or over 20× the article's previous entry asks « Je confirme ce
  montant » (journalled `largeAmountConfirmed`). « Corriger l'entrée » is **ADMIN only**.
  An article with a corrected entry is no longer touched by a stock-workbook import.
- On the VPS, read only, written down: `docker compose exec app id` (expected `uid=997`:
  the Dockerfile now **pins** 997 — if it printed another uid, the backup-journal mount and
  the photo folder must follow the new number); `getent group 997`; `command -v rsync`.

### Lot 8 — 1. Restore point

- **Code:** `git tag v1.13-avant-lot8 <commit production runs> && git push origin v1.13-avant-lot8`
  (`sudo -u qualilab git rev-parse --short HEAD` on the VPS); then `git checkout master &&
  git merge --ff-only lot2-retour-16-10 && git push origin master`.
- **Database:** `/var/backups/qualilab/qualilab_avant-lot8.sql.gz`, the app stopped, right
  before `deploy.sh` (the commands of « Lot 2 du 16/10 » step 2 with this name: `gzip -t`,
  « -- Dump completed », `chown qualilab:`).

### Lot 8 — 2. Host: the photo folder and the backup's access (as root, before the deploy)

```bash
sudo mkdir -p /var/lib/qualilab/photos
sudo chown 997:997 /var/lib/qualilab/photos
sudo chmod 2750 /var/lib/qualilab/photos          # setgid: new folders keep group 997
sudo apt install -y rsync                         # the backup's photo snapshot needs it
# The backup cron runs as the host user « qualilab » (uid 1001): it must read the folder.
getent group 997 || sudo groupadd --gid 997 qualilab-app
sudo usermod -aG "$(getent group 997 | cut -d: -f1)" qualilab
sudo -u qualilab test -r /var/lib/qualilab/photos -a -x /var/lib/qualilab/photos && echo lisible
```

If group 997 already belongs to a system service, prefer running the backup cron as root
rather than adding `qualilab` to that group. **Production (07/12): `getent group 997` →
`crontab`, so the cron line's user is `root`** — run every manual backup as root too (below). Without read access (or without rsync, or
with a photo file rsync cannot read) the backup run is journalled **failed** (« photos :
le dossier … n'est pas lisible », « … a échoué (rsync code 23) ») and exits 1 — but the
dump is written (it runs first) **and still copied off-site** when `BACKUP_REMOTE` is set:
only the photo snapshot and its off-site copy are skipped. A **missing** folder only adds
a note to the journal message. Optional
`.env` line: `SAMPLE_PHOTO_HOST_DIR=/var/lib/qualilab/photos` (the default);
`SAMPLE_PHOTO_DIR` is set by `docker-compose.yml` (`/app/storage/photos`). nginx's
`client_max_body_size 10M` is enough (server limit 2 MB per photo).

### Lot 8 — 3. Deploy and check (on the VPS, as root)

- Read only, written down for step 5: `SELECT COUNT(*) FROM StockItem`, `StockMovement`,
  `PurchaseInvoice`, `Supplier`, `Serie`; the last migration
  `20261206030000_lot7_fournisseurs_paiements`, none unfinished.
- `sudo -u qualilab git pull --ff-only`; `docker compose build`; `docker compose stop app`;
  the dump of step 1; `bash scripts/deploy.sh`.

```bash
docker compose ps -a migrate                     # Exited (0)
docker compose logs migrate | tail -8            # 20261207020000_lot8_photos_prelevement applied
curl -s localhost:3000/api/health                # {"status":"ok","database":"connected"}
docker compose exec app id                       # uid=997(qualilab) gid=997(qualilab)
docker compose exec app sh -c 'touch /app/storage/photos/.w && rm /app/storage/photos/.w && echo ecriture-ok'
docker compose exec app ls /app/backup-journal   # still readable (the journal mount)
docker compose logs app --since 10m              # no error
curl -sI "http://localhost:3000/api/sample-photos/x" | grep -i content-security   # default-src 'none'; sandbox; frame-ancestors 'none'
```

- Read only: `SHOW TABLES LIKE 'SampleLinePhoto';` → one row, `SELECT COUNT(*) FROM
  SampleLinePhoto;` → 0; the counts written down unchanged.
- Run the backup once by hand, with the cron line's environment (`sudo` resets it: without
  `.env`, `DB_PASSWORD` and `SAMPLE_PHOTO_HOST_DIR` are unset):
  `sudo -u qualilab bash -c 'cd /opt/qualilab && set -a && . ./.env && set +a && bash scripts/backup-db.sh'`
  — **on production the cron runs as root** (step 2): there run
  `bash -c 'cd /opt/qualilab && set -a && . ./.env && set +a && bash scripts/backup-db.sh'` as root
  (as `qualilab` the photo snapshot is journalled failed: the folder is not readable; dumps made
  by root are owned by root and rotate the same)
  → the journal line is OK with « photos : 0 photo(s) … »; `ls /var/backups/qualilab/photos/` → one
  `AAAA-MM-JJ_HHMM` folder.
- Orphan sweep, dry run (expect 0 / 0): `docker compose run --rm -v
  /var/lib/qualilab/photos:/app/storage/photos -e SAMPLE_PHOTO_DIR=/app/storage/photos
  migrate npx tsx scripts/sweep-sample-photos.ts`.

### Lot 8 — 4. Production steps through the app (MAGASINIER / ADMIN, demo panel — never a password typed)

1. **C3, clean the 06/12 recette** — ✅ **already done on 06/12 08:08** by `v25-lot7-prod`'s own
   clean-up (reason « TEST UI — recette V25 du lot 7 (données de test) »; a cancelled invoice cannot
   be cancelled again). Checked 07/12: ANNULEE, 0 payment, suppliers archived, out of every export.
   The original instruction (no delete route, by design): for each of the 3 TEST
   purchase invoices, « Rouvrir » if paid, then « Annuler la saisie » with the reason
   « Données de recette du 06/12 (TEST) »; then archive the 2 TEST suppliers. Journal:
   `PURCHASE_INVOICE_REOPENED`, `PURCHASE_INVOICE_CANCELLED`, `SUPPLIER_ARCHIVED`.
   Cancelled invoices leave every export, total, alert and the « factures en devise » list.
2. **BP 55mm (A5) — only after the laboratory answers Q1.** Destroyed: a SORTIE of the
   whole quantity of that entry, with a note (MAGASINIER). Kept: **ADMIN** « Corriger » on
   that entry in the article's « Historique » (the administrator only — the magasinier
   does not see the button, the route answers 403; quantity in cartons, unit « carton de
   <n> », the carton's price, a reason — the figures of `LOT8-AVANCEMENT.md` §2 A and §3 A5).
   Then the laboratory discards the four stock-journal exports of 26–27/11 and exports
   again. A later re-import of the same workbook leaves that article alone (« suivi à la
   main — non touché », with the message « Une entrée de cet article a été corrigée … »):
   no adjustment brings the 4 200 back.
3. **S22 (ONSSA groups) — only after the laboratory validates the proposal**
   (`backups/lot8/s22-proposition.xlsx`, git-ignored): the click path of `ONSSA-CANEVAS.md`
   §5 (never « Créer la liste proposée (9 groupes) »), or `s22-appliquer.mts --apply
   --confirm-host <hôte> --actor <admin>` after its dry run.
4. **C1:** send the laboratory `backups/lot8/lignes-non-reprises-2026-12-07.xlsx` with the
   questions F-12 to F-16 (`RETOUR-LABO-06-12.md` §10). Do **not** re-import the 83 lines
   while the magasinier types any of them by hand (they would be created twice).

### Lot 8 — 5. Production recette (« TEST UI » only)

- A: on a « TEST UI » article: an entry over 100 000 DH refused then confirmed, an exit, a
  « Corriger » (levels recomputed, journal `STOCK_MOVEMENT_CORRECTED`), « dont périmés » and
  « Valeur à vérifier » on /magasin (the real BP 55mm triggers it until step 4.2).
- B: **a real Android phone and a real iPhone** (owner), on the « TEST UI » client: a visit
  with photos by « Appareil photo » and « Joindre photo », the camera-reload case
  (« Brouillon restauré »), upload « Photos : x / y envoyées », thumbnails at reception and
  validation, refused for the technicien (403), the full image in its sandboxed tab
  (check iOS Safari). Then purge the test séries (`purge-clients` removes the files) and
  run the sweep: 0 / 0.
- C: « Télécharger les lignes non reprises (Excel) » after an analysis of an invented
  journal: the file opens, nothing written.
- Then the 5-minute check below and the regression smoke (`demo-login-all-prod.mjs`,
  `v25-lot7-prod.mjs`).

### Lot 8 — 6. Rollback

`git checkout v1.13-avant-lot8` + `docker compose build` + `bash scripts/deploy.sh`, then
restore the dump of step 1 (removes `SampleLinePhoto` and every correction). Without the
dump: the old code ignores the new table; photos already taken stay on disk in
`/var/lib/qualilab/photos` (keep the folder — it is the only copy while `BACKUP_REMOTE` is
unset). Switches in `src/lib/lab-proposals.ts` (then a deploy): `PROGRAMMATEUR_SEES_SAMPLE_PHOTOS`
(off, Q3), `LIVE_CAMERA` (off: needs HTTPS + a domain, then `camera=(self)` in
`next.config.ts`).

## Lot 9 (07–08/12) — the sweep's fixes + the multi-casquettes system

> **DEPLOYED 14/12/2026 (VPS 02:23–02:31, PC 01:23–01:31): production runs `46f9ef1`**
> (= `master` = `lot2-retour-16-10`; restore tag `v1.14-avant-lot9` on `3597b4f`; dump
> `qualilab_avant-lot9.sql.gz`, 25 506 412 bytes, app stopped). Both migrations applied (63, none
> unfinished), data check all 0 with `UserRole` = 18, row counts unchanged, health ok, 0 error in
> the logs. Production recette passed and hostile re-check **PRÊT** — see « Lot 9 — done on
> 14/12 » below and `LOT9-AVANCEMENT.md` §10.
>
> *Before the deploy:* built and verified locally on `lot2-retour-16-10`: the sweep's fixes (tracker
> `LOT9-AVANCEMENT.md`, `HANDOFF.md` §8 « 2026-12-08 — lot 9 ») merged with the multi-casquettes
> branch `lot9-roles` (design and « as built » `ROLES-MULTI-CASQUETTES.md`, §10 wins; `HANDOFF.md`
> §8 « 2026-12-08 — multi-casquettes ») in « Lot 9 : intégration du système Multi-casquettes ».
> Production runs `3597b4f` (lot 8) plus docs commits. **One** window deploys both; there is no
> order between them on the server.

**Two additive migrations**, code otherwise; no new environment variable, no host change.
`User.role` is never rewritten: every existing account keeps exactly its accesses until an
administrator changes it in « Modifier les habilitations ». **After the deploy the administrator
has nothing to do.**

| Migration | What | Touches existing rows? |
|---|---|---|
| `20261208010000_lot9_casquettes` | table `UserRole` (unique `userId, role`; FK `User` ON DELETE CASCADE, `grantedById` ON DELETE SET NULL); `User.homeRole`, `privPrices`, `privClientRecords`, `privReportSend`, `privExports` (nullable); `AuditLog.actorRoles` (nullable) | **yes, data only:** one `UserRole` row per account = its role, plus `ACHATS` for each MAGASINIER and `QUALITE` for each VALIDATEUR / DIRECTION; the 4 privilege columns = what the role allows today |
| `20261208020000_lot9_habilitations_role` | `User.habilitationsRole` (nullable) | **yes, data only:** `habilitationsRole = role` for every account whose role is among its rows (all of them right after the first one) |

After them, the last migration is `20261208020000_lot9_habilitations_role` (63 in all).

### Lot 9 — 0. Before the window

- **Gates on the merged head** (`LOT9-AVANCEMENT.md` §9): tsc 0, eslint 0 errors, vitest all green,
  `npm run build` OK on next 16.4.6, `npm run scan:labo -- --range 2419a65..HEAD` → 0; the full
  local regression (desktop, Android, iPhone emulation) on the merged build.
- **Read only on production, written down** (nothing is changed by these queries; the answers
  decide what to tell the laboratory and give the « before » of the data check of step 3):
  1. **Roles before the migration** — the « before » of the data check:
     ```sql
     SELECT role, COUNT(*) FROM `User` GROUP BY role;
     SELECT COUNT(*) FROM `User` WHERE role NOT IN ('PRELEVEUR','RECEPTIONNISTE','PROGRAMMATEUR',
       'TECHNICIEN','VALIDATEUR','DIRECTION','GESTIONNAIRE','COMPTABLE','ADMIN','CLIENT','MAGASINIER');
     ```
     The second must read **0** (an unknown role gets no casquette — such an account cannot sign
     in today either). Expected after the migration: `COUNT(UserRole)` = `COUNT(User)` +
     MAGASINIER + VALIDATEUR + DIRECTION of the first query.
  2. **Negative readings** saved before lot 9 on a parameter **not** in °C now block the
     submission of their sample (« ne peut pas être négative »). A reading in °C (`°C`, `degC`,
     « degré Celsius ») may stay negative.
     ```sql
     SELECT s.code, p.name, p.unit, r.value FROM Result r
       JOIN Sample s ON s.id = r.sampleId JOIN AnalysisParameter p ON p.id = r.parameterId
      WHERE TRIM(r.value) REGEXP '^[-−–]' AND s.status NOT IN ('VALIDE','RAPPORT_ENVOYE','ANNULE');
     ```
     and the same on the per-unit readings (`ResultUnit.rawValue`). Each row: the technician
     corrects it (a typo) or, if it is a real temperature in a unit spelled otherwise, tell us the
     spelling.
  3. **EIL campaigns** that carry a verdict while « Prévue » / « En cours »: the screen now shows
     « verdict à revoir » and refuses to save until the user chooses « Résultats reçus » /
     « Clôturée » or ticks « Retirer le verdict »; a status-only API PATCH still answers 400.
     ```sql
     SELECT id, name, status, satisfactory FROM EilCampaign
      WHERE satisfactory IS NOT NULL AND status IN ('PREVUE','EN_COURS');
     ```
- **Behaviour changes to tell the users.**
  - *Sweep:* a sheet saved from another tab or by a colleague is refused (409) instead of
    erasing; programme saved from a stale version → 409; client sheet saved by two people →
    « modifiée entre-temps »; deactivation asks for confirmation; passwords made only of spaces
    are refused; after the reception the préleveur can still **add** a missing protocol photo
    (journalled « ajoutée après la réception ») but cannot replace or remove it, nor change
    interlocutor / reference / notes, and cannot add one once the paper protocol is noted
    received; the GESTIONNAIRE (commercial) and the COMPTABLE get the « bureau » payload of
    samples and séries (no technician, bench or validation fields); touch targets are 44 px up to
    1023 px wide (phones **and tablets**), compact from 1024 px; secondary grey text is darker.
  - *Multi-casquettes:* nothing changes for existing accounts (same landing page, same menu, same
    rights). For the administrator: « Modifier les habilitations » replaces the per-row role list
    on /admin/utilisateurs (casquettes, 4 privileges, accueil; a casquette Administrateur or
    Direction newly ticked is said once more before « Enregistrer »); new journal entries
    `USER_ROLES_CHANGED` / `USER_PRIVILEGES_CHANGED`, every `USER_*` entry names the account
    (« Compte : Nom (identifiant) ») and « Référence » finds an account by identifier, exact name
    or id. `/api/auth/admin/*` (Better Auth's own admin endpoints, never used by the app) answer
    404 instead of 403.

### Lot 9 — 1. Restore point

- **Code:** `git tag v1.14-avant-lot9 <commit production runs> && git push origin v1.14-avant-lot9`
  (`sudo -u qualilab git rev-parse --short HEAD` on the VPS — expected `3597b4f` or a docs commit
  after it); then `git checkout master && git merge --ff-only lot2-retour-16-10 && git push origin master`.
- **Database:** `/var/backups/qualilab/qualilab_avant-lot9.sql.gz`, **the app stopped**, right
  before `deploy.sh` (the commands of « Lot 2 du 16/10 » step 2 with this name: `gzip -t`,
  « -- Dump completed », ownership). The backup cron runs as root on this VPS (« Lot 8 » step 2):
  run the manual dump as root with the `.env` environment. **This dump is the only way back for the
  data**: the migrations write `UserRole` rows and the privilege columns.

### Lot 9 — 2. Host

Nothing: no folder, no variable, no nginx change.

### Lot 9 — 3. Deploy and check the migrations (on the VPS, as root)

- Read only, written down: `SELECT COUNT(*)` of `User`, `Serie`, `Sample`, `Result`, `ResultUnit`,
  `EilCampaign`, `AuditLog`; the last migration `20261207020000_lot8_photos_prelevement`, none
  unfinished; the two queries of step 0.1.
- `sudo -u qualilab git pull --ff-only`; `docker compose build`; `docker compose stop app`; the
  dump of step 1; `bash scripts/deploy.sh`.

```bash
docker compose ps -a migrate                     # Exited (0)
docker compose logs migrate | tail -8            # applied: 20261208010000_lot9_casquettes,
                                                 #          20261208020000_lot9_habilitations_role
curl -s localhost:3000/api/health                # {"status":"ok","database":"connected"}
docker compose exec app id                       # uid=997
docker compose logs app --since 10m              # no error, no « désynchronisé » warning
```

- The counts written down unchanged (`AuditLog` grows only by the deploy's own sign-ins);
  `SELECT COUNT(*) FROM UserRole` = the expected value of step 0.1.
- **The roles data check — run it right after the migration and again after the recette.**
  Every line must read **0** (on production, before anyone edits habilitations):

```sql
SELECT 'rows_mismatch' AS chk, COUNT(*) AS n FROM (
  SELECT u.id, u.role, GROUP_CONCAT(ur.role ORDER BY ur.role SEPARATOR ',') AS casquettes
  FROM `User` u LEFT JOIN `UserRole` ur ON ur.userId = u.id
  GROUP BY u.id, u.role
  HAVING casquettes IS NULL OR casquettes <> CASE u.role
    WHEN 'MAGASINIER' THEN 'ACHATS,MAGASINIER'
    WHEN 'VALIDATEUR' THEN 'QUALITE,VALIDATEUR'
    WHEN 'DIRECTION'  THEN 'DIRECTION,QUALITE'
    ELSE u.role END
) x
UNION ALL
SELECT 'stamp_mismatch', COUNT(*) FROM `User` WHERE habilitationsRole IS NULL OR habilitationsRole <> role
UNION ALL
SELECT 'privileges_mismatch', COUNT(*) FROM `User` WHERE NOT (
      privPrices        <=> (role IN ('COMPTABLE','ADMIN','DIRECTION','GESTIONNAIRE'))
  AND privClientRecords <=> (role IN ('PRELEVEUR','RECEPTIONNISTE','GESTIONNAIRE','ADMIN'))
  AND privReportSend    <=> (role IN ('VALIDATEUR','DIRECTION','ADMIN','GESTIONNAIRE'))
  AND privExports       <=> (role IN ('RECEPTIONNISTE','PROGRAMMATEUR','VALIDATEUR','DIRECTION',
                                      'GESTIONNAIRE','COMPTABLE','MAGASINIER','ADMIN')))
UNION ALL
SELECT 'homeRole_set', COUNT(*) FROM `User` WHERE homeRole IS NOT NULL
UNION ALL
SELECT 'principal_new_casquette', COUNT(*) FROM `User` WHERE role IN ('ACHATS','QUALITE');
```

(`rows_mismatch` = an account whose casquettes are not exactly its role's `LEGACY_CASQUETTES`;
`stamp_mismatch` = rows not stamped; `privileges_mismatch` = privileges other than today's.
Checked on the local copy: the 11 demo accounts and the portal account read exactly their role's
bundle and privileges.) Any non-zero line before the recette: stop, keep the app on the old code
(step 5) and investigate — never fix by hand. After administrators start editing habilitations the
lines count those edits: that is expected.

### Lot 9 — 4. Production recette (« TEST UI » client only, demo panel — never a password typed)

- **Smoke per demo account** — `demo-login-all-prod.mjs` → 11/11: each demo account lands on **the
  same page as before** with **the same menu** and caption, and no « Tous mes espaces » filter
  (only accounts with several spaces get one). Then one allowed screen and one refused one each:
  `pre1` /preleveur, /reception → redirect; `recep1` /reception, /validation → redirect; `param1`
  /programmation; `tech1` /technicien (no client name, no price), `/api/clients` → 403; `valid1`
  /validation and /qualite; `direction1` /validation and /qualite; `commercial1` /commercial,
  `/api/samples` carries no `technician` field (ADMIN's still does); `compta1` /comptabilite,
  `/api/stock/items` → 403; `magasin1` /magasin, /magasin/fournisseurs; `admin`
  /admin/utilisateurs: **no « désynchronisé » badge**, « Modifier les habilitations » on every row
  but the admin's own (greyed); the portal test account: /portail only.
- **/admin/journal:** the deploy wrote no `USER_ROLES_CHANGED` entry (the migration is not an
  action of a person).
- TESTPLAN §0 on desktop + phone emulation: sign in / out, a préleveur visit end to end on the
  « TEST UI » client, an invoice PDF, no horizontal overflow, no error overlay.
- On a « TEST UI » sample only: programme a count + a °C parameter; « -5 » on the count is refused
  at save, « -17 » in °C is stored; a second tab opened before a save → 409; the sheet's own next
  save → 200.
- On a « TEST UI » visit after its reception (préleveur): interlocutor change → refused; a missing
  photo can be added once, then neither replaced nor removed; the journal shows « avant → après »
  for a reception correction.
- /qualite/eil: no campaign of the laboratory is saved during the recette — only look.
- Phone: /admin/types-produits on a « TEST UI » family (44 px buttons), /validation of a
  « TEST UI » sample (table fits, « Indénombrable » wraps), the préleveur step indicator.
- No habilitation of a real account is edited during the recette.
- Then the roles data check of step 3 again (all 0), the 5-minute check below and the regression
  smoke (`v25-lot7-prod.mjs`); purge only the « TEST UI » data the recette created.

### Lot 9 — done on 14/12 (production `46f9ef1`)

- **Before the window (PC 01:21–01:22):** tree clean at `46f9ef1`, `scan:labo` 0; production on
  `3597b4f`, clean; step 0 queries: unknown roles 0, negative readings on open samples 0
  (`Result`) / 0 (`ResultUnit`), EIL campaigns with a verdict while PREVUE / EN_COURS 0; 15 users
  (18 `UserRole` rows expected).
- **Deploy (VPS clock):** pull 02:23:15, build 02:23:21–02:29:51 (exit 0), `stop app` 02:30:24,
  dump 02:30:26 (`gzip -t` OK, « Dump completed », `qualilab:qualilab`, made as root with the
  `.env` environment; `UPDATE Session` skipped as in lots 7–8), `deploy.sh` 02:30:43–02:31:25
  (exit 0). Migrate container exit 0: `20261208010000_lot9_casquettes`,
  `20261208020000_lot9_habilitations_role`.
- **Checks after:** step 3's data check all 0 (`rows_mismatch`, `stamp_mismatch`,
  `privileges_mismatch`, `homeRole_set`, `principal_new_casquette`, CLIENT with another casquette),
  `UserRole` 18 (MAGASINIER = ACHATS + MAGASINIER, VALIDATEUR = QUALITE + VALIDATEUR, DIRECTION =
  DIRECTION + QUALITE, every other account its role only), 0 `USER_ROLES_CHANGED` /
  `USER_PRIVILEGES_CHANGED`; row counts unchanged (User 15, Sample 244, Serie 109, Result 132,
  ResultUnit 50, EilCampaign 2, Invoice 10, PurchaseInvoice 497, StockMovement 48, AuditLog unchanged,
  Client 1 530, SampleLinePhoto 2); app uid 997, `/api/health` ok locally and on the public address.
- **Recette (« TEST UI » only, demo panel, no password typed — `.ui-tests/`, git-ignored):**
  - `l9-deploy/demo-home-prod.mjs`: 11/11 accounts land on their old `ROLE_HOME` with the menu
    captured on the old code just before the deploy, no « Tous mes espaces ».
  - `l9-prod-compat.mjs` **761/761**: accounts 175/175 desktop, 175/175 Android (+ tech1/tech2
    34/34), 175/175 iPhone (landing, menu, allowed / refused pages and API, prices as before);
    « Modifier les habilitations » of valid1 14/14 per device, opened and « Pré-cocher » **without
    saving** (0 write); D2 once on tech1 (Technicien + Réceptionniste) → 400, nothing written; portal
    routes 401 signed out, 403 for the admin.
  - `l9-prod-flows.mjs` **58/59** (the one FAIL, L3, is the script's comparison; the database
    shows the admin's approval refused and nothing written): série 111/26 on « TEST UI 2026-10-06
    Traiteur » — visit on Android, reception, programme (stale tab 409), blind bench (0 leak, two
    tabs 409), technical validation then approval by another person (iPhone), the same-person
    approval refused 409, report PDFs, invoice FAC-2026-0010 issued then cancelled, client sheet
    409 « modifiée entre-temps », /admin keyboard.
  - `l9-prod-achats.mjs` **344/345** (the one FAIL was the journal check counting the parallel
    recette; re-scoped `r2Rescoped` OK): magasin1 and admin open the 9 purchase / stock pages and
    their APIs; the 9 other accounts get 403 on every route and their home page on the pages; one
    « TEST UI » purchase invoice per run created then « Annuler la saisie »; the TEST supplier
    archived again.
- **Hostile re-check (14/12 01:57–02:10, read-only SELECTs + demo-panel GETs): PRÊT.** Every
  journalled write since the deploy (72 entries, 01:43:31–01:51:58) is on a « TEST UI » client or
  supplier, or a journal export; 0 user updated, 0 sample / invoice / purchase invoice created on a
  real client or supplier, 0 stock movement, 0 e-mail; users and casquettes identical to the
  snapshot taken before the recette; série 108/26 unchanged (PRELEVE, not received, 0 invoice line,
  3 journal entries of 07/12, both photos' SHA-256 equal in the database and on disk); demo
  landing + menus 11/11 again; « Mon compte », /admin/utilisateurs, /admin/journal 42/42 on desktop,
  Android and iPhone; logs since the deploy 0 error; backup cron line in place, tonight's 02:00
  backup OK.
- **Left on production (TEST only):** séries 110/26 (3 samples cancelled) and 111/26 (S3 cancelled;
  S1 and S2 VALIDE with RAP-2026-00054 / 00055 not sent — an issued report cannot be cancelled);
  FAC-2026-0009 and FAC-2026-0010 cancelled; 2 cancelled TEST purchase invoices. They used up two
  invoice numbers and two report numbers of the 2026 sequences (the owner's decision of 26/10:
  counters reset before the go-live).

### Lot 9 — 5. Rollback

- **Code rollback** (`git checkout v1.14-avant-lot9` + `docker compose build` +
  `bash scripts/deploy.sh`, no dump restore). The sweep's part writes nothing the old code cannot
  read. The old code ignores `UserRole` and the new columns and reads `User.role` only, so the
  rollback is **safe only while no account holds more than one casquette** — more exactly, while
  every account still holds exactly its role's casquettes and privileges. Run the data check of
  step 3 first: `rows_mismatch`, `privileges_mismatch` and `principal_new_casquette` must read 0
  (`homeRole_set` may not: only the landing page differs; `stamp_mismatch` is about the new code).
  Otherwise, under the old code:
  - a multi-casquette person loses every casquette but the principal one until the redeploy
    (tell them);
  - an account narrowed by the administrator gets its role's whole bundle back — **an
    over-grant**: a Magasinier without « Achats » sees the suppliers again, a Direction without
    PRIX sees the prices again. Ban such accounts for the window, or do not roll back;
  - an account whose principal is ACHATS or QUALITE cannot sign in (fails closed).
  **During a rollback, never create a second account for one person** (it would reopen the
  two-signature loophole).
- **Changes made by the old code during the window are honoured at the redeploy:** an account it
  created has no rows and reads its role's casquettes; an account whose role it changed reads its
  **new** role's casquettes and standard privileges (the stamp no longer matches) and shows
  « désynchronisé » on /admin/utilisateurs until an administrator saves its habilitations again.
- **Restoring the dump** of step 1 also removes every habilitation change and journal entry made
  since — only if the data check of step 3 failed. The migrations' columns and table are additive:
  the old code runs on them without a restore.


## After every deploy — 5-minute check

1. `/api/health` answers `ok`.
2. Log in, walk one sample: réception → saisie → validation → approbation.
3. Open the report PDF (proves Chromium works in the container).
4. `docker compose logs app --since 10m` — no errors.
5. The demo-accounts panel is **absent** from the login page
   (`NEXT_PUBLIC_DEMO_MODE=false`).

## Environment reference

See `.env.production.example` — every variable is documented there and in
`HANDOFF.md` §6. The two that gate real email delivery are `RESEND_API_KEY`
and `EMAIL_FROM`; without them, sends are journalised as `SIMULE` and the UI
says so.

## Go-live data (RETOUR-LABO-30-09.md §10)

The old software's catalogue (regulations, product types, criteria), its
clients and the client memory were imported in production on 2026-10-01
from `legacy-export/` (kept **outside the repo** on the development
machine, produced by `scripts/legacy/extract-legacy.py` from the restored
Firebird base, Docker container `qlabo-fb`). To redo it on a fresh base:
`/admin/import` → **Clients (export CSV)** with `clients.csv` (≤ 2 000 rows
per file), then **Mémoire des clients** with `memory.csv`, then
**Catalogue de l'ancien logiciel** with the three catalogue files — every
import is idempotent.

1. Real user accounts, then `scripts/disable-demo-accounts.sh` and
   `NEXT_PUBLIC_DEMO_MODE=false`; `RESEND_API_KEY` + `EMAIL_FROM` once the
   DNS is delegated.
2. *(done 2026-10-01 — production holds no test data)* Remove the
   demonstration clients and everything attached (séries, samples, reports,
   invoices, e-mail logs, memory) with the go-live tool,
   ADMIN only, dry run first (no screen on purpose):
   `POST /api/admin/maintenance/purge-clients`
   `{ "mode": "analyse", "clientIds": [...] }` lists what would go, then
   `{ "mode": "commit", "clientIds": [...], "confirm": "SUPPRIMER" }` removes
   it and brings the yearly counters back to the highest number still in
   use. One journal entry (`DEMO_DATA_PURGED`); the journal is never erased.
3. On switch-over day, `/admin/reglages` → **Compteurs de numérotation**:
   type the last N° de série and N° de contrôle issued by the old software,
   so the new system continues the year's sequences — and, if the laboratory
   continues its invoice numbering, the last invoice and credit-note numbers
   (« Factures (FAC-AAAA-NNNN) », « Avoirs (AV-AAAA-NNNN) ») **before the
   first real invoice**: a jump made later leaves a hole in the sequence of
   issued invoices. A counter never goes below a number already used.

