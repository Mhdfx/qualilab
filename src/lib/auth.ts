import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth-server";
import { IDLE_LOGIN_HREF } from "@/lib/idle-policy";
import { isBanActive } from "@/lib/portal-access";
import {
  PASSWORD_CHANGE_API_ERROR,
  accountPath,
  landingPath,
  passwordChangeBlocks,
} from "@/lib/password-change";
import { ESPACE_HEADER, narrowToEspace } from "@/lib/capacity";
import { principalRoleFor, sessionRolesOf } from "@/lib/casquettes";
import { effectivePrivileges, type Privilege } from "@/lib/privileges";
import {
  admittedBy,
  getDashboardPath,
  isRole,
  roleAllowed,
  type Role,
} from "@/lib/roles";
import { carriesSessionCookie } from "@/lib/session-idle";
import { revokedLoginHref } from "@/lib/session-revocation";
import { revokedSessionCause } from "@/lib/session-revocation-server";

export type { Role };
export { getDashboardPath, landingPath };

export type SessionUser = {
  id: string;
  /**
   * The id of the session row (never its token) — the portal's login
   * journal, one « PORTAL_LOGIN » per session (`logPortalLogin`), reads it
   * here instead of asking Better Auth for the session a second time.
   */
  sessionId: string;
  username: string;
  name: string;
  /**
   * The principal casquette (`User.role`, ROLES-MULTI-CASQUETTES.md §1.3):
   * display and legacy only — never an access decision (casquettes-compat.test.ts).
   */
  role: Role;
  /** Lot 9 — every casquette the account holds (`UserRole` rows, else `LEGACY_CASQUETTES[role]`). */
  roles: readonly Role[];
  /**
   * Lot 9 — the casquettes through which THIS request was admitted
   * (`roles ∩ guard list`, narrowed to the space the screen declared). Every
   * access decision of a page or route reads `via`. Outside a guard: `roles`.
   */
  via: readonly Role[];
  /** Lot 9 — « Accueil principal après connexion »: always one of `roles`. */
  homeRole: Role;
  /** Lot 9 — the 4 transverse privileges the account holds (privileges.ts). */
  privileges: ReadonlySet<Privilege>;
  /**
   * « Mot de passe à changer » (Q81, RETOUR-LABO-19-10.md H1): the
   * administrator created the account or reset its password. Until the person
   * chooses their own, the guards below open « Mon compte » only.
   */
  mustChangePassword: boolean;
};

/** The accounts already reported as stale by this process (one log line each). */
const staleReported = new Set<string>();

/**
 * Rows written for another role than today's (§1.6): the account works with
 * its role's legacy casquettes, and the administrators see « désynchronisé »
 * on /admin/utilisateurs until its habilitations are saved again.
 */
function warnStaleOnce(userId: string, role: string) {
  if (staleReported.has(userId)) return;
  staleReported.add(userId);
  console.warn("[auth] casquettes désynchronisées : rôle modifié hors de « Modifier les habilitations »", {
    userId,
    role,
  });
}

/**
 * Current session, or null. Safe to call from any server component or route.
 *
 * Authorization rule for the whole app: never trust the client. Every page and
 * every route handler resolves the session here and goes through one of the
 * guards below — hiding a control in the UI is not access control.
 *
 * Read once per server render (React's `cache`): a layout and its page share
 * the read, and with it Better Auth's idle check (session-idle-server.ts).
 * Never shared between two requests; outside a render it is read at each call.
 */
