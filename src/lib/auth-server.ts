import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { admin, username } from "better-auth/plugins";
import { prisma } from "@/lib/prisma";
import { ROLES } from "@/lib/roles";
import { SESSION_ACTIVITY_UPDATE_AGE_S, SESSION_COOKIE_PREFIX } from "@/lib/session-idle";
import { closeIdleSessionHook } from "@/lib/session-idle-server";
import { signInLimitPlugin } from "@/lib/sign-in-limit-server";

/**
 * Origins allowed to call the auth endpoints (CSRF protection).
 *
 * Production origins come from BETTER_AUTH_TRUSTED_ORIGINS (comma-separated).
 * In development any localhost port is accepted, so the app can be served on
 * whichever port is free without breaking sign-in.
 */
function trustedOrigins(request?: Request): string[] {
  const configured = (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (process.env.NODE_ENV === "production") return configured;

  // Development: accept whichever localhost port the app is served on.
  const origin = request?.headers?.get("origin");
  const isLocal =
    !!origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

  return isLocal ? [...configured, origin] : configured;
}

/**
 * Better Auth server instance.
 *
 * Authentication (accounts, sessions, passwords) is handled here; the 7-role
 * *authorization* lives in `@/lib/auth` (`requireRole`) on top of it.
 *
 * Lab staff sign in with a username — Better Auth still stores an email per
 * user, so accounts created by the admin get a synthetic internal address
 * (see `internalEmailFor`). No mail is ever sent to it.
 */
export const auth = betterAuth({
  database: prismaAdapter(prisma, { provider: "mysql" }),
  secret: process.env.AUTH_SECRET,
  // Set BETTER_AUTH_URL to the public origin in production (e.g.
  // https://app.qualilab.ma). Left unset, the origin is derived from the
  // request, which is what we want on the VPS behind a reverse proxy.
  baseURL: process.env.BETTER_AUTH_URL,
  trustedOrigins,
  emailAndPassword: {
    enabled: true,
    // Internal tool: accounts are provisioned by the admin, not self-service.
    disableSignUp: true,
  },
  user: {
    additionalFields: {
      role: {
        type: "string",
        required: true,
        defaultValue: "PRELEVEUR",
        input: false,
      },
      // PORTAIL.md §1: the client a CLIENT (portal) account belongs to. Set
      // by the administrator only (POST /api/admin/users passes it to
      // createUser, so the account and its client are written in one
      // insert); `input: false` keeps it out of the self-service
      // update-user endpoint. The portal reads it again from the database
      // on every request (src/lib/portal-server.ts), never from the cookie.
      clientId: {
        type: "string",
        required: false,
        input: false,
      },
      // « Mot de passe à changer » (Q81, RETOUR-LABO-19-10.md H1): set by the
      // administrator's creation (POST /api/admin/users passes it to
      // createUser) and reset; cleared by the person's own change. Declared
      // here so the session read carries it (`getSession` in auth.ts) —
      // never an input of Better Auth's own endpoints.
      mustChangePassword: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
      // Lot 9 (ROLES-MULTI-CASQUETTES.md §1.2): « Accueil principal après
      // connexion » and the 4 transverse privileges (null = the standard of
      // the casquettes). Declared so the session read carries them
      // (`getSession`, auth.ts); `input: false`: written only by
      // `writeHabilitations` (habilitations-server.ts), never by an endpoint
      // of Better Auth.
      homeRole: { type: "string", required: false, input: false },
      // The stamp of the casquettes (§1.6): the rows count only while it
      // equals `role` (`readCasquettes`, casquettes.ts).
      habilitationsRole: { type: "string", required: false, input: false },
      privPrices: { type: "boolean", required: false, input: false },
      privClientRecords: { type: "boolean", required: false, input: false },
      privReportSend: { type: "boolean", required: false, input: false },
      privExports: { type: "boolean", required: false, input: false },
    },
  },
  session: {
    // Seven days for everyone: the préleveur's phone keeps its session that
    // long, whatever it does. Every other role is closed after 35 minutes
    // without activity by `hooks.before` below.
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    // A request stamps the session (`updatedAt`, and the expiry rolls) once a
    // minute at most: the stamp is the last activity the idle bound reads
    // (session-idle.ts). It used to be once a day. No `cookieCache`: the
    // session read would answer from the cookie, a session the idle bound
    // deleted included (session-idle.test.ts pins it).
    updateAge: SESSION_ACTIVITY_UPDATE_AGE_S,
  },
  hooks: {
    // The server's sign-out after inactivity (Q82): ahead of every auth
    // endpoint — the guards' session read included — a session idle past its
    // role's bound (30 min + 5, never the préleveur) is deleted, so it reads
    // as signed out everywhere. IdleLogout signs out first, in the browser.
    before: closeIdleSessionHook,
  },
  // Accounts are disabled, never deleted: every signature in the circuit
  // (validatedById, approvedById, audit actors…) points at a user row, and
  // the admin plugin's hard delete would null them all. 404 on that path.
  //
  // Self-service endpoints no screen uses are closed over HTTP too — every
  // account, a client's portal account included (PORTAIL.md §3), changes
  // only what the application's own audited routes let it change:
  // - /update-user: would let any account rename itself or change its
  //   identifier, which the administrator manages (/admin/utilisateurs);
  // - /update-session: no session field is meant to be written;
  // - /change-password: « Mon compte » goes through our own routes —
  //   POST /api/portail/compte/mot-de-passe (portal) and
  //   POST /api/compte/mot-de-passe (staff), both `changeOwnPassword` in
  //   password-change-server.ts (journal USER_PASSWORD_CHANGED, French
  //   messages, 5 wrong passwords per 15 min per account) — which call
  //   `auth.api.changePassword` server-side: `disabledPaths` only applies to
  //   HTTP requests, not to `auth.api.*`;
  // - /is-username-available: an anonymous oracle of who has an account;
  // - /sign-in/email: every sign-in goes through /sign-in/username (the form,
  //   the demo panel) — a second door would only be a second place to guess
  //   passwords, outside the per-account limit (sign-in-limit-server.ts).
  //
  // Lot 9 — every HTTP endpoint of the admin plugin, not only the delete.
  // They are closed today by accident (the plugin's permission table knows
  // « admin », not « ADMIN »); opened, /admin/set-role and /admin/update-user
  // would change `User.role` around `writeHabilitations` (D2, the journal),
  // and /admin/impersonate-user would let an administrator sign the second
  // validation under the Direction's name. The application's own audited
  // routes (/api/admin/users…) do all of it; the server-side
  // `auth.api.createUser` they call is not affected by `disabledPaths`.
  disabledPaths: [
    "/admin/remove-user",
    "/admin/create-user",
    "/admin/update-user",
    "/admin/set-role",
    "/admin/set-user-password",
    "/admin/ban-user",
    "/admin/unban-user",
    "/admin/list-users",
    "/admin/get-user",
    "/admin/list-user-sessions",
    "/admin/revoke-user-session",
    "/admin/revoke-user-sessions",
    "/admin/impersonate-user",
    "/admin/stop-impersonating",
    "/admin/has-permission",
    "/update-user",
    "/update-session",
    "/change-password",
    "/is-username-available",
    "/sign-in/email",
  ],
  // Better Auth's own rate limit (production only, its default) stays on
  // every path but the sign-in. Its sign-in rule — 3 requests per 10 s per
  // address — only restarts its count after a 10-second pause, so it really
  // meant « 3 sign-ins in a chain »: every PC of the laboratory leaves
  // through one NAT address, and colleagues signing in one after the other
  // (one every 6 s) were refused. /sign-in/username is limited by
  // `signInLimitPlugin` below instead (sign-in-limit.ts): 30 requests per
  // sliding minute per address, 10 wrong passwords per 15 minutes per
  // account and address, 100 per account from every address.
  rateLimit: {
    customRules: {
      "/sign-in/username": false,
    },
  },
  advanced: {
    // « qualilab.session_token »: the page guards read whether it is there
    // (`carriesSessionCookie`, session-idle.ts).
    cookiePrefix: SESSION_COOKIE_PREFIX,
    // The client's address for the sign-in rate limit and the sessions.
    // Behind nginx every request comes from 127.0.0.1: the address is the
    // one nginx writes (`proxy_set_header X-Real-IP $remote_addr`, which a
    // client cannot forge), then a single-value X-Forwarded-For. nginx
    // appends to an X-Forwarded-For the client sent, and Better Auth does
    // not trust a multi-valued chain: read alone, it sent every such request
    // to one shared « no-trusted-ip » bucket. The sign-in limits read the
    // same address (`getIp`, sign-in-limit-server.ts): all the laboratory's
    // PCs leave through one NAT address.
    ipAddress: {
      ipAddressHeaders: ["x-real-ip", "x-forwarded-for"],
    },
    useSecureCookies:
      process.env.AUTH_COOKIE_SECURE === "false"
        ? false
        : process.env.NODE_ENV === "production",
  },
  plugins: [
    username({
      // The same rule as the administration screen (3–30 characters, letters,
      // digits, « . _ - »): the plugin's default refuses a hyphen, and the
      // account creation would die with a 500 instead of a message.
      minUsernameLength: 3,
      maxUsernameLength: 30,
      usernameValidator: (value) => /^[a-z0-9._-]{3,30}$/i.test(value),
    }),
    admin({
      adminRoles: ["ADMIN"],
      defaultRole: "PRELEVEUR",
    }),
    // The sign-in limits (sign-in-limit.ts, sign-in-limit-server.ts): per
    // address, per account and address, per account; 429 until the window
    // ends. The account is not modified.
    signInLimitPlugin(),
  ],
});

/** Synthetic address for username-only lab accounts. Never receives mail. */
export function internalEmailFor(userName: string) {
  return `${userName.trim().toLowerCase()}@qualilab.local`;
}

export const APP_ROLES = ROLES;
