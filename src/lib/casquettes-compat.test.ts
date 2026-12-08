import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LEGACY_CASQUETTES, PRE_LOT9_ROLES, isRole, roleAllowed, type Role } from "./roles";
import { SAMPLE_STATUS_ORDER, canTransition, signsAdministratively, signsTechnically } from "./sample-status";
import { correctionRights, opensValidationPage, sampleLinkFor, verbsFor } from "./sample-verbs";
import { seesAdvance, seesBilling } from "./price-access";
import { benchHidesClient, colleaguesListed } from "./bench-access";
import { isCounterCreator } from "./quick-client";
import { canReopen, reopensReports } from "./report-amendment";
import { canEditConclusion, canReadReports, sendsReports } from "./report-actions";
import { canManageLegacyLinks } from "./legacy-history-links";
import { serieActionRefusal } from "./serie-validation";
import { idleTimeoutFor } from "./idle-policy";
import { accountPath } from "./password-change";
import { restrictedAs } from "./capacity";
import { getDashboardPath } from "./roles";

/**
 * Lot 9 — backward compatibility first (ROLES-MULTI-CASQUETTES.md §1.5,
 * §2.4): the migration gives each existing account the casquettes of
 * `LEGACY_CASQUETTES[role]`. Every decision must read that bundle exactly
 * as it read the one role before — the guards of every page and route, and
 * every access helper. And no decision may read `session.role` any more.
 */

const SRC = fileURLToPath(new URL("..", import.meta.url));

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "generated" && name !== "node_modules") out.push(...sourceFiles(path));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

const FILES = sourceFiles(SRC).map((path) => ({
  name: relative(SRC, path).replaceAll("\\", "/"),
  source: readFileSync(path, "utf8"),
}));

/** The role lists of every guard call written with literals. */
const GUARD_LISTS: { file: string; roles: Role[] }[] = FILES.flatMap((file) =>
  [...file.source.matchAll(/(?:requireRole|requireApiRole|roleAllowed\([^,]+,\s*\[)\(?([^)\]]*)[)\]]/g)]
    .map((match) => [...match[1].matchAll(/"([A-Z_]+)"/g)].map((role) => role[1]).filter(isRole))
    .filter((roles) => roles.length > 0)
    .map((roles) => ({ file: file.name, roles }))
);

/**
 * A guard list as it read before lot 9: each casquette added by lot 9
 * (ACHATS, QUALITE) stands for the pre-lot-9 roles whose legacy bundle
 * carries it (MAGASINIER; VALIDATEUR and DIRECTION).
 */
function beforeLot9(roles: readonly Role[]): Role[] {
  const out = new Set<Role>();
  for (const role of roles) {
    if ((PRE_LOT9_ROLES as readonly Role[]).includes(role)) out.add(role);
    else for (const legacy of PRE_LOT9_ROLES) if (LEGACY_CASQUETTES[legacy].includes(role)) out.add(legacy);
  }
  return [...out];
}

/** A decision of one role vs the same decision of its legacy bundle. */
function same<T>(decide: (roles: Role | readonly Role[]) => T) {
  for (const role of PRE_LOT9_ROLES) {
    expect(decide(LEGACY_CASQUETTES[role]), role).toEqual(decide(role));
  }
}

