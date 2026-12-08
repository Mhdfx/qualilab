import Link from "@/components/ui/AppLink";
import { ArrowLeft } from "lucide-react";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { holdsClientRecords } from "@/lib/privilege-gates";
import { PageHeader } from "@/components/ui/PageHeader";
import { ClientForm } from "@/components/clients/ClientForm";


export const metadata = { title: "Nouveau client" };
export default async function NouveauClientPage() {
  const session = await requireRole("GESTIONNAIRE", "ADMIN");
  // Lot 9 (slice S3): « Créer / modifier une fiche client ou un site » (POST /api/clients refuses it too).
  if (!holdsClientRecords(session)) redirect("/commercial");

  return (
    <div>
      <Link
        href="/commercial"
        className="mb-4 inline-flex min-h-[44px] items-center gap-1.5 rounded text-sm lg:min-h-0 font-medium text-slate-600 transition hover:text-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Base clients
      </Link>

      <PageHeader
        badge="Nouveau client"
        title="Créer un client"
        subtitle="Renseignez l'identité du client et les adresses qui recevront ses rapports et alertes."
      />

      <div className="max-w-3xl">
        <ClientForm
          initial={{
            name: "",
            contact: "",
            email: "",
            phone: "",
            address: "",
            ice: "",
            fiscalId: "",
            tradeRegister: "",
            emails: [],
          }}
        />
      </div>
    </div>
  );
}