export const getSession = cache(async (): Promise<SessionUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return null;

  const user = session.user as typeof session.user & {
    username?: string | null;
    role?: string | null;
    banned?: boolean | null;
    banExpires?: Date | string | null;
    mustChangePassword?: boolean | null;
    homeRole?: string | null;
    habilitationsRole?: string | null;
    privPrices?: boolean | null;
    privClientRecords?: boolean | null;
    privReportSend?: boolean | null;
    privExports?: boolean | null;
  };
  if (!isRole(user.role)) return null;
  // A disabled account is out at once, even should a session have survived
  // the ban (PATCH /api/admin/users/[id] deletes them; this is the backstop).
  if (isBanActive(user.banned, user.banExpires)) return null;

  // Lot 9: the casquettes — one indexed query (`@@unique([userId, role])`),
  // once per render thanks to `cache`. The stamp (`habilitationsRole`)
  // travels with the session read: rows written for another role than
  // today's are stale (a rollback changed it) and the account reads that
  // role's legacy casquettes with their standard privileges (§1.6).
  // Imported on demand: the modules that import this one for its types or
  // guards (and their tests) do not open a database client.
  const { prisma } = await import("@/lib/prisma");
  const rows = await prisma.userRole.findMany({ where: { userId: user.id }, select: { role: true } });
  const read = sessionRolesOf(user.role, user.habilitationsRole ?? null, rows.map((row) => row.role));
  if (!read) return null;
  const { roles, rowsInForce } = read;
  if (read.stale) warnStaleOnce(user.id, user.role);
  // The accueil and the privilege columns were written with the rows.
  const homeRole =
    rowsInForce && isRole(user.homeRole) && roles.includes(user.homeRole)
      ? user.homeRole
      : roles.includes(user.role)
        ? user.role
        : principalRoleFor(roles, null);

  return {
    id: user.id,
    sessionId: session.session.id,
    username: user.username ?? "",
    name: user.name ?? "",
    role: user.role,
    roles,
    via: roles,
    homeRole,
    // Read with the session, in the same query (Better Auth additional
    // fields, auth-server.ts): never stale, never an extra round trip.
    privileges: effectivePrivileges(roles, rowsInForce ? user : null),
    mustChangePassword: user.mustChangePassword === true,
  };
});

/**
 * The space the request declared (`x-qualilab-espace`), read by the guards
 * to narrow `via` (`narrowToEspace`: only ever narrows). Outside a request
 * (a test, a script) there is none.
 */
async function declaredEspace(): Promise<string | null> {
  try {
    return (await headers()).get(ESPACE_HEADER);
  } catch {
    return null;
  }
}

/** The session as a guard admitting it through `allowed` hands it on (`via`). */
async function admitted(session: SessionUser, allowed: readonly Role[]): Promise<SessionUser> {
  return { ...session, via: narrowToEspace(admittedBy(session.roles, allowed), await declaredEspace()) };
}

/**
 * Where a page sends a request without a session. The session cookie still
 * there means the server closed that session — idle past its bound
 * (session-idle-server.ts), the tab reopened the next morning — so the
 * sign-in page says « Session fermée après inactivité. », as after the
 * browser's own sign-out (IdleLogout). No cookie: a plain /login (never
 * signed in, or « Déconnexion », which deletes it). A session the
 * administrator closed (reset, disabling, a portal account's scope) — or
 * the person's own password change, made on another device — left a marker
 * (session-revocation.ts): the sign-in page says that instead
 * (`/login?motif=reinitialisation`, `desactivation`, `acces`, `changement`).
 * Looked up for a correctly signed cookie only: a forged one costs no query.
 */
export async function signedOutPath(): Promise<string> {
  const cookie = (await headers()).get("cookie");
  if (!carriesSessionCookie(cookie)) return "/login";
  const revoked = await revokedCauseOf(cookie);
  return revoked ? revokedLoginHref(revoked) : IDLE_LOGIN_HREF;
}

/**
 * The marker of the cookie's session, read in Better Auth's verification
 * store (its read also clears the expired rows) with its secret. Any
 * failure is no marker: the idle notice, never an error page.
 */
async function revokedCauseOf(cookie: string | null) {
  try {
    const ctx = await auth.$context;
    return await revokedSessionCause(
      cookie,
      (identifier) => ctx.internalAdapter.findVerificationValue(identifier),
      ctx.secret
    );
  } catch {
    return null;
  }
}