describe("backward compatibility — each existing account keeps exactly its accesses", () => {
  it("the guards: every page and route admits the legacy bundle exactly as it admitted the role", () => {
    expect(GUARD_LISTS.length).toBeGreaterThan(100);
    for (const { file, roles } of GUARD_LISTS) {
      // Slice S3 (D3 and the pôle 3 split) wrote the two new casquettes into
      // guards that admitted, before lot 9, the roles whose bundle carries
      // them: QUALITE stands where VALIDATEUR and DIRECTION stood, ACHATS
      // where MAGASINIER stood. So the role is read against the guard as it
      // was written then — the new casquette replaced by those roles.
      const before = beforeLot9(roles);
      for (const role of PRE_LOT9_ROLES) {
        expect(roleAllowed(LEGACY_CASQUETTES[role], roles), `${file} ${role}`).toBe(roleAllowed(role, before));
      }
    }
  });

  it("the guards against master's own lists, frozen before lot 9 (not rebuilt from today's source)", () => {
    // guard-lists-before-lot9.json: every guard list of master @ 2419a65,
    // read from git once and never regenerated. A role dropped from (or
    // added to) a guard during lot 9 shows here, file by file — the test
    // above cannot see it, since it reads the lists it checks.
    const frozen = (
      JSON.parse(readFileSync(new URL("./guard-lists-before-lot9.json", import.meta.url), "utf8")) as {
        files: Record<string, string[]>;
      }
    ).files;
    const key = (roles: readonly string[]) => [...roles].filter(isRole).sort().join(",");
    const today = new Map<string, string[]>();
    for (const { file, roles } of GUARD_LISTS) today.set(file, [...(today.get(file) ?? []), key(beforeLot9(roles))]);
    // Routes lot 9 created: no list on master.
    const NEW_IN_LOT9 = new Set(["app/api/admin/users/[id]/habilitations/route.ts"]);
    for (const file of new Set([...Object.keys(frozen), ...today.keys()])) {
      if (NEW_IN_LOT9.has(file) && !(file in frozen)) continue;
      const before = (frozen[file] ?? []).map((list) => key(list.split(","))).filter(Boolean).sort();
      expect((today.get(file) ?? []).sort(), file).toEqual(before);
    }
  });

  it("the signatures and the transitions", () => {
    same(signsTechnically);
    same(signsAdministratively);
    same((roles) =>
      SAMPLE_STATUS_ORDER.flatMap((from) => [...SAMPLE_STATUS_ORDER, "ANNULE" as const].map((to) => canTransition(from, to, roles, "motif").ok))
    );
    same((roles) => (["validate", "approve", "send"] as const).map((action) => serieActionRefusal(action, roles)));
  });

  it("the circuit's verbs and links", () => {
    same((roles) => SAMPLE_STATUS_ORDER.map((status) => correctionRights(roles, status)));
    same(opensValidationPage);
    same((roles) => sampleLinkFor(roles, "s1", "se1"));
    same((roles) => SAMPLE_STATUS_ORDER.map((status) => verbsFor({ status, hasReport: true }, roles)));
  });

  it("prices, the bench, the counter, the reports, the legacy history", () => {
    same(seesBilling);
    same(seesAdvance);
    same((roles) => benchHidesClient(roles, true));
    same((roles) => colleaguesListed(roles, true));
    same((roles) => restrictedAs(roles, "TECHNICIEN"));
    same((roles) => restrictedAs(roles, "PRELEVEUR"));
    same(isCounterCreator);
    same(reopensReports);
    same((roles) => SAMPLE_STATUS_ORDER.map((status) => canReopen(status, roles)));
    same(sendsReports);
    same(canReadReports);
    same((roles) => [canEditConclusion(roles, true), canEditConclusion(roles, false)]);
    same(canManageLegacyLinks);
  });

  it("the session: idle timeout, « Mon compte », the landing page", () => {
    same(idleTimeoutFor);
    same(accountPath);
    for (const role of PRE_LOT9_ROLES) expect(getDashboardPath(role), role).not.toBe("/login");
  });
});

describe("no decision reads `session.role` any more (§2.4)", () => {
  /**
   * `session.role` is the principal casquette: shown (labels, the shell),
   * never decided upon. Every other read goes through `via` / `roles`.
   */
  const ALLOWED: Record<string, RegExp> = {
    // « Mon compte » shows the account's label and lab function.
    "app/compte/page.tsx": /roleFunction\(session\.role\)|ROLE_LABELS\[session\.role\]/,
    // The landing page after a password change: the home first, the principal as fallback.
    "lib/password-change-server.ts": /session\.homeRole \?\? session\.role/,
    // The shell's display (shell-user.ts).
    "lib/shell-user.ts": /role: session\.role,/,
  };

  it("in pages, routes, components and helpers", () => {
    const offenders: string[] = [];
    for (const file of FILES) {
      for (const line of file.source.split("\n")) {
        if (!/\bsession\.role\b/.test(line)) continue;
        if (/^\s*(\*|\/\/)/.test(line)) continue;
        if (ALLOWED[file.name]?.test(line)) continue;
        offenders.push(`${file.name}: ${line.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("never an inline comparison of a session's role", () => {
    const inline = FILES.filter((file) => /session\.(role|via|roles)\s*[!=]==/.test(file.source)).map((file) => file.name);
    expect(inline).toEqual([]);
  });
});
