"use client";

import { ESPACE_HEADER } from "@/lib/capacity";
import { useEffect, useState } from "react";
import Link from "@/components/ui/AppLink";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, Camera, CheckCircle2, ExternalLink, FileText, Thermometer } from "lucide-react";
import type {
  AirMethod,
  Cadre,
  Family,
  HandsState,
  LineKind,
  SampleStatus,
  SurfaceState,
} from "@/generated/prisma/enums";
import {
  CADRE_CHOICES,
  CADRE_LABELS,
  HANDS_STATE_PHRASES,
  LINE_KIND_LABELS,
  SAMPLER_KIND_LABELS,
  formatCadre,
  formatDateTime,
  surfaceAreaText,
} from "@/lib/labels";
import { SERIE_STATUS_LABELS, type SerieProgress, type SerieStatus } from "@/lib/series";
import { startIsDeclared } from "@/lib/serie-input";
import { UNDECLARED_SAMPLING } from "@/lib/sample-search";
import type { LineFamily } from "@/lib/nature-family";
import { PrimaryButton } from "@/components/PrimaryButton";
import { PageHeader } from "@/components/ui/PageHeader";
import { Card } from "@/components/ui/Card";
import { LabDateTimeInput, dateTimePending } from "@/components/LabDateTimeInput";
import { futureFieldError } from "@/lib/device-time";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { protocolPhotoHref } from "@/lib/protocol-photo-access";
import { OnssaControlPanel } from "@/components/onssa/OnssaControlPanel";
import { ONSSA_OFFICIAL_CONTROL } from "@/lib/lab-proposals";
import { SAMPLE_PHOTO_LOCKED_MESSAGE, photosByLine, type LinePhotoSummary } from "@/lib/sample-photos";
import { pendingSeriePhotos, type StoredPhoto } from "@/lib/visit-draft-store";
import { SavedLinePhotos } from "@/components/photos/SavedLinePhotos";
import { fromLocalInput, lineDesignation, toLocalInput } from "./visit-types";
import { familiesLabel, groupByLine, sampleFamily } from "./visit-samples";

type VisitSample = {
  id: string;
  code: string;
  lineNumber: number;
  lineKind: LineKind;
  status: SampleStatus;
  lieu: string;
  produit: string | null;
  surfaceLabel: string | null;
  personName: string | null;
  numeroLot: string | null;
  unitCount: number;
  productTemperature: number | null;
  /** Required on the visit since 16/10 (Q113), air included; null on older lines. */
  ambientTemperature?: number | null;
  /** The hands' state (16/10, Q109), required on a MAINS line; null on older lines. */
  handsState?: HandsState | null;
  /** The V2 / V4 fields: optional so that a payload not selecting them
   *  still reads, null on the samples entered before. */
  surfaceAreaCm2?: number | null;
  /** « Autre » of the area given as a text (16/10), printed in its place. */
  surfaceAreaNote?: string | null;
  surfaceState?: SurfaceState | null;
  airMethod?: AirMethod | null;
  /** The exposed plate's duration (16/10): « Boîte exposée 45 min ». */
  airExposureMin?: number | null;
  nature: { label: string; family?: Family | null };
  parameters: { parameter: { id: string; name: string } }[];
};

export type VisitData = {
  id: string;
  serialNumber: string;
  kind: "VISITE" | "DEPOT";
  client: { id: string; name: string };
  site: { id: string; name: string } | null;
  interlocutor: string | null;
  samplerKind: keyof typeof SAMPLER_KIND_LABELS;
  samplerUser: { id: string; name: string } | null;
  samplerName: string | null;
  cadre: Cadre;
  /** The precision of « Autre » (« Autre — texte »). */
  cadreNote?: string | null;
  receivedAt: string | null;
  clientReference: string | null;
  /** Lot 3E, N1: the ONSSA report's fields; optional on an older payload. */
  controleOfficiel?: boolean;
  organismePreleveur?: string | null;
  etablissement?: string | null;
  origine?: string | null;
  startedAt: string;
  /** false: « Prélevé le » left empty — `startedAt` is a stand-in, shown « Non déclarée » (28/10, I3). */
  samplingTimeDeclared?: boolean | null;
  endedAt: string | null;
  arrivedAt: string | null;
  coolerTemperature: number | null;
  analysesMicro: boolean;
  analysesChimie: boolean;
  notes: string | null;
  status: SerieStatus;
  progress: SerieProgress;
  samples: VisitSample[];
  /** A photo of the signed protocol is attached (C6) — counted by the page, never the image itself. */
  hasSignedProtocol?: boolean;
  /** The reception noted the paper protocol received (C6) — counted by the page. */
  paperProtocolReceived?: boolean;
};

