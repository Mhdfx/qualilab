import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isoDayOf } from "@/lib/date-only";
import { labDayOf } from "@/lib/lab-time";
import { loadAchatSettings } from "@/lib/achat-settings";
import { PageHeader } from "@/components/ui/PageHeader";
import {
  SuppliersManager,
  type CurrencyReviewRow,
  type SupplierRow,
} from "@/components/magasin/SuppliersManager";
import { WITHHOLDING_ANSWER_PER_INVOICE } from "@/lib/lab-proposals";

export const metadata = { title: "Fournisseurs" };

export default async function FournisseursPage() {
  // Belt and braces with the layout guard: a page must be safe on its own.
  await requireRole("MAGASINIER", "ADMIN");
  const settings = await loadAchatSettings();
  const [suppliers, inCurrency] = await Promise.all([
    prisma.supplier.findMany({
      orderBy: { name: "asc" },
      include: {
        _count: { select: { invoices: { where: { status: "A_PAYER" } } } },
      },
    }),
    // Lot 7C (RETOUR-LABO-06-12.md §5.1) — « à vérifier — factures en devise »: a proposal, never a silent change.
    prisma.supplier.findMany({
      where: { kind: "NATIONAL", archived: false, invoices: { some: { currency: { not: null }, status: { not: "ANNULEE" } } } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, invoices: { where: { currency: { not: null }, status: { not: "ANNULEE" } }, select: { currency: true } } },
    }),
  ]);

  const rows: SupplierRow[] = suppliers.map((supplier) => ({
    id: supplier.id,
    name: supplier.name,
    contact: supplier.contact,
    email: supplier.email,
    phone: supplier.phone,
    address: supplier.address,
    ice: supplier.ice,
    paymentTermDays: supplier.paymentTermDays,
    notes: supplier.notes,
    archived: supplier.archived,
    unpaidInvoices: supplier._count.invoices,
    // Lot 3D (M7) — the retenue à la source and the attestation.
    withholdingSubject: supplier.withholdingSubject,
    taxCertificateDate: supplier.taxCertificateDate ? isoDayOf(supplier.taxCertificateDate) : null,
    taxCertificateValidUntil: supplier.taxCertificateValidUntil ? isoDayOf(supplier.taxCertificateValidUntil) : null,
    // Lot 7C — national / international.
    kind: supplier.kind,
    currency: supplier.currency,
  }));
  const toReview: CurrencyReviewRow[] = inCurrency.map((supplier) => ({
    id: supplier.id,
    name: supplier.name,
    invoices: supplier.invoices.length,
    currencies: [...new Set(supplier.invoices.map((invoice) => invoice.currency as string))].sort(),
  }));

  return (
    <div>
      <PageHeader
        badge="Achat & Stock"
        title="Fournisseurs"
        subtitle="Chaque fournisseur porte sa convention de paiement — elle fixe l'échéance par défaut de ses factures."
      />
      <SuppliersManager
        initialSuppliers={rows}
        initialToReview={toReview}
        answerPerInvoice={WITHHOLDING_ANSWER_PER_INVOICE}
        today={labDayOf(new Date())}
        certificateValidityMonths={settings.withholding.certificateValidityMonths}
        withholdingScope={settings.withholding.scope}
      />
    </div>
  );
}
