import { NextResponse } from "next/server";
import { passwordChangeGuards } from "@/lib/auth";
import { changeOwnPassword } from "@/lib/password-change-server";

/**
 * « Mon compte » of the laboratory's staff (/compte): a signed-in account
 * changes its own password. Every laboratory role, named one by one — never
 * the portal's CLIENT, which has its own route (/api/portail/compte/…).
 *
 * Better Auth checks the current password and closes the account's other
 * sessions (another PC still signed in on the account is signed out); the
 * renewed cookie is passed back. Journal: USER_PASSWORD_CHANGED
 * `{ username, portal: false }`. Five wrong current passwords in 15 minutes
 * lock the change for the account (429, `passwordChangeLimiter`).
 *
 * Open to an account whose password must be changed (Q81) — every other
 * route answers it 403 (`passwordChangeGuards`); the change clears the flag
 * and answers `redirectTo`, the account's dashboard.
 */
export async function POST(request: Request) {
  const session = await passwordChangeGuards.requireApiRole(
    "PRELEVEUR",
    "RECEPTIONNISTE",
    "PROGRAMMATEUR",
    "TECHNICIEN",
    "VALIDATEUR",
    "DIRECTION",
    "GESTIONNAIRE",
    "COMPTABLE",
    "MAGASINIER",
    "ADMIN",
    // Lot 9, ROLES-MULTI-CASQUETTES.md §2.2: the two new casquettes.
    "ACHATS",
    "QUALITE"
  );
  if (session instanceof NextResponse) return session;
  return changeOwnPassword(request, session, { portal: false });
}