const CADRE_NOTE_MAX = 191;

/** Shrinks a phone photo to a data URI the API accepts (≤ 1.5 MB). */
async function fileToDataUri(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const max = 1600;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.8);
}

const decimal = (value: number) => String(value).replace(".", ",");

/** The analyses asked for one sample, or what happens when none was ticked (V6). */
function analysesText(sample: VisitSample) {
  const names = sample.parameters.map((p) => p.parameter.name);
  return names.length > 0 ? names.join(", ") : "Aucune analyse demandée : le laboratoire les fixera.";
}

/** Type, place, hands' state, lot, area, temperatures — what the line's samples share. */
function lineDetails(sample: VisitSample, withUnits: boolean) {
  return [
    LINE_KIND_LABELS[sample.lineKind],
    sample.lieu,
    // The two values the visit now requires (16/10): checked here as saved.
    sample.lineKind === "MAINS" && sample.handsState ? HANDS_STATE_PHRASES[sample.handsState] : "",
    sample.numeroLot ? `lot ${sample.numeroLot}` : "",
    sample.lineKind === "SURFACE" ? (surfaceAreaText(sample.surfaceAreaCm2, sample.surfaceAreaNote) ?? "") : "",
    withUnits && sample.unitCount > 1 ? `n = ${sample.unitCount}` : "",
    // Named, never a bare figure: « T° au prélèvement » (Q112, 16/10).
    sample.productTemperature !== null ? `T° au prélèvement ${decimal(sample.productTemperature)} °C` : "",
    sample.ambientTemperature != null ? `T° ambiante ${decimal(sample.ambientTemperature)} °C` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The precision of « Autre » as stored: none on another cadre. */
function storedNote(visit: Pick<VisitData, "cadre" | "cadreNote">) {
  return visit.cadre === "AUTRE" ? (visit.cadreNote ?? "").trim() : "";
}

/** A stored instant as its field shows it (LEGAL wall time), "" when none. */
function storedInput(iso: string | null) {
  return iso ? toLocalInput(new Date(iso)) : "";
}

/** Whether the cooler temperature typed differs from the stored one (« 1,5 » is 1.5); a typing the server would refuse is sent, for its message. */
function coolerChanged(typed: string, stored: number | null) {
  const text = typed.trim();
  if (!text) return stored !== null;
  const value = Number(text.replace(",", "."));
  return !Number.isFinite(value) || value !== stored;
}

export function VisitDetail({
  visit: initial,
  ownerId,
  linePhotos = [],
}: {
  visit: VisitData;
  /** The signed-in préleveur (the page checked the visit is his): the photos still on his phone are his. */
  ownerId: string;
  /** « Photos du prélèvement » on the server (lot 8, B2). */
  linePhotos?: LinePhotoSummary[];
}) {
  const router = useRouter();
  const [visit, setVisit] = useState(initial);
  // Photos taken in the form and not sent (network, tab closed): « Réessayer ».
  const [pendingPhotos, setPendingPhotos] = useState<StoredPhoto[]>([]);
  useEffect(() => {
    let cancelled = false;
    pendingSeriePhotos(ownerId, initial.id).then((photos) => {
      if (!cancelled) setPendingPhotos(photos);
    });
    return () => {
      cancelled = true;
    };
  }, [ownerId, initial.id]);
  const savedPhotos = photosByLine(linePhotos);
  // Until the reception, the préleveur adds and deletes; after it, the laboratory does.
  const photosEditable = visit.kind === "VISITE" && !visit.receivedAt;
  const linePhotoBlock = (lineNumber: number) =>
    visit.kind === "VISITE" ? (
      <SavedLinePhotos
        espace="preleveur"
        serieId={visit.id}
        lineNumber={lineNumber}
        initial={savedPhotos[lineNumber] ?? []}
        canEdit={photosEditable}
        lockedText="La série est réceptionnée : les photos ne se modifient plus ici ; la réception du laboratoire peut encore en ajouter."
        pendingLockedText={SAMPLE_PHOTO_LOCKED_MESSAGE}
        pending={pendingPhotos.filter((photo) => photo.lineNumber === lineNumber)}
        onPendingGone={(key) => setPendingPhotos((all) => all.filter((photo) => photo.key !== key))}
      />
    ) : null;
  const [endedAt, setEndedAt] = useState(initial.endedAt ? toLocalInput(new Date(initial.endedAt)) : "");
  const [arrivedAt, setArrivedAt] = useState(initial.arrivedAt ? toLocalInput(new Date(initial.arrivedAt)) : "");
  const [cooler, setCooler] = useState(initial.coolerTemperature === null ? "" : String(initial.coolerTemperature));
  const [cadre, setCadre] = useState<Cadre>(initial.cadre);
  const [cadreNote, setCadreNote] = useState(storedNote(initial));
  // Une fois la série réceptionnée, le cadre et l'heure d'arrivée (la
  // « Date et heure de réception » du rapport, lot 1b) appartiennent au laboratoire.
  const cadreLocked = Boolean(visit.receivedAt);
  const arrivalLocked = Boolean(visit.receivedAt);
  const [hasPhoto, setHasPhoto] = useState(Boolean(initial.hasSignedProtocol));
  // The signed sheet is the reception's evidence (C6, lot 9): the laboratory's
  // once received. A photo still missing may be added — never replaced — while
  // the reception has not noted the paper sheet received (review of lot 9).
  const protocolPhotoLocked = Boolean(visit.receivedAt) && (hasPhoto || Boolean(initial.paperProtocolReceived));
  const [photo, setPhoto] = useState<string | null>(null);
  // A photo chosen while one is already attached waits for « Remplacer ».
  const [pendingPhoto, setPendingPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function save() {
    setSaved(false);
    // An unfinished or invalid date-time first: the form still holds the value
    // from before it, which would be saved in its place (the field gets the focus).
    const pending = dateTimePending("endedAt") ?? dateTimePending("arrivedAt");
    if (pending) {
      setError(pending);
      return;
    }
    // « Dans le futur » before sending, as the server would refuse it (§8.1).
    const now = new Date();
    const future =
      futureFieldError("L'heure de fin", endedAt, now) ?? futureFieldError("L'heure d'arrivée", arrivedAt, now);
    if (future) {
      setError(future);
      return;
    }
    const note = cadre === "AUTRE" ? cadreNote.trim() : "";
    const cadreChanged = cadre !== visit.cadre;
    const noteChanged = note !== storedNote(visit);
    // Every field is sent only when it differs from the visit as loaded
    // (as the cadre): a save made for the photo alone never rewrites the
    // arrival — since lot 1b the report's « Date et heure de réception » —
    // nor the times and the cooler the reception may have recorded meanwhile.
    const body: Record<string, unknown> = {
      ...(!arrivalLocked && endedAt !== storedInput(visit.endedAt) ? { endedAt: fromLocalInput(endedAt) } : {}),
      ...(!arrivalLocked && arrivedAt !== storedInput(visit.arrivedAt) ? { arrivedAt: fromLocalInput(arrivedAt) } : {}),
      ...(!arrivalLocked && coolerChanged(cooler, visit.coolerTemperature) ? { coolerTemperature: cooler } : {}),
      ...(cadreChanged ? { cadre } : {}),
      ...(cadreChanged || noteChanged ? { cadreNote: note || null } : {}),
      ...(photo && !protocolPhotoLocked ? { signedProtocolData: photo } : {}),
    };
    if (Object.keys(body).length === 0) {
      setError("Rien à modifier.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/series/${visit.id}`, {
        method: "PATCH",
        // Lot 9: the préleveur's screen — his own-visit rules apply here.
        headers: { "Content-Type": "application/json", [ESPACE_HEADER]: "preleveur" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Enregistrement impossible.");
        return;
      }
      setVisit((v) => ({
        ...v,
        ...data,
        cadre: data.cadre ?? cadre,
        // The answer may not carry the precision: what was sent is what is stored.
        cadreNote: data.cadreNote !== undefined ? data.cadreNote : cadreChanged || noteChanged ? note || null : v.cadreNote,
        // Keep what the answer leaves out of each sample (state, method…).
        samples: Array.isArray(data.samples)
          ? (data.samples as VisitSample[]).map((s) => ({ ...v.samples.find((o) => o.id === s.id), ...s }))
          : v.samples,
      }));
      setCadreNote(note);
      if (photo) setHasPhoto(true);
      setPhoto(null);
      setSaved(true);
      router.refresh();
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  const closed = Boolean(visit.arrivedAt);
  const groups = groupByLine(visit.samples);
  const sampler =
    visit.samplerKind === "QUALILAB"
      ? visit.samplerUser?.name ?? "—"
      : `${SAMPLER_KIND_LABELS[visit.samplerKind]}${visit.samplerName ? ` — ${visit.samplerName}` : ""}`;

  return (
    <div className="mx-auto max-w-3xl">
      <Link
        href="/preleveur"
        className="mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-brand"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Mes visites
      </Link>
      <PageHeader
        badge={SERIE_STATUS_LABELS[visit.status]}
        title={`Visite ${visit.serialNumber}`}
        subtitle={`${visit.client.name}${visit.site ? ` · ${visit.site.name}` : ""}`}
      />

      <div className="grid gap-5 lg:grid-cols-5">
        <div className="space-y-5 lg:col-span-3">
          <Card className="p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">La visite</h2>
              <a
                href={`/api/series/${visit.id}/document`}
                target="_blank"
                rel="noopener"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-brand transition hover:bg-brand-light/60"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                Protocole (PDF)
              </a>
            </div>
            <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <Info label="Prélevé par">{sampler}</Info>
              <Info label="Cadre">{formatCadre(visit.cadre, visit.cadreNote)}</Info>
              <Info label="Interlocuteur">{visit.interlocutor ?? "—"}</Info>
              <Info label="Référence client">{visit.clientReference ?? "—"}</Info>
              <Info label="Début">
                {startIsDeclared(visit.samplingTimeDeclared) ? formatDateTime(visit.startedAt) : UNDECLARED_SAMPLING}
              </Info>
              <Info label="Fin">{visit.endedAt ? formatDateTime(visit.endedAt) : "—"}</Info>
              <Info label="Arrivée au laboratoire">{visit.arrivedAt ? formatDateTime(visit.arrivedAt) : "—"}</Info>
              <Info label="T° à l'arrivée">
                {visit.coolerTemperature === null ? "—" : `${decimal(visit.coolerTemperature)} °C`}
              </Info>
              <Info label="Analyses à effectuer">
                {[visit.analysesMicro ? "microbiologiques" : "", visit.analysesChimie ? "physico-chimiques" : ""]
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </Info>
            </dl>
            {visit.notes && <p className="mt-3 text-sm text-slate-600">{visit.notes}</p>}
          </Card>

          <Card className="p-5">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
              Échantillons ({groups.length})
              {visit.samples.length > groups.length && (
                <span className="ml-1 font-normal normal-case tracking-normal text-slate-400">
                  · {visit.samples.length} au laboratoire
                </span>
              )}
            </h2>
            <ul className="mt-3 divide-y divide-slate-100">
              {groups.map((group) => {
                const first = group.samples[0];
                if (!group.twinned) {
                  return (
                    <li key={group.lineNumber} className="py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold uppercase tracking-wide text-brand">
                            Échantillon {group.lineNumber} · {first.nature.label}
                          </p>
                          <p className="font-medium text-slate-900">{lineDesignation(first)}</p>
                          <p className="text-xs text-slate-500">{lineDetails(first, true)}</p>
                          <p className="mt-1 text-xs text-slate-500">{analysesText(first)}</p>
                        </div>
                        <StatusBadge status={first.status} />
                      </div>
                      {linePhotoBlock(group.lineNumber)}
                    </li>
                  );
                }
                const families = group.samples
                  .map(sampleFamily)
                  .filter((f, i, all): f is LineFamily => f !== null && all.indexOf(f) === i);
                return (
                  <li key={group.lineNumber} className="py-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-brand">
                      Échantillon {group.lineNumber} · {familiesLabel(families)}
                    </p>
                    <p className="font-medium text-slate-900">{lineDesignation(first)}</p>
                    <p className="text-xs text-slate-500">{lineDetails(first, false)}</p>
                    <ul className="mt-2 space-y-2" aria-label={`Échantillon ${group.lineNumber} au laboratoire`}>
                      {group.samples.map((s) => (
                        <li
                          key={s.id}
                          className="flex items-start justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-slate-100"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-800">
                              {s.nature.label}
                              {s.unitCount > 1 ? (
                                <span className="font-normal text-slate-500"> · n = {s.unitCount}</span>
                              ) : null}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-500">{analysesText(s)}</p>
                          </div>
                          <StatusBadge status={s.status} />
                        </li>
                      ))}
                    </ul>
                    {linePhotoBlock(group.lineNumber)}
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>

        <div className="lg:col-span-2">
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
              <Thermometer className="h-4 w-4" aria-hidden="true" />
              Arrivée au laboratoire
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              À compléter au retour : la réception s&apos;appuie sur ces heures et sur la température de la glacière.
            </p>
            <div className="mt-4 space-y-4">
              <div>
                <label htmlFor="endedAt" className="mb-1.5 block text-sm font-semibold text-slate-700">Fin du prélèvement</label>
                <LabDateTimeInput
                  id="endedAt"
                  value={endedAt}
                  onChange={setEndedAt}
                  nowButton
                  disabled={arrivalLocked}
                  describedBy={arrivalLocked ? "endedAt-locked" : undefined}
                  inputClassName="input-field px-3"
                />
                {arrivalLocked && (
                  <p id="endedAt-locked" className="mt-1 text-xs text-slate-500">
                    La série est réceptionnée : ce champ n&apos;est plus modifiable ici. Une erreur se signale à la réception du laboratoire.
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="arrivedAt" className="mb-1.5 block text-sm font-semibold text-slate-700">Arrivée au laboratoire</label>
                <LabDateTimeInput
                  id="arrivedAt"
                  value={arrivedAt}
                  onChange={setArrivedAt}
                  nowButton
                  disabled={arrivalLocked}
                  describedBy={arrivalLocked ? "arrivedAt-locked" : undefined}
                  inputClassName="input-field px-3"
                />
                {arrivalLocked && (
                  <p id="arrivedAt-locked" className="mt-1 text-xs text-slate-500">
                    La série est réceptionnée : ce champ n&apos;est plus modifiable ici. Une erreur se signale à la réception du laboratoire.
                  </p>
                )}
              </div>
              <div>
                <p id="visit-cadre" className="mb-1.5 block text-sm font-semibold text-slate-700">Cadre</p>
                <div role="group" aria-labelledby="visit-cadre" className="flex flex-wrap gap-2">
                  {CADRE_CHOICES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCadre(c)}
                      disabled={cadreLocked}
                      aria-pressed={cadre === c}
                      className={`min-h-[44px] rounded-xl border px-4 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                        cadre === c
                          ? "border-brand bg-brand-light/60 text-brand ring-1 ring-brand/20"
                          : "border-slate-200 text-slate-600 hover:border-slate-300"
                      } ${cadreLocked ? "cursor-not-allowed opacity-60" : ""}`}
                    >
                      {CADRE_LABELS[c]}
                    </button>
                  ))}
                </div>
                {cadre === "AUTRE" && (
                  <div className="mt-3">
                    <label htmlFor="cadreNote" className="mb-1.5 block text-sm font-semibold text-slate-700">
                      Préciser (facultatif)
                    </label>
                    <input
                      id="cadreNote"
                      type="text"
                      value={cadreNote}
                      maxLength={CADRE_NOTE_MAX}
                      disabled={cadreLocked}
                      onChange={(e) => setCadreNote(e.target.value)}
                      placeholder="Ex. : audit interne"
                      className="input-field px-4 disabled:cursor-not-allowed disabled:opacity-60"
                    />
                  </div>
                )}
                <p className="mt-1 text-xs text-slate-500">
                  {cadreLocked
                    ? "La série est réceptionnée : le laboratoire seul peut encore changer le cadre."
                    : "Modifiable tant que le laboratoire n'a pas réceptionné la série."}
                </p>
              </div>
              <div>
                <label htmlFor="cooler" className="mb-1.5 block text-sm font-semibold text-slate-700">Température à l&apos;arrivée (°C)</label>
                <input
                  id="cooler"
                  type="text"
                  inputMode="decimal"
                  value={cooler}
                  onChange={(e) => setCooler(e.target.value)}
                  disabled={arrivalLocked}
                  aria-describedby={arrivalLocked ? "cooler-locked" : undefined}
                  placeholder="Ex. : 1"
                  className="input-field px-4 disabled:cursor-not-allowed disabled:opacity-60"
                />
                {arrivalLocked && (
                  <p id="cooler-locked" className="mt-1 text-xs text-slate-500">
                    La série est réceptionnée : ce champ n&apos;est plus modifiable ici. Une erreur se signale à la réception du laboratoire.
                  </p>
                )}
              </div>
              <div>
                {protocolPhotoLocked ? (
                  <p className="mb-1.5 block text-sm font-semibold text-slate-700">Photo du protocole signé</p>
                ) : (
                  <label htmlFor="photo" className="mb-1.5 block text-sm font-semibold text-slate-700">Photo du protocole signé</label>
                )}
                {hasPhoto && (
                  <p className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                    <span>Photo du protocole signé :</span>
                    <a
                      href={protocolPhotoHref(visit.id)}
                      target="_blank"
                      rel="noopener"
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-1.5 font-semibold text-brand underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    >
                      Voir
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="sr-only">(nouvel onglet)</span>
                    </a>
                  </p>
                )}
                {protocolPhotoLocked ? (
                  <p id="photo-locked" className="text-xs text-slate-500">
                    La série est réceptionnée : la photo du protocole signé n&apos;est plus modifiable ici. Une erreur se signale à la réception du laboratoire.
                  </p>
                ) : (
                  <label className="flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 px-4 text-sm font-medium text-slate-600 transition hover:border-brand hover:text-brand focus-within:ring-2 focus-within:ring-brand">
                    <Camera className="h-4 w-4" aria-hidden="true" />
                    {photo ? "Photo prête à envoyer" : hasPhoto ? "Remplacer la photo" : "Prendre / choisir une photo"}
                    <input
                      id="photo"
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="sr-only"
                      onChange={async (e) => {
                        const input = e.currentTarget;
                        const file = input.files?.[0];
                        // The same file chosen again after « Garder » fires again.
                        input.value = "";
                        if (!file) return;
                        try {
                          const uri = await fileToDataUri(file);
                          setError("");
                          // An attached photo is replaced only once confirmed.
                          if (hasPhoto) setPendingPhoto(uri);
                          else setPhoto(uri);
                        } catch {
                          setError("Photo illisible : choisissez une photo (JPEG, PNG ou WebP) prise avec l'appareil ou depuis la galerie.");
                        }
                      }}
                    />
                  </label>
                )}
                {pendingPhoto && (
                  <div
                    role="group"
                    aria-labelledby="replace-photo-title"
                    className="mt-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
                  >
                    <p id="replace-photo-title" className="flex items-start gap-2 font-medium">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      Une photo du protocole signé est déjà jointe. La remplacer par la nouvelle ?
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPhoto(pendingPhoto);
                          setPendingPhoto(null);
                        }}
                        className="min-h-[44px] rounded-xl border border-amber-400 bg-white px-3 font-semibold text-amber-900 transition hover:bg-amber-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      >
                        Remplacer
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingPhoto(null)}
                        className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 font-semibold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      >
                        Garder l&apos;actuelle
                      </button>
                    </div>
                  </div>
                )}
                {photo && (
                  <p className="mt-1 flex items-center gap-1 text-xs text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {hasPhoto
                      ? "Nouvelle photo sélectionnée : elle remplacera l'actuelle à l'enregistrement"
                      : "Photo sélectionnée : elle sera jointe à l'enregistrement"}
                  </p>
                )}
              </div>
              {error && (
                <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 ring-1 ring-red-100">{error}</p>
              )}
              {saved && !error && (
                <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-emerald-100">Enregistré.</p>
              )}
              <PrimaryButton type="button" onClick={save} disabled={busy} className="w-full min-h-[48px]">
                {busy ? "Enregistrement…" : closed ? "Mettre à jour" : "Enregistrer l'arrivée"}
              </PrimaryButton>
            </div>
          </Card>
          {ONSSA_OFFICIAL_CONTROL && (
            <div className="mt-4">
              <OnssaControlPanel
                serieId={visit.id}
                initial={visit}
                locked={cadreLocked}
                lockedReason="La série est réceptionnée : le laboratoire seul peut encore changer le contrôle officiel."
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 font-medium text-slate-800">{children}</dd>
    </div>
  );
}
