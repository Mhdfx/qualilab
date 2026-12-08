import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { validateSupplier } from "@/lib/achat-validation";
import { isoDayOf } from "@/lib/date-only";

/**
 * Suppliers — Phase 6. Operated by the « Achats Fournisseurs » casquette
 * (lot 9, D3 of 07/12: ACHATS, decoupled from the stock's MAGASINIER;
 * every account that was MAGASINIER holds both) — ADMIN keeps oversight,
 * as everywhere. Suppliers are archived, never deleted: their invoices are
 * the lab's payment history.
 */
export async function GET(request: Request) {
  const session = await requireApiRole("ACHATS", "ADMIN");
  if (session instanceof NextResponse) return session;

  const { searchParams } = new URL(request.url);
  const includeArchived = searchParams.get("archived") === "true";
  // Lot 7C — `type=national|international` filters by the supplier's type.
  const type = searchParams.get("type")?.trim().toUpperCase();
  const kind = type === "NATIONAL" || type === "INTERNATIONAL" ? type : null;

  const suppliers = await prisma.supplier.findMany({
    where: { ...(includeArchived ? {} : { archived: false }), ...(kind ? { kind } : {}) },
    orderBy: { name: "asc" },
    include: {
      _count: {
        select: { invoices: { where: { status: "A_PAYER" } } },
      },
    },
  });

  return NextResponse.json(
    suppliers.map(({ _count, ...supplier }) => ({
      ...supplier,
      // Lot 3D (M7): calendar days « AAAA-MM-JJ », as the forms read them.
      taxCertificateDate: supplier.taxCertificateDate ? isoDayOf(supplier.taxCertificateDate) : null,
      taxCertificateValidUntil: supplier.taxCertificateValidUntil ? isoDayOf(supplier.taxCertificateValidUntil) : null,
      unpaidInvoices: _count.invoices,
    }))
  );
}

export async function POST(request: Request) {
  const session = await requireApiRole("ACHATS", "ADMIN");
  if (session instanceof NextResponse) return session;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }

  const validated = validateSupplier((body ?? {}) as Record<string, unknown>);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const duplicate = await prisma.supplier.findUnique({
    where: { name: validated.value.name },
    select: { id: true },
  });
  if (duplicate) {
    return NextResponse.json(
      { error: "Un fournisseur porte déjà ce nom." },
      { status: 409 }
    );
  }

  const supplier = await prisma.supplier.create({ data: validated.value });

  await logAudit({
    actorId: session.id,
    action: "SUPPLIER_CREATED",
    entity: "Supplier",
    entityId: supplier.id,
    metadata: {
      name: supplier.name,
      paymentTermDays: supplier.paymentTermDays,
      withholdingSubject: supplier.withholdingSubject,
      kind: supplier.kind,
      ...(supplier.currency ? { currency: supplier.currency } : {}),
    },
  });

  return NextResponse.json(supplier, { status: 201 });
}
