import { CASQUETTES_SELECT, casquettesOf, inPoleOrder } from "@/lib/casquettes";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isRole, rolesOf, type RoleSet } from "@/lib/roles";

/**
 * Actions of the billing, report-amendment and portal slices (FACTURATION.md
 * §5, AMENDEMENT.md §2–3, PORTAIL.md §2). Write them through these constants
 * rather than retyping the strings: the journal (/admin/journal) labels each
 * of them, and a typo would show up there as a raw code.
 */
export const AUDIT_ACTIONS = {
  /** A draft invoice saved without a number. */
  INVOICE_DRAFT_CREATED: "INVOICE_DRAFT_CREATED",
  INVOICE_DRAFT_UPDATED: "INVOICE_DRAFT_UPDATED",
  INVOICE_DRAFT_DELETED: "INVOICE_DRAFT_DELETED",
  /** A number « FAC-AAAA-NNNN » drawn — metadata `{ number }`. */
  INVOICE_ISSUED: "INVOICE_ISSUED",
  /** Metadata `{ number, reason }`. */
  INVOICE_CANCELLED: "INVOICE_CANCELLED",
  /** Metadata `{ number, creditedNumber, total, reason }`. */
  CREDIT_NOTE_ISSUED: "CREDIT_NOTE_ISSUED",
  /** Metadata `{ number, amount, mode }`. */
  PAYMENT_RECORDED: "PAYMENT_RECORDED",
  /** Metadata `{ number, amount, mode, reason }`. */
  PAYMENT_DELETED: "PAYMENT_DELETED",
  /** « Rouvrir pour amendement » — metadata `{ number, reason }`. */
  REPORT_REOPENED: "REPORT_REOPENED",
  /** Amended report approved — metadata `{ number, version, note }`. */
  REPORT_AMENDED: "REPORT_AMENDED",
  /** « Corriger avant envoi » (lot 5A, K11) — metadata `{ number, version, reason }`. */
  REPORT_CORRECTED_BEFORE_SEND: "REPORT_CORRECTED_BEFORE_SEND",
  /** The corrected version issued again in place (K11) — metadata `{ number, version, reason, corrections }`. */
  REPORT_CORRECTION_ISSUED: "REPORT_CORRECTION_ISSUED",
  /** Duplicate PDF printed — metadata `{ number }`. */
  REPORT_DUPLICATE: "REPORT_DUPLICATE",
  /** A CLIENT account opened the portal — metadata `{ clientId }`. */
  PORTAL_LOGIN: "PORTAL_LOGIN",
  /**
   * Lot 8 (A3) — « Corriger l'entrée » of a stock entry (entity StockItem) —
   * metadata `{ name, movementId, day, reason, changes, before, after, level, relevelled }`.
   */
  STOCK_MOVEMENT_CORRECTED: "STOCK_MOVEMENT_CORRECTED",
  /** Lot 8, B1 — a « Photo du prélèvement » added — metadata `{ serialNumber, lineNumber, slot, bytes, sha256 }`. */
  SAMPLE_PHOTO_ADDED: "SAMPLE_PHOTO_ADDED",
  /** Its full-size image opened (a thumbnail is not journalled) — metadata `{ serialNumber, lineNumber, slot }`. */
  SAMPLE_PHOTO_VIEWED: "SAMPLE_PHOTO_VIEWED",
  /** Deleted — metadata `{ serialNumber, lineNumber, slot, sha256, takenById }`. */
  SAMPLE_PHOTO_DELETED: "SAMPLE_PHOTO_DELETED",
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

/**
 * Lot 9 (ROLES-MULTI-CASQUETTES.md §4 e) — `AuditLog.actorRoles`: the
 * casquettes the actor held when the entry was written, in pôle order,
 * comma-joined (« RECEPTIONNISTE,PROGRAMMATEUR »); null for none. The bulk
 * writers (`tx.auditLog.createMany`) fill it from their session with this.
 */
export function actorRolesValue(roles: RoleSet | null | undefined): string | null {
  const held = inPoleOrder(rolesOf(roles));
  return held.length > 0 ? held.join(",").slice(0, 191) : null;
}

/** The parsed `actorRoles` of an entry: null before lot 9 (« non enregistrées »). */
export function actorRolesOf(value: string | null | undefined): string[] | null {
  if (!value) return null;
  const roles = inPoleOrder(value.split(",").filter(isRole));
  return roles.length > 0 ? roles : null;
}

/**
 * The actor's casquettes for `logAudit` and the bulk writers without a
 * session at hand: one read of the account with its `UserRole` rows
 * (`readCasquettes`: the role's legacy bundle when its rows are not in
 * force, §1.6). A failure leaves the
 * field empty — the journal entry itself is what counts.
 */
export async function readActorRoles(actorId: string | null): Promise<string | null> {
  if (!actorId) return null;
  try {
    const user = await prisma.user.findUnique({ where: { id: actorId }, select: CASQUETTES_SELECT });
    return user ? actorRolesValue(casquettesOf(user)) : null;
  } catch {
    return null;
  }
}

/**
 * Traceability helper — call from every mutation.
 *
 * The lab must be able to answer "who did what, and when" on any record, so
 * writing the audit entry is part of the operation, not an optional extra.
 * Auditing must never break the business action: failures are logged, swallowed.
 * Answers whether the entry was written — a caller that remembers it (the
 * portal's login journal) must not remember a write that failed.
 *
 * Lot 9: the entry also records the actor's casquettes at that moment
 * (`actorRoles`) — given by the caller, or read here.
 */
export async function logAudit(params: {
  actorId: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
  /** The actor's casquettes when the caller already has them (its session). */
  actorRoles?: RoleSet;
}): Promise<boolean> {
  try {
    const actorRoles =
      params.actorRoles !== undefined
        ? actorRolesValue(params.actorRoles)
        : await readActorRoles(params.actorId);
    await prisma.auditLog.create({
      data: {
        actorId: params.actorId,
        action: params.action,
        entity: params.entity,
        entityId: params.entityId ?? null,
        metadata: params.metadata ? JSON.stringify(params.metadata) : null,
        ...(actorRoles ? { actorRoles } : {}),
      },
    });
    return true;
  } catch (error) {
    console.error("[audit] failed to record entry", {
      action: params.action,
      entity: params.entity,
      entityId: params.entityId,
      error,
    });
    return false;
  }
}

/**
 * A journal entry written in the caller's transaction (lot 9, ISO e): it
 * lands with the change it records or not at all — never swallowed, so a
 * change of habilitations cannot persist without its entry. The actor's
 * casquettes come from its session.
 */
export async function logAuditInTx(
  tx: Prisma.TransactionClient,
  params: {
    actorId: string | null;
    action: string;
    entity: string;
    entityId?: string | null;
    metadata?: Record<string, unknown>;
    actorRoles: RoleSet;
  }
): Promise<void> {
  const actorRoles = actorRolesValue(params.actorRoles);
  await tx.auditLog.create({
    data: {
      actorId: params.actorId,
      action: params.action,
      entity: params.entity,
      entityId: params.entityId ?? null,
      metadata: params.metadata ? JSON.stringify(params.metadata) : null,
      ...(actorRoles ? { actorRoles } : {}),
    },
  });
}
