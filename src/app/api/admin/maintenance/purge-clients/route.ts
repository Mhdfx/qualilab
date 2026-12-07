import { NextResponse } from "next/server";
import { requireApiRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { parseLabNumber, type CounterKind } from "@/lib/counters";
import { deleteSamplePhotoFiles } from "@/lib/sample-photo-store";

/**
 * Go-live tool (DEPLOY.md): removes the demonstration clients and everything
 * that hangs off them — séries, samples, results, reports, invoices, e-mail
 * logs, memory, the old software's history imported and its links (lot 5B,
 * counted in the dry run), the « Photos du prélèvement » (lot 8: the rows
 * cascade with the séries, the files go after the commit) — then brings the
 * yearly counters back to the highest number
 * still in use. ADMIN only, explicit client ids, a dry run first, the word
 * « SUPPRIMER » to commit, one journal entry. The journal itself is never
 * touched: what happened stays written. No screen on purpose — a single
 * click must not be able to erase a client's history.
 */

const CONFIRM = "SUPPRIMER";

export async function POST(request: Request) {
  const session = await requireApiRole("ADMIN");
  if (session instanceof NextResponse) return session;

  let body: { mode?: unknown; clientIds?: unknown; confirm?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }
  // A JSON `null` (or any non-object) parsed fine and crashed on `body.x` (500).
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Requête invalide." }, { status: 400 });
  }
  const mode = body.mode === "commit" ? "commit" : "analyse";
  const clientIds = Array.isArray(body.clientIds) ? body.clientIds.filter((v): v is string => typeof v === "string" && v.length > 0) : [];
  if (clientIds.length === 0) return NextResponse.json({ error: "Indiquez les clients à supprimer." }, { status: 400 });

  const clients = await prisma.client.findMany({
    where: { id: { in: clientIds } },
    select: {
      id: true,
      name: true,
      // Lot 5B: the imported history and its links cascade with the client — shown before.
      _count: { select: { series: true, samples: true, invoices: true, emails: true, sites: true, products: true, places: true, legacySamples: true, legacyLinks: true } },
    },
  });
  if (clients.length !== clientIds.length) {
    return NextResponse.json({ error: "Un des clients est introuvable." }, { status: 404 });
  }
  const [series, reports, emailLogs, invoices, photos] = await Promise.all([
    prisma.serie.findMany({ where: { clientId: { in: clientIds } }, select: { serialNumber: true }, orderBy: { createdAt: "asc" } }),
    prisma.report.count({ where: { sample: { clientId: { in: clientIds } } } }),
    prisma.emailLog.count({ where: { report: { sample: { clientId: { in: clientIds } } } } }),
    prisma.invoice.findMany({ where: { clientId: { in: clientIds } }, select: { number: true } }),
    prisma.sampleLinePhoto.findMany({ where: { serie: { clientId: { in: clientIds } } }, select: { storageKey: true } }),
  ]);
  const summary = {
    clients: clients.map((c) => ({ id: c.id, name: c.name, ...c._count })),
    series: series.map((s) => s.serialNumber),
    reports,
    emailLogs,
    invoices: invoices.map((i) => i.number),
    samplePhotos: photos.length,
  };
  if (mode === "analyse") return NextResponse.json({ mode, ...summary });
  if (body.confirm !== CONFIRM) {
    return NextResponse.json({ error: `Pour confirmer, envoyez confirm = « ${CONFIRM} ».` }, { status: 400 });
  }

  const counters: Record<string, { year: number; last: number }[]> = {};
  try {
    await prisma.$transaction(
      async (tx) => {
        // In dependency order: a série or a client cannot go while a sample
        // points at it; the rest cascades.
        await tx.emailLog.deleteMany({ where: { report: { sample: { clientId: { in: clientIds } } } } });
        await tx.invoice.deleteMany({ where: { clientId: { in: clientIds } } });
        await tx.sample.deleteMany({ where: { clientId: { in: clientIds } } });
        await tx.serie.deleteMany({ where: { clientId: { in: clientIds } } });
        await tx.client.deleteMany({ where: { id: { in: clientIds } } });

        // The counters fall back to the highest number still in use, so the
        // next série after a purge does not continue the deleted ones.
        const rows = await tx.counter.findMany();
        for (const row of rows) {
          const kind = row.kind as CounterKind;
          const used =
            kind === "SERIE"
              ? (await tx.serie.findMany({ where: { year: row.year }, select: { serialNumber: true } })).map((s) => parseLabNumber(s.serialNumber)?.sequence ?? 0)
              : kind === "CONTROLE"
                ? (await tx.sample.findMany({ where: { controlCode: { endsWith: `/${String(row.year % 100).padStart(2, "0")}` } }, select: { controlCode: true } })).map((s) => parseLabNumber(s.controlCode ?? "")?.sequence ?? 0)
                : null;
          if (used === null) continue;
          const last = used.length ? Math.max(...used) : 0;
          if (last !== row.last) await tx.counter.update({ where: { kind_year: { kind: row.kind, year: row.year } }, data: { last } });
          counters[kind] = [...(counters[kind] ?? []), { year: row.year, last }];
        }
      },
      { timeout: 120_000 }
    );
  } catch (error) {
    console.error("[purge-clients] failed", { error });
    return NextResponse.json({ error: "La suppression a échoué — rien n'a été supprimé." }, { status: 500 });
  }

  // The photos' rows went with their séries (cascade): their files go now.
  // A file that resists is left for scripts/sweep-sample-photos.ts.
  let photoFilesLeft = 0;
  for (const photo of photos) {
    if (!(await deleteSamplePhotoFiles(photo.storageKey))) photoFilesLeft += 1;
  }

  await logAudit({
    actorId: session.id,
    action: "DEMO_DATA_PURGED",
    entity: "Client",
    entityId: null,
    metadata: { ...summary, counters, photoFilesLeft },
  });
  return NextResponse.json({ mode, ...summary, counters, photoFilesLeft });
}