/**
 * What a guard lets through besides its roles. Every guard but the ones of
 * « Mon compte » and of the password change (`passwordChangeGuards`) stops
 * an account whose password must be changed.
 */
type GuardScope = { allowsPasswordChange: boolean };

const EVERY_SCREEN: GuardScope = { allowsPasswordChange: false };
const PASSWORD_CHANGE_SCREEN: GuardScope = { allowsPasswordChange: true };

/** The one page guard behind `requireRole` and `passwordChangeGuards.requireRole`. */
async function guardPage(allowed: readonly Role[], scope: GuardScope): Promise<SessionUser> {
  const session = await getSession();
  if (!session) redirect(await signedOutPath());
  if (passwordChangeBlocks(session, scope)) redirect(accountPath(session.roles));
  if (!roleAllowed(session.roles, allowed)) {
    // Their own dashboard — or their « Mon compte » while the password must
    // be changed (`landingPath`), so a wrong role never costs a second hop.
    redirect(landingPath(session));
  }
  return admitted(session, allowed);
}

/** The one API guard behind `requireApiRole` and `passwordChangeGuards.requireApiRole`. */
async function guardApi(allowed: readonly Role[], scope: GuardScope): Promise<SessionUser | NextResponse> {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
  }
  if (passwordChangeBlocks(session, scope)) {
    return NextResponse.json({ error: PASSWORD_CHANGE_API_ERROR }, { status: 403 });
  }
  if (!roleAllowed(session.roles, allowed)) {
    return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
  }
  return admitted(session, allowed);
}

/**
 * Page guard: returns the session or redirects.
 *
 * - not signed in                → /login (`?motif=inactivite` when the
 *                                  server closed the session; `reinitialisation`,
 *                                  `desactivation`, `acces`, `changement` when
 *                                  it was closed on purpose — `signedOutPath`)
 * - password to change (Q81)     → « Mon compte » (/compte, /portail/compte)
 * - signed in, wrong role        → their own dashboard (never a dead end)
 *
 * Without roles, any laboratory account passes — never a portal (CLIENT)
 * account, which only ever opens /portail (PORTAIL.md §3, `roleAllowed`).
 */
export async function requireRole(...allowed: Role[]): Promise<SessionUser> {
  return guardPage(allowed, EVERY_SCREEN);
}

/** Page guard for screens any laboratory account may open (never the portal's). */
export async function requireSession(): Promise<SessionUser> {
  return requireRole();
}

/**
 * API guard. Returns either the session or the response to return as-is
 * (without roles: any laboratory account, never a portal one):
 *
 *   const guard = await requireApiRole("TECHNICIEN");
 *   if (guard instanceof NextResponse) return guard;
 *
 * 401 signed out; 403 « Choisissez d'abord votre mot de passe (Mon compte). »
 * while the password must be changed (Q81); 403 « Accès refusé. » for a
 * role it does not list.
 */
export async function requireApiRole(
  ...allowed: Role[]
): Promise<SessionUser | NextResponse> {
  return guardApi(allowed, EVERY_SCREEN);
}

/**
 * The guards of « Mon compte » and of the password change only — the
 * screens an account whose password must be changed may still open (Q81):
 * /compte (layout and page), /portail/compte and the portal's layout around
 * it (`requirePortalPage({ allowsPasswordChange: true })`),
 * POST /api/compte/mot-de-passe and POST /api/portail/compte/mot-de-passe.
 * Same roles, same answers as `requireRole` / `requireApiRole` otherwise.
 * `password-change-guards.test.ts` pins that no other file uses them.
 */
export const passwordChangeGuards = {
  requireRole: (...allowed: Role[]): Promise<SessionUser> => guardPage(allowed, PASSWORD_CHANGE_SCREEN),
  requireApiRole: (...allowed: Role[]): Promise<SessionUser | NextResponse> =>
    guardApi(allowed, PASSWORD_CHANGE_SCREEN),
} as const;
