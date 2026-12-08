"use client";

import { ESPACE_HEADER } from "@/lib/capacity";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  Camera,
  CheckCircle2,
  ClipboardList,
  Clock,
  Hash,
  History,
  MapPin,
  Plus,
  RotateCw,
  User,
} from "lucide-react";
import type {
  AirMethod,
  Cadre,
  Family,
  LineKind,
  SampleType,
  SamplerKind,
  SurfaceState,
} from "@/generated/prisma/enums";
import {
  CADRE_CHOICES,
  CADRE_LABELS,
  LINE_KIND_LABELS,
  formatCadre,
  formatDateTime,
} from "@/lib/labels";
import {
  SERIE_MESSAGES,
  UNDECLARED_SAMPLING_HINT,
  sampleLineMessage,
  samplingTimeRequired,
  startIsDeclared,
  validateSerie,
  visitRequiresSamplingTemperature,
} from "@/lib/serie-input";
import { UNDECLARED_SAMPLING } from "@/lib/sample-search";
import { LabDateTimeInput, dateTimePending } from "@/components/LabDateTimeInput";
import { futureFieldError } from "@/lib/device-time";
import { PrimaryButton, SecondaryButton } from "@/components/PrimaryButton";
import { PageHeader } from "@/components/ui/PageHeader";
import { StepIndicator } from "@/components/ui/StepIndicator";
import { Card } from "@/components/ui/Card";
import { ClientPicker, type PickedClient } from "@/components/commercial/ClientPicker";
import { SitePicker, withNewSite } from "@/components/commercial/SitePicker";
import { LineEditor } from "./LineEditor";
import { OnssaControlFields } from "@/components/onssa/OnssaControlFields";
import { ONSSA_OFFICIAL_CONTROL } from "@/lib/lab-proposals";
import {
  EMPTY_ONSSA_DRAFT,
  formatOnssaControl,
  onssaDraftError,
  onssaPayload,
  type OnssaDraft,
} from "@/lib/onssa-control";
import {
  draftLineDetails,
  duplicateDraft,
  emptyLine,
  fromLocalInput,
  lineCategory,
  lineDesignation,
  lineDraftError,
  lineErrorField,
  lineFamilies,
  linePayload,
  natureRefs,
  localInputDate,
  mergeSuggestions,
  newKey,
  serieAnalyses,
  toLocalInput,
  type ClientMemory,
  type LineDraft,
  type NatureOption,
  type ParameterOption,
  type PendingPhoto,
  type ProfileOption,
} from "./visit-types";
import { familiesLabel, groupByLine, sampleHeading } from "./visit-samples";
import {
  VISIT_DRAFT_VERSION,
  draftHasContent,
  lineNumbersByKey,
  linesWithoutPhotos,
  photosOfLines,
  readableDraft,
  restoredDraftText,
  restoreLines,
  type VisitDraftForm,
} from "./visit-draft";
import {
  attachDraftPhotos,
  deleteStoredPhotos,
  discardVisitDraft,
  loadVisitDraft,
  putStoredPhoto,
  saveVisitDraft,
  type DraftWriter,
} from "@/lib/visit-draft-store";
import { PHOTO_NEVER_ACCEPTED_HINT, uploadLinePhoto } from "@/lib/sample-photo-upload";
import { DraftLinePhotos } from "@/components/photos/DraftLinePhotos";
import { BlobThumb } from "@/components/photos/BlobThumb";

const subscribeNoop = () => () => {};

/** The série as `POST /api/series` returns it to the préleveur (no N° de contrôle). */
type CreatedSerie = {
  id: string;
  serialNumber: string;
  client: { name: string };
  site: { name: string } | null;
  startedAt: string;
  /** false: « Prélevé le » left empty — `startedAt` is the save instant, never shown (28/10, I3). */
  samplingTimeDeclared?: boolean | null;
  samples: {
    code: string;
    lineNumber: number;
    lineKind: LineKind;
    produit: string | null;
    surfaceLabel: string | null;
    personName: string | null;
    lieu: string;
    /** Absent from a payload that predates V2 / V4: the designation reads as before. */
    surfaceState?: SurfaceState | null;
    airMethod?: AirMethod | null;
    /** The exposed plate's duration (16/10); absent from an older payload. */
    airExposureMin?: number | null;
    nature?: { family?: Family | null } | null;
  }[];
};

type Preleveur = { id: string; name: string };

/** One photo of the saved visit on its way to the server (step 3). */
type PhotoUpload = {
  key: string;
  lineNumber: number;
  photo: PendingPhoto;
  state: "waiting" | "sending" | "sent" | "failed";
  error?: string;
  /** Refused for good (the line full, a thumbnail too small…): only « Retirer de ce téléphone » helps. */
  permanent?: boolean;
};

/** Shown when a photo could not be kept on the phone (storage full, private browsing, connection lost). */
const PHOTO_NOT_KEPT_MESSAGE = "Photo non conservée sur ce téléphone : enregistrez la visite avant de quitter la page.";

/** How long the form waits after a change before writing its draft to the phone. */
const DRAFT_SAVE_DELAY_MS = 400;

/** « Prélèvement effectué par » on a visit: « Service vétérinaire » is
 * entered « Autre » + name since 07/10 (RETOUR-LABO-06-10.md §5, V1). */
const SAMPLER_CHOICES = [
  { kind: "QUALILAB", label: "Qualilab" },
  { kind: "AUTRE", label: "Autre" },
] as const satisfies readonly { kind: SamplerKind; label: string }[];

const CADRE_NOTE_MAX = 191;

/** The three times of the visit, by the id of their field. */
type TimeField = "visit-started" | "visit-ended";

/** The id of the card of « Échantillon N », to bring an error into view. */
const sampleAnchor = (lineNumber: number) => `visit-sample-${lineNumber}`;

/** Every active client may be picked for a visit. */
const NO_EXCLUDED_CLIENTS: string[] = [];
/** « + Nouveau client » in the field (RETOUR-LABO-16-10.md E1): the dialog, full screen on a phone. */
const CREATE_IN_THE_FIELD = { origin: "VISITE" } as const;

/** How many frames `reveal` waits for its target (step 1 shown again after a refusal of the server). */
const REVEAL_MAX_FRAMES = 10;

/**
 * Scrolls a field the préleveur must fix into view — after the next paint,
 * so that a card shown again by « Modifier » or by a refusal of the server
 * exists. `focus`: the field itself takes the focus (a chip group, its first
 * chip; the message of a card, the message) — on a phone the keyboard opens
 * on what is to fix.
 */
function reveal(id: string, focus = false, frame = 0) {
  requestAnimationFrame(() => {
    const target = document.getElementById(id);
    if (!target) {
      if (frame < REVEAL_MAX_FRAMES) reveal(id, focus, frame + 1);
      return;
    }
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    if (!focus) return;
    const group =
      target.getAttribute("role") === "group"
        ? target
        : target.parentElement?.getAttribute("role") === "group"
          ? target.parentElement
          : null;
    const focusable = target.matches("input, select, textarea, [tabindex]")
      ? target
      : group?.querySelector<HTMLElement>("input, select, textarea, button");
    focusable?.focus({ preventScroll: true });
  });
}

const CHIP_ON = "border-brand bg-brand-light/60 text-brand ring-1 ring-brand/20";
const CHIP_OFF = "border-slate-200 text-slate-600 hover:border-slate-300";
const CHIP =
  "min-h-[44px] rounded-xl border px-4 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand";

/**
 * The protocole de prélèvement, as the préleveur fills it on site — laid
 * out like the paper sheet (WORKFLOW.md §13): the header in the paper's
 * order, one card per sample (« Échantillon N ») with its type first and
 * its two families of analyses, the série's « Analyses à effectuer »
 * computed at the foot, a recap before the single save. What is not known
 * on site (end, arrival, temperature) stays optional and can be completed
 * on the visit page.
 *
 * RETOUR-LABO-06-10.md §5: the cadre is a required choice (V1), the nature
 * of each sample follows its type × its ticked families (V3) — both ticked
 * give two samples at the laboratory —, and the analyses are optional (V6):
 * the programme sheet fixes them.
 */
export function VisitForm({
  me,
  canCreateClients = true,
}: {
  me: Preleveur;
  /** Lot 9 (slice S3): « + Nouveau client » / « + Nouveau site » — the privilege « Créer / modifier une fiche client ou un site ». */
  canCreateClients?: boolean;
}) {
  const router = useRouter();
  const isMounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [natures, setNatures] = useState<NatureOption[]>([]);
  const [parametersByType, setParametersByType] = useState<Partial<Record<SampleType, ParameterOption[]>>>({});
  const [loadingTypes, setLoadingTypes] = useState<Set<SampleType>>(new Set());
  const requestedTypes = useRef<Set<SampleType>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [errorLine, setErrorLine] = useState<number | null>(null);
  /** The time field the current error is about (its message shows under it). */
  const [errorField, setErrorField] = useState<TimeField | null>(null);
  const [created, setCreated] = useState<CreatedSerie | null>(null);

  // ---- the header, in the paper's order --------------------------------------
  // The client is searched on the server (ClientPicker), never the whole base
  // loaded onto the phone; its active sites come with it, and a client found
  // by one of its sites comes with that site chosen.
  const [client, setClient] = useState<PickedClient | null>(null);
  const clientId = client?.id ?? "";
  const [siteId, setSiteId] = useState("");
  /** A new site's name typed in SitePicker but not created yet: « Continuer » refuses. */
  const [sitePending, setSitePending] = useState(false);
  const [interlocutor, setInterlocutor] = useState("");
  const [startedAt, setStartedAt] = useState(() => toLocalInput(new Date()));
  const [endedAt, setEndedAt] = useState("");
  const [samplerKind, setSamplerKind] = useState<SamplerKind>("QUALILAB");
  // One account per person (29/09, point 13): the sampler is always the
  // signed-in account, never a colleague picked from a list.
  const samplerUserId = me.id;
  const [samplerName, setSamplerName] = useState("");
  const [clientReference, setClientReference] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([]);
  // Le cadre est un choix obligatoire, sans présélection ni déduction (V1).
  const [cadre, setCadre] = useState<Cadre | null>(null);
  const [cadreNote, setCadreNote] = useState("");
  // Lot 3E, N1: contrôle officiel / autocontrôle, beside the cadre.
  const [onssa, setOnssa] = useState<OnssaDraft>(EMPTY_ONSSA_DRAFT);
  const [onssaInvalid, setOnssaInvalid] = useState(false);
  const [profiles, setProfiles] = useState<ProfileOption[]>([]);
  const [memory, setMemory] = useState<ClientMemory>({ places: [], products: [] });

  // ---- the draft kept on the phone (lot 8, B2) -------------------------------
  // The camera app may get the tab reloaded: the form is written to
  // IndexedDB (visit-draft-store.ts) and read back on the next load.
  /** The kept draft has been looked for (nothing is written before). */
  const [draftChecked, setDraftChecked] = useState(false);
  /** When the form was rebuilt from a kept draft: « Brouillon restauré ». */
  const [restoredAt, setRestoredAt] = useState<number | null>(null);
  /** How many photos the restored draft brought back (the banner says so only when there are some). */
  const [restoredPhotos, setRestoredPhotos] = useState(0);
  /** A photo the phone could not keep (`putStoredPhoto` refused): a reload would lose it. */
  const [photoWarning, setPhotoWarning] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  /** This page and the draft it last read or wrote: another tab's later draft is never overwritten. */
  const draftWriter = useRef<DraftWriter>({ tab: newKey(), seen: null });
  /** Another tab wrote the draft since: nothing more is written until the préleveur chooses. */
  const [draftConflict, setDraftConflict] = useState(false);
  const [uploads, setUploads] = useState<PhotoUpload[]>([]);
  const naturesRef = useRef<NatureOption[]>([]);
  /** Restored lines whose analyses wait for the catalogue. */
  const awaitingCatalogue = useRef<LineDraft[]>([]);

  const ensureParameters = useCallback((type: SampleType | undefined) => {
    if (!type || requestedTypes.current.has(type)) return;
    requestedTypes.current.add(type);
    setLoadingTypes((prev) => new Set(prev).add(type));
    fetch(`/api/parameters?category=${type}`)
      .then((r) => r.json())
      .then((data: ParameterOption[]) => {
        setParametersByType((prev) => ({ ...prev, [type]: Array.isArray(data) ? data : [] }));
      })
      .catch(() => {
        // A failed load can be retried by the next edit of the sample.
        requestedTypes.current.delete(type);
      })
      .finally(() => {
        setLoadingTypes((prev) => {
          const next = new Set(prev);
          next.delete(type);
          return next;
        });
      });
  }, []);

  useEffect(() => {
    fetch("/api/natures")
      .then((r) => r.json())
      .then((n: NatureOption[]) => {
        const catalogue = Array.isArray(n) ? n : [];
        naturesRef.current = catalogue;
        setNatures(catalogue);
        const first = emptyLine(catalogue);
        setLines((prev) => (prev.length ? prev : [first]));
        // A draft restored before the catalogue arrived: its lines' analyses too.
        for (const line of [first, ...awaitingCatalogue.current]) ensureParameters(lineCategory(catalogue, line));
        awaitingCatalogue.current = [];
      });
  }, [ensureParameters]);

  // The draft kept on this phone, if any: the whole visit comes back.
  useEffect(() => {
    let cancelled = false;
    loadVisitDraft<VisitDraftForm>(me.id).then((kept) => {
      if (cancelled) return;
      draftWriter.current.seen = kept?.draft.savedAt ?? null;
      const form = kept ? readableDraft(kept.draft.form) : null;
      if (kept && form) {
        setClient(form.client);
        setSiteId(form.siteId);
        setInterlocutor(form.interlocutor);
        setStartedAt(form.startedAt);
        setEndedAt(form.endedAt);
        setSamplerKind(form.samplerKind);
        setSamplerName(form.samplerName);
        setClientReference(form.clientReference);
        setNotes(form.notes);
        setCadre(form.cadre);
        setCadreNote(form.cadreNote);
        setOnssa(form.onssa);
        const restored = restoreLines(form.lines, kept.photos);
        setLines(restored);
        if (naturesRef.current.length > 0) {
          for (const line of restored) ensureParameters(lineCategory(naturesRef.current, line));
        } else {
          awaitingCatalogue.current = restored;
        }
        setRestoredPhotos(photosOfLines(restored));
        setRestoredAt(kept.draft.savedAt);
      }
      setDraftChecked(true);
    });
    return () => {
      cancelled = true;
    };
  }, [me.id, ensureParameters]);

  // The client's panels and memory: fetched when the client (or site) changes,
  // so a second visit to the same site proposes the same places and products.
  useEffect(() => {
    let cancelled = false;
    fetch(clientId ? `/api/profiles?clientId=${clientId}` : "/api/profiles")
      .then((r) => r.json())
      .then((data: ProfileOption[]) => {
        if (!cancelled) setProfiles(Array.isArray(data) ? data : []);
      })
      .catch(() => {});
    if (!clientId) {
      return () => {
        cancelled = true;
      };
    }
    fetch(`/api/clients/${clientId}/memory${siteId ? `?siteId=${siteId}` : ""}`)
      .then((r) => r.json())
      .then((data: { places?: { label: string }[]; products?: { label: string }[] }) => {
        if (cancelled) return;
        setMemory({
          places: (data.places ?? []).map((p) => p.label),
          products: (data.products ?? []).map((p) => p.label),
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [clientId, siteId]);

  const selectedClient = client;
  const sites = client?.sites ?? [];
  const selectedSite = sites.find((s) => s.id === siteId);

  const placeSuggestions = useMemo(
    () => mergeSuggestions(memory.places, lines.map((l) => l.lieu)),
    [memory.places, lines]
  );
  const productSuggestions = useMemo(
    () => mergeSuggestions(memory.products, lines.map((l) => l.produit)),
    [memory.products, lines]
  );

  // The série's two boxes follow the samples' families — no hand override;
  // the recap sums them up on one line (§8.4: no block of its own any more).
  const analyses = serieAnalyses(lines);

  const draftForm = useMemo<VisitDraftForm>(
    () => ({
      version: VISIT_DRAFT_VERSION,
      client,
      siteId,
      interlocutor,
      startedAt,
      endedAt,
      samplerKind,
      samplerName,
      clientReference,
      notes,
      cadre,
      cadreNote,
      onssa,
      lines: linesWithoutPhotos(lines),
    }),
    [client, siteId, interlocutor, startedAt, endedAt, samplerKind, samplerName, clientReference, notes, cadre, cadreNote, onssa, lines]
  );
  const photoCount = lines.reduce((sum, line) => sum + (line.photos?.length ?? 0), 0);
  /** Whether the form is a draft worth keeping now (never once the visit is saved). */
  const keepDraft = draftChecked && step !== 3 && lines.length > 0 && draftHasContent(draftForm, photoCount);
  const latestDraft = useRef<{ keep: boolean; form: VisitDraftForm }>({ keep: false, form: draftForm });

  /** Writes the draft as this tab knows it; refused when another tab wrote one since (`draftOverwritten`). */
  const writeDraft = useCallback(
    async (form: VisitDraftForm, force = false) => {
      const saved = await saveVisitDraft(me.id, form, draftWriter.current, force);
      if (saved.status === "saved") {
        draftWriter.current.seen = saved.savedAt;
        if (force) setDraftConflict(false);
      } else if (saved.status === "conflict") {
        setDraftConflict(true);
      }
    },
    [me.id]
  );

  useEffect(() => {
    latestDraft.current = { keep: keepDraft, form: draftForm };
    if (!keepDraft || draftConflict) return;
    const timer = window.setTimeout(() => void writeDraft(draftForm), DRAFT_SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [keepDraft, draftForm, draftConflict, writeDraft]);

  /** Written at once: before the camera or the gallery opens, and when the tab is hidden. */
  const flushDraft = useCallback(() => {
    const { keep, form } = latestDraft.current;
    if (keep) void writeDraft(form);
  }, [writeDraft]);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") flushDraft();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [flushDraft]);

  /** A photo taken on a sample: on the phone at once, then in the form. */
  function addPhoto(lineKey: string, photo: PendingPhoto) {
    void putStoredPhoto({ ...photo, owner: me.id, lineKey }).then((kept) => {
      if (!kept) setPhotoWarning(PHOTO_NOT_KEPT_MESSAGE);
    });
    setLines((prev) => prev.map((l) => (l.key === lineKey ? { ...l, photos: [...(l.photos ?? []), photo] } : l)));
  }

  function removePhoto(lineKey: string, photoKey: string) {
    void deleteStoredPhotos([photoKey]);
    setLines((prev) =>
      prev.map((l) => (l.key === lineKey ? { ...l, photos: (l.photos ?? []).filter((p) => p.key !== photoKey) } : l))
    );
  }

  /** « Abandonner le brouillon »: the form starts again, empty; its photos leave the phone. */
  function discardDraft() {
    void discardVisitDraft(me.id);
    setClient(null);
    setSiteId("");
    setSitePending(false);
    setInterlocutor("");
    setStartedAt(toLocalInput(new Date()));
    setEndedAt("");
    setSamplerKind("QUALILAB");
    setSamplerName("");
    setClientReference("");
    setNotes("");
    setCadre(null);
    setCadreNote("");
    setOnssa(EMPTY_ONSSA_DRAFT);
    setOnssaInvalid(false);
    setMemory({ places: [], products: [] });
    setLines([emptyLine(natures)]);
    setError("");
    setErrorLine(null);
    setErrorField(null);
    setStep(1);
    setRestoredAt(null);
    setRestoredPhotos(0);
    setPhotoWarning("");
    setConfirmDiscard(false);
    setDraftConflict(false);
    draftWriter.current.seen = null;
  }

  /** Sends the photos one after the other (the weak network sends what it can); a sent one leaves the phone. */
  async function sendPhotos(serieId: string, queue: PhotoUpload[]) {
    for (const item of queue) {
      setUploads((all) => all.map((u) => (u.key === item.key ? { ...u, state: "sending", error: undefined } : u)));
      const result = await uploadLinePhoto(serieId, item.lineNumber, item.photo, "preleveur");
      if (result.ok) void deleteStoredPhotos([item.key]);
      setUploads((all) =>
        all.map((u) =>
          u.key === item.key
            ? result.ok
              ? { ...u, state: "sent" }
              : { ...u, state: "failed", error: result.error, permanent: result.permanent }
            : u
        )
      );
    }
  }

  /** « Retirer de ce téléphone » on a photo not sent (step 3): it leaves the phone and the list. */
  function forgetUpload(key: string) {
    void deleteStoredPhotos([key]);
    setUploads((all) => all.filter((u) => u.key !== key));
  }

  function updateLine(key: string, patch: Partial<LineDraft>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  /**
   * Every edit of a sample, type and families included (the LineEditor
   * sends consistent patches). The analyses of its category are loaded as
   * soon as the category is known.
   */
  function changeLine(line: LineDraft, patch: Partial<LineDraft>) {
    ensureParameters(lineCategory(natures, { ...line, ...patch }));
    updateLine(line.key, patch);
  }

  /** The next sample continues the previous one (type, families, place). */
  function addLine() {
    const line = emptyLine(natures, lines.at(-1));
    ensureParameters(lineCategory(natures, line));
    setLines((prev) => [...prev, line]);
  }

  function duplicateLine(key: string) {
    setLines((prev) => {
      const index = prev.findIndex((l) => l.key === key);
      if (index < 0) return prev;
      const copy = duplicateDraft(prev[index], natures);
      return [...prev.slice(0, index + 1), copy, ...prev.slice(index + 1)];
    });
  }

  function removeLine(key: string) {
    setLines((prev) => {
      if (prev.length <= 1) return prev;
      // Its photos leave the phone with it.
      void deleteStoredPhotos((prev.find((l) => l.key === key)?.photos ?? []).map((p) => p.key));
      return prev.filter((l) => l.key !== key);
    });
  }

  function setStepError(message: string, line: number | null = null) {
    setError(message);
    setErrorLine(line);
    setErrorField(null);
    // The field itself, not the card: a food's card runs over several
    // screens (its analyses), its centre is far from what is to fix.
    const key = line === null ? undefined : lines[line - 1]?.key;
    if (key) reveal(`${lineErrorField(message) ?? "error"}-${key}`, true);
    else if (line !== null) reveal(sampleAnchor(line));
    return false;
  }

  /** An error about one of the three times: shown under the field, brought into view. */
  function setFieldError(field: TimeField, message: string) {
    setError(message);
    setErrorLine(null);
    setErrorField(field);
    reveal(field);
    return false;
  }

  /** A time edited: its error, now stale, goes. */
  function clearFieldError(field: TimeField) {
    if (errorField !== field) return;
    setError("");
    setErrorField(null);
  }

  function validateStep1() {
    // An unfinished or invalid date-time before any check of the times: the
    // form still holds the value from before it (the field gets the focus,
    // its own message stays under it).
    for (const field of ["visit-started", "visit-ended"] as const) {
      const pending = dateTimePending(field);
      if (pending) {
        reveal(field);
        return setStepError(pending);
      }
    }
    // « Prélevé le » is pre-filled and required when the laboratory samples
    // (28/10, I3): an emptied field is refused here and by the API — never
    // replaced by the instant of the save. Sampled by « Autre », it may be
    // left empty: « Non déclarée ».
    if (!startedAt && samplingTimeRequired(samplerKind)) {
      return setFieldError("visit-started", SERIE_MESSAGES.startedMissing);
    }
    // « Dans le futur » first, next to the field, as the server would refuse
    // it (§8.1): the commonest slip on a device whose clock is off.
    const now = new Date();
    for (const [field, label, value] of [
      ["visit-started", "L'heure du prélèvement", startedAt],
      ["visit-ended", "L'heure de fin", endedAt],
    ] as const) {
      const future = futureFieldError(label, value, now);
      if (future) return setFieldError(field, future);
    }
    // Review of lot 9: the field to fix comes into view and takes the focus
    // (the message sits at the bottom of a long form on a phone).
    if (!clientId) {
      reveal("visit-client", true);
      return setStepError("Choisissez le client.");
    }
    // A new site typed but not created would be lost with step 1: the série would go to the siège.
    if (sitePending) {
      reveal("visit-site");
      return setStepError("Créez le nouveau site ou annulez sa saisie.");
    }
    if (!cadre) {
      // The cadre sits at the top of a long form: bring it into view.
      reveal("visit-cadre-choices", true);
      return setStepError(SERIE_MESSAGES.cadreMissing);
    }
    const onssaProblem = ONSSA_OFFICIAL_CONTROL ? onssaDraftError(onssa) : null;
    if (onssaProblem) {
      setOnssaInvalid(true);
      reveal("visit-onssa");
      return setStepError(onssaProblem);
    }
    if (samplerKind === "QUALILAB" && !samplerUserId) {
      reveal("visit-sampler-choices", true);
      return setStepError("Indiquez qui a effectué le prélèvement.");
    }
    if (samplerKind !== "QUALILAB" && !samplerName.trim()) {
      reveal("visit-sampler-name", true);
      return setStepError("Indiquez qui a effectué le prélèvement.");
    }
    if (endedAt && startedAt && localInputDate(endedAt)! < localInputDate(startedAt)!) return setFieldError("visit-ended", "L'heure de fin précède le début du prélèvement.");
    for (const [i, line] of lines.entries()) {
      // Families, place, designation, surface state, hands state, air method
      // and plate duration, the T° au prélèvement (food, water, surface —
      // 28/10, I2) and the T° ambiante (required on the visit, 16/10 —
      // Q113) — no analysis is required any more: the programme sheet fixes
      // them (V6).
      const problem = lineDraftError(line, natures, { requireAmbient: true, requireSamplingTemperature: true });
      if (problem) return setStepError(sampleLineMessage(i + 1, problem), i + 1);
    }
    // Then the server's own rules, on the very payload it will read — a T°
    // « abc », a quantity over 1 000 000, a DLC before its production, a
    // text over 191 characters are refused here, never shown in the recap.
    const served = validateSerie(visitPayload(), natureRefs(natures), { kind: "VISITE" });
    if (!served.ok) return setStepError(served.error, served.line ?? null);
    setError("");
    setErrorLine(null);
    setErrorField(null);
    return true;
  }

  /** The body of `POST /api/series` — step 1 checks it with the server's own validator. */
  function visitPayload() {
    return {
      clientId,
      siteId: siteId || undefined,
      interlocutor,
      clientReference,
      samplerKind,
      samplerUserId: samplerKind === "QUALILAB" ? samplerUserId : undefined,
      samplerName: samplerKind === "QUALILAB" ? undefined : samplerName,
      cadre,
      cadreNote: cadre === "AUTRE" ? cadreNote.trim() || undefined : undefined,
      ...(ONSSA_OFFICIAL_CONTROL ? onssaPayload(onssa) : {}),
      startedAt: fromLocalInput(startedAt) ?? undefined,
      endedAt: fromLocalInput(endedAt) ?? undefined,
      notes,
      // Each sample's families, state and method; the série's boxes are
      // computed by the server from them.
      lines: lines.map(linePayload),
    };
  }

  async function handleConfirm() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/series", {
        method: "POST",
        // Lot 9: the préleveur's screen — sampler = self, kind VISITE.
        headers: { "Content-Type": "application/json", [ESPACE_HEADER]: "preleveur" },
        body: JSON.stringify(visitPayload()),
      });
      const data = await res.json();
      if (!res.ok) {
        // The API names the sample itself (« Échantillon 2 — … »).
        setStep(1);
        setStepError(data.error ?? "Impossible d'enregistrer la visite.", typeof data.line === "number" ? data.line : null);
        return;
      }
      // The visit exists: the draft goes, its photos wait for their line on the phone…
      await attachDraftPhotos(me.id, { id: data.id, serialNumber: data.serialNumber }, lineNumbersByKey(lines));
      const queue: PhotoUpload[] = lines.flatMap((line, index) =>
        (line.photos ?? []).map((photo) => ({ key: photo.key, lineNumber: index + 1, photo, state: "waiting" as const }))
      );
      setUploads(queue);
      setRestoredAt(null);
      setCreated(data);
      setStep(3);
      // …and leave one by one (line N = index + 1, as serie-create.ts numbers them).
      if (queue.length > 0) void sendPhotos(data.id, queue);
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setLoading(false);
    }
  }

  const samplerLabel = samplerKind === "QUALILAB" ? me.name : `Autre — ${samplerName}`;
  const cadreMissing = !cadre && error === SERIE_MESSAGES.cadreMissing;

  /** The error under a time field, when it is about that field. */
  const fieldError = (field: TimeField) =>
    errorField === field && error ? (
      <p id={`${field}-error`} className="mt-1 text-xs text-rose-600">
        {error}
      </p>
    ) : null;
  const fieldRing = (field: TimeField) =>
    errorField === field && error ? "ring-2 ring-rose-300" : "";

  if (step === 3 && created) {
    const groups = groupByLine(created.samples);
    const hasTwins = groups.some((g) => g.twinned);
    return (
      <div className="mx-auto max-w-3xl">
        <Card className="p-6 text-center sm:p-8">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-50 ring-1 ring-emerald-200">
            <CheckCircle2 className="h-7 w-7 text-emerald-600" aria-hidden="true" />
          </div>
          <h2 className="text-xl font-semibold text-slate-900">Visite enregistrée</h2>
          <p className="mt-1 text-sm text-slate-500">
            {created.client.name}
            {created.site ? ` · ${created.site.name}` : ""} ·{" "}
            {startIsDeclared(created.samplingTimeDeclared)
              ? formatDateTime(created.startedAt)
              : `heure de prélèvement ${UNDECLARED_SAMPLING.toLocaleLowerCase("fr")}`}
          </p>
          <div className="mx-auto mt-5 inline-block rounded-2xl bg-brand px-6 py-4 text-white shadow-lg shadow-brand/20">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/70">N° de série</p>
            <p className="mt-1 font-mono text-3xl font-bold tracking-wide">{created.serialNumber}</p>
          </div>
          <ul className="mx-auto mt-6 max-w-md divide-y divide-slate-100 rounded-xl bg-slate-50 text-left text-sm ring-1 ring-slate-100">
            {groups.flatMap((group) =>
              group.samples.map((s) => (
                <li key={s.code} className="flex items-center gap-3 px-4 py-2.5">
                  <span className="shrink-0 font-mono text-xs font-semibold text-brand">{s.code}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold text-slate-500">{sampleHeading(s, group.twinned)}</span>
                    <span className="block truncate text-slate-700">
                      {/* State / method from the answer, else from the sample just sent. */}
                      {lineDesignation({
                        ...s,
                        surfaceState: s.surfaceState ?? lines[s.lineNumber - 1]?.surfaceState,
                        airMethod: s.airMethod ?? lines[s.lineNumber - 1]?.airMethod,
                        airExposureMin: s.airExposureMin ?? lines[s.lineNumber - 1]?.airExposureMin,
                      })}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-slate-500">{LINE_KIND_LABELS[s.lineKind]}</span>
                </li>
              ))
            )}
          </ul>
          {hasTwins && (
            <p className="mx-auto mt-3 max-w-md text-xs text-slate-500">
              Un échantillon coché en microbiologie et en physico-chimie devient deux échantillons au laboratoire, chacun avec son N° de contrôle et son rapport.
            </p>
          )}
          {uploads.length > 0 && (
            <PhotoUploads
              uploads={uploads}
              onRetry={() => void sendPhotos(created.id, uploads.filter((u) => u.state === "failed" && !u.permanent))}
              onForget={forgetUpload}
            />
          )}
          <p className="mt-4 text-xs text-slate-500">
            Les numéros de contrôle sont attribués au laboratoire, à la réception.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <SecondaryButton type="button" onClick={() => router.push("/preleveur")} className="min-h-[48px] flex-1">
              Retour au tableau de bord
            </SecondaryButton>
            <PrimaryButton type="button" onClick={() => router.push(`/preleveur/visites/${created.id}`)} className="min-h-[48px] flex-1">
              Ouvrir la visite (protocole PDF, arrivée)
            </PrimaryButton>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        badge="Nouvelle visite"
        title={step === 1 ? "Protocole de prélèvement" : "Vérification"}
        subtitle={
          step === 1
            ? "Une visite, un numéro de série, tous les échantillons du protocole"
            : "Vérifiez les données avant l'enregistrement"
        }
      />
      <StepIndicator current={step as 1 | 2} />

      {restoredAt !== null && (
        <div
          role="status"
          className="mb-5 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
        >
          <p className="flex items-start gap-2 font-semibold">
            <History className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Brouillon restauré
          </p>
          <p className="mt-1 text-emerald-800">
            La visite en cours a été retrouvée sur ce téléphone
            {isMounted ? ` (enregistrée le ${formatDateTime(new Date(restoredAt))})` : ""}
            {restoredDraftText(restoredPhotos)}. Vérifiez-la puis continuez.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {confirmDiscard ? (
              <>
                <button
                  type="button"
                  onClick={discardDraft}
                  className="min-h-[44px] rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white transition hover:bg-rose-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                >
                  Confirmer l&apos;abandon (photos comprises)
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDiscard(false)}
                  className="min-h-[44px] rounded-xl border border-emerald-300 bg-white px-4 text-sm font-semibold text-emerald-900 transition hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  Garder le brouillon
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setRestoredAt(null)}
                  className="min-h-[44px] rounded-xl border border-emerald-300 bg-white px-4 text-sm font-semibold text-emerald-900 transition hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  Continuer
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDiscard(true)}
                  className="min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  Abandonner le brouillon
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {draftConflict && step !== 3 && (
        <div role="alert" className="mb-5 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="flex items-start gap-2 font-semibold">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Visite modifiée dans un autre onglet
          </p>
          <p className="mt-1">
            Le brouillon de ce téléphone a été modifié dans un autre onglet ou une autre fenêtre : la saisie de cet onglet
            n&apos;est plus enregistrée sur le téléphone. Reprenez la saisie la plus récente, ou gardez celle-ci (elle
            remplacera l&apos;autre).
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] rounded-xl bg-amber-600 px-4 text-sm font-semibold text-white transition hover:bg-amber-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              Reprendre la saisie la plus récente
            </button>
            <button
              type="button"
              onClick={() => void writeDraft(latestDraft.current.form, true)}
              className="min-h-[44px] rounded-xl border border-amber-300 bg-white px-4 text-sm font-semibold text-amber-900 transition hover:bg-amber-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              Garder la saisie de cet onglet
            </button>
          </div>
        </div>
      )}

      {photoWarning && step !== 3 && (
        <p
          role="alert"
          className="mb-5 flex items-start gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {photoWarning}
        </p>
      )}

      {step === 1 && (
        <div className="space-y-5">
          <Card className="p-4 sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">La visite</h2>
              <div className="inline-flex items-center gap-2 rounded-xl border border-dashed border-slate-300 px-3 py-1.5 text-xs text-slate-500">
                <Hash className="h-3.5 w-3.5" aria-hidden="true" />
                N° de série : <span className="font-mono font-semibold text-slate-700">attribué à l&apos;enregistrement</span>
              </div>
            </div>
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <ClientPicker
                  id="visit-client"
                  espace="preleveur"
                  label="Client"
                  labelClassName="section-title mb-2"
                  labelIcon={<Building2 className="h-4 w-4" aria-hidden="true" />}
                  placeholder="Client, site ou ICE (2 caractères minimum)"
                  excludeIds={NO_EXCLUDED_CLIENTS}
                  selected={client}
                  siteRows
                  allowCreate={canCreateClients ? CREATE_IN_THE_FIELD : undefined}
                  onSelect={(next) => {
                    setClient(next);
                    // « Client — Site » chosen: that site; otherwise the siège.
                    setSiteId(next?.siteId ?? "");
                    setMemory({ places: [], products: [] });
                  }}
                />
                {/* The new site joins the picked client's list (no reload of the base). */}
                <SitePicker
                  id="visit-site"
                  client={client}
                  canCreate={canCreateClients}
                  value={siteId}
                  onChange={setSiteId}
                  onDraftChange={setSitePending}
                  onCreated={(site, forClient) => {
                    setClient((prev) => withNewSite(prev, forClient, site));
                    setSiteId(site.id);
                  }}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="visit-interlocutor" className="section-title mb-2">
                    <User className="h-4 w-4" />
                    Interlocuteur
                  </label>
                  <input
                    id="visit-interlocutor"
                    type="text"
                    value={interlocutor}
                    onChange={(e) => setInterlocutor(e.target.value)}
                    placeholder="Personne présente côté client"
                    className="input-field px-4"
                  />
                </div>
                <div>
                  <p id="visit-cadre" className="section-title mb-2">
                    <ClipboardList className="h-4 w-4" />
                    Cadre
                    <span className="-ml-1 text-rose-600" aria-hidden="true">*</span>
                    <span className="sr-only">(obligatoire)</span>
                  </p>
                  <div
                    id="visit-cadre-choices"
                    role="group"
                    aria-labelledby="visit-cadre"
                    aria-describedby={cadreMissing ? "visit-cadre-error" : undefined}
                    className={`flex flex-wrap gap-2 rounded-xl ${cadreMissing ? "ring-2 ring-rose-300 ring-offset-2" : ""}`}
                  >
                    {CADRE_CHOICES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setCadre(c)}
                        aria-pressed={cadre === c}
                        className={`${CHIP} ${cadre === c ? CHIP_ON : CHIP_OFF}`}
                      >
                        {CADRE_LABELS[c]}
                      </button>
                    ))}
                  </div>
                  {cadreMissing && (
                    <p id="visit-cadre-error" className="mt-1 text-xs text-rose-600">
                      {SERIE_MESSAGES.cadreMissing}
                    </p>
                  )}
                  {cadre === "AUTRE" && (
                    <div className="mt-3">
                      <label htmlFor="visit-cadre-note" className="mb-1.5 block text-sm font-semibold text-slate-700">
                        Préciser (facultatif)
                      </label>
                      <input
                        id="visit-cadre-note"
                        type="text"
                        value={cadreNote}
                        maxLength={CADRE_NOTE_MAX}
                        onChange={(e) => setCadreNote(e.target.value)}
                        placeholder="Ex. : audit interne"
                        className="input-field px-4"
                      />
                    </div>
                  )}
                  {(cadre === "DEVIS_VALIDE" || cadre === "BON_COMMANDE") && (
                    <p className="mt-1 text-xs text-slate-500">
                      Le N° du {cadre === "BON_COMMANDE" ? "BC" : "devis"} se saisit dans « Référence client ».
                    </p>
                  )}
                </div>
              </div>

              {ONSSA_OFFICIAL_CONTROL && (
                <div id="visit-onssa">
                  <OnssaControlFields
                    idPrefix="visit-onssa"
                    value={onssa}
                    onChange={(next) => {
                      setOnssa(next);
                      if (onssaInvalid && !onssaDraftError(next)) setOnssaInvalid(false);
                    }}
                    invalid={onssaInvalid}
                  />
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="visit-started" className="section-title mb-2">
                    <Clock className="h-4 w-4" />
                    Prélevé le … à …
                    {samplingTimeRequired(samplerKind) && (
                      <>
                        <span className="-ml-1 text-rose-600" aria-hidden="true">*</span>
                        <span className="sr-only">(obligatoire)</span>
                      </>
                    )}
                  </label>
                  {isMounted ? (
                    <LabDateTimeInput
                      id="visit-started"
                      value={startedAt}
                      required={samplingTimeRequired(samplerKind)}
                      onChange={(v) => {
                        setStartedAt(v);
                        clearFieldError("visit-started");
                      }}
                      inputClassName={`input-field px-4 ${fieldRing("visit-started")}`}
                      errorId={errorField === "visit-started" && error ? "visit-started-error" : undefined}
                    />
                  ) : (
                    <div className="input-field px-4" aria-hidden="true" />
                  )}
                  {fieldError("visit-started")}
                  {!samplingTimeRequired(samplerKind) && !startedAt && errorField !== "visit-started" && (
                    <p className="mt-1 text-xs text-slate-500">{UNDECLARED_SAMPLING_HINT}</p>
                  )}
                </div>
                <div>
                  <label htmlFor="visit-ended" className="section-title mb-2">
                    <Clock className="h-4 w-4" />
                    Heure de fin
                  </label>
                  {isMounted ? (
                    <LabDateTimeInput
                      id="visit-ended"
                      value={endedAt}
                      onChange={(v) => {
                        setEndedAt(v);
                        clearFieldError("visit-ended");
                      }}
                      nowButton
                      inputClassName={`input-field px-4 ${fieldRing("visit-ended")}`}
                      errorId={errorField === "visit-ended" && error ? "visit-ended-error" : undefined}
                    />
                  ) : (
                    <div className="input-field px-4" aria-hidden="true" />
                  )}
                  {fieldError("visit-ended")}
                  <p className="mt-1 text-xs text-slate-500">Facultatif sur place ; complétable ensuite.</p>
                </div>
              </div>

              <div>
                <p id="visit-sampler" className="section-title mb-2">
                  <User className="h-4 w-4" />
                  Prélèvement effectué par
                </p>
                <div id="visit-sampler-choices" role="group" aria-labelledby="visit-sampler" className="flex flex-wrap gap-2">
                  {SAMPLER_CHOICES.map(({ kind: k, label }) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setSamplerKind(k)}
                      aria-pressed={samplerKind === k}
                      className={`${CHIP} ${samplerKind === k ? CHIP_ON : CHIP_OFF}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {samplerKind === "QUALILAB" ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="inline-flex min-h-[44px] lg:min-h-[40px] items-center rounded-xl border border-slate-200 bg-slate-50 px-4 text-sm font-medium text-slate-800">
                      {me.name}
                    </span>
                    <span className="text-xs text-slate-500">Fonction : Préleveur · votre compte</span>
                  </div>
                ) : (
                  <>
                    <label htmlFor="visit-sampler-name" className="sr-only">
                      Nom de la personne ou du service ayant prélevé
                    </label>
                    <input
                      id="visit-sampler-name"
                      type="text"
                      value={samplerName}
                      onChange={(e) => setSamplerName(e.target.value)}
                      placeholder="Nom de la personne ou du service ayant prélevé"
                      className="input-field mt-2 px-4"
                    />
                    <p className="mt-1 text-xs text-slate-500">
                      Un prélèvement du service vétérinaire se saisit ici, avec son nom.
                    </p>
                  </>
                )}
              </div>

              {/* No arrival here (retour du 08/10, §9): this form is filled at the
                  client's, before the trip back. The arrival time and the
                  cooler's temperature are entered on return — visit fiche
                  (« Maintenant ») or reception, which falls back to its own
                  time. */}
              <p className="flex items-start gap-2 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-600 ring-1 ring-slate-100">
                <MapPin className="mt-px h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                <span>
                  L&apos;arrivée au laboratoire (heure et température de la glacière) se saisit au retour : sur la fiche
                  de la visite, avec « Maintenant », ou par la réception.
                </span>
              </p>

              <div>
                <label htmlFor="visit-reference" className="section-title mb-2">
                  <ClipboardList className="h-4 w-4" />
                  Référence client
                </label>
                <input
                  id="visit-reference"
                  type="text"
                  value={clientReference}
                  onChange={(e) => setClientReference(e.target.value)}
                  placeholder="Facultatif — ex. : N° du BC ou du devis"
                  className="input-field px-4"
                />
              </div>
            </div>
          </Card>

          {lines.map((line, index) => {
            const category = lineCategory(natures, line);
            return (
              <div
                key={line.key}
                id={sampleAnchor(index + 1)}
                className={`scroll-mt-4 ${errorLine === index + 1 ? "rounded-2xl ring-2 ring-rose-300" : ""}`}
              >
                <LineEditor
                  index={index}
                  line={line}
                  natures={natures}
                  parameters={category ? (parametersByType[category] ?? []) : []}
                  parametersLoading={category ? loadingTypes.has(category) : false}
                  canRemove={lines.length > 1}
                  onChange={(patch) => changeLine(line, patch)}
                  onDuplicate={() => duplicateLine(line.key)}
                  onRemove={() => removeLine(line.key)}
                  placeSuggestions={placeSuggestions}
                  productSuggestions={productSuggestions}
                  knownPlaces={memory.places}
                  knownProducts={memory.products}
                  profiles={profiles}
                  showProfiles={false}
                  ambientRequired
                  productTemperatureRequired={visitRequiresSamplingTemperature(line.lineKind)}
                  error={errorLine === index + 1 && error ? { field: lineErrorField(error), message: error } : null}
                  photoSlot={
                    <DraftLinePhotos
                      lineKey={line.key}
                      lineNumber={index + 1}
                      photos={line.photos ?? []}
                      onAdd={(photo) => addPhoto(line.key, photo)}
                      onRemove={(photoKey) => removePhoto(line.key, photoKey)}
                      onBeforeCapture={flushDraft}
                    />
                  }
                />
              </div>
            );
          })}

          <SecondaryButton type="button" onClick={addLine} className="w-full min-h-[48px]">
            <Plus className="h-4 w-4" />
            Ajouter un échantillon
          </SecondaryButton>

          <Card className="p-4 sm:p-6">
            <label htmlFor="visit-notes" className="mb-2 block text-sm font-semibold text-slate-700">
              Notes de visite (optionnel)
            </label>
            <textarea
              id="visit-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder="Observations générales…"
              className="input-field resize-none px-4"
            />
          </Card>

          {error && (
            // A sample's refusal is announced where it is shown, in its card.
            <p
              role={errorLine === null ? "alert" : undefined}
              className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 ring-1 ring-red-100"
            >
              {error}
            </p>
          )}

          <PrimaryButton
            type="button"
            onClick={() => validateStep1() && setStep(2)}
            className="w-full min-h-[48px] py-3.5 text-sm font-bold tracking-wide"
          >
            Continuer — Vérifier ({lines.length} échantillon{lines.length > 1 ? "s" : ""})
          </PrimaryButton>
        </div>
      )}

      {step === 2 && (
        <Card className="p-6 sm:p-8">
          <div className="space-y-5">
            <h2 className="text-lg font-semibold text-slate-900">Récapitulatif</h2>
            <div className="space-y-3 rounded-xl bg-slate-50 p-5 text-sm ring-1 ring-slate-100">
              <Row label="Client" value={selectedClient?.name ?? "—"} />
              <Row label="Site de prélèvement" value={selectedSite?.name ?? "Siège"} />
              <Row label="Cadre" value={cadre ? formatCadre(cadre, cadreNote) : "—"} />
              {ONSSA_OFFICIAL_CONTROL && <Row label="Rapport ONSSA" value={formatOnssaControl(onssaPayload(onssa))} />}
              {interlocutor && <Row label="Interlocuteur" value={interlocutor} />}
              <Row
                label="Prélevé le"
                value={!startedAt ? "Non déclarée" : isMounted ? formatDateTime(localInputDate(startedAt)!) : "—"}
              />
              <Row label="Heure de fin" value={isMounted && endedAt ? formatDateTime(localInputDate(endedAt)!) : "—"} />
              <Row label="Prélèvement effectué par" value={samplerLabel} />
              {clientReference && <Row label="Référence client" value={clientReference} />}
              <Row
                label="Analyses à effectuer"
                value={
                  [analyses.analysesMicro ? "microbiologiques" : "", analyses.analysesChimie ? "physico-chimiques" : ""]
                    .filter(Boolean)
                    .join(" · ") || "—"
                }
              />
            </div>
            <ul className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-100">
              {lines.map((line, i) => {
                const families = lineFamilies(line);
                const category = lineCategory(natures, line);
                const names = (category ? parametersByType[category] ?? [] : [])
                  .filter((p) => line.parameterIds.includes(p.id))
                  .map((p) => p.name);
                const photoTotal = line.photos?.length ?? 0;
                return (
                  <li key={line.key} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold uppercase tracking-wide text-brand">
                          Échantillon {i + 1} · {familiesLabel(families)}
                        </p>
                        <p className="font-medium text-slate-900 wrap-anywhere">{lineDesignation(line)}</p>
                        {/* Place, hands' state, lot, area (« 100 cm² » when left empty),
                            T° au prélèvement, T° ambiante, n (16/10). */}
                        <p className="text-xs text-slate-500 wrap-anywhere">{draftLineDetails(line)}</p>
                        {families.length > 1 && (
                          <p className="mt-0.5 text-xs text-slate-500">
                            Deux échantillons au laboratoire : un par domaine d&apos;analyses.
                          </p>
                        )}
                        {photoTotal > 0 && (
                          <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                            {`${photoTotal} photo${photoTotal > 1 ? "s" : ""}, envoyée${photoTotal > 1 ? "s" : ""} après l'enregistrement`}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                        {LINE_KIND_LABELS[line.lineKind]}
                      </span>
                    </div>
                    {names.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {names.map((n) => (
                          <span key={n} className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-brand ring-1 ring-brand/10">
                            {n}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-slate-500">Aucune analyse cochée : le laboratoire les fixera.</p>
                    )}
                  </li>
                );
              })}
            </ul>
            {notes && <p className="text-sm text-slate-600 wrap-anywhere">{notes}</p>}

            {error && (
              <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 ring-1 ring-red-100">
                {error}
              </p>
            )}

            <div className="flex flex-col gap-3 sm:flex-row">
              <SecondaryButton type="button" onClick={() => setStep(1)} className="min-h-[48px] flex-1 py-3.5">
                Modifier
              </SecondaryButton>
              <PrimaryButton
                type="button"
                onClick={handleConfirm}
                disabled={loading}
                className="min-h-[48px] flex-1 py-3.5 text-sm font-bold tracking-wide"
              >
                {loading ? "Enregistrement…" : "Enregistrer la visite"}
              </PrimaryButton>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-slate-200/60 pb-2 last:border-0 last:pb-0">
      <span className="shrink-0 text-slate-500">{label}</span>
      {/* An e-mail typed as the interlocutor has no space: it wraps anywhere
          rather than widening the phone's page. */}
      <span className="min-w-0 text-right font-medium text-slate-800 wrap-anywhere">{value}</span>
    </div>
  );
}

/**
 * Step 3: « Photos : x / y envoyées », each failure with its reason, and
 * « Réessayer ». A photo not sent stays on the phone: the visit page offers
 * it again until the reception. « Retirer de ce téléphone » (two taps) on
 * each failure — the only way out for one the server will never accept.
 */
function PhotoUploads({
  uploads,
  onRetry,
  onForget,
}: {
  uploads: PhotoUpload[];
  onRetry: () => void;
  onForget: (key: string) => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const sent = uploads.filter((u) => u.state === "sent").length;
  const failed = uploads.filter((u) => u.state === "failed");
  const retryable = failed.some((u) => !u.permanent);
  const busy = uploads.some((u) => u.state === "sending" || u.state === "waiting");
  return (
    <section
      aria-labelledby="photo-uploads-title"
      className={`mx-auto mt-5 max-w-md rounded-xl px-4 py-3 text-left text-sm ring-1 ${
        failed.length > 0 && !busy ? "bg-amber-50 ring-amber-200" : "bg-slate-50 ring-slate-100"
      }`}
    >
      <h3 id="photo-uploads-title" className="flex items-center gap-2 font-semibold text-slate-800">
        <Camera className="h-4 w-4 text-slate-500" aria-hidden="true" />
        <span role="status">
          Photos : {sent} / {uploads.length} envoyée{uploads.length > 1 ? "s" : ""}
          {busy ? " — envoi en cours…" : ""}
        </span>
      </h3>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200"
        role="progressbar"
        aria-label="Envoi des photos"
        aria-valuemin={0}
        aria-valuemax={uploads.length}
        aria-valuenow={sent}
      >
        <div className="h-full rounded-full bg-emerald-500 transition-[width]" style={{ width: `${(sent / uploads.length) * 100}%` }} />
      </div>
      {failed.length > 0 && (
        <>
          <ul className="mt-3 space-y-2">
            {failed.map((u) => (
              <li key={u.key} className="flex items-center gap-3">
                <BlobThumb blob={u.photo.thumb} alt={`Photo non envoyée de l'échantillon ${u.lineNumber}`} />
                <p className="flex-1 text-xs text-amber-900">
                  <span className="flex items-center gap-1 font-semibold">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    Échantillon {u.lineNumber}
                  </span>
                  {u.error}
                  {u.permanent && ` ${PHOTO_NEVER_ACCEPTED_HINT}`}
                </p>
                <button
                  type="button"
                  // Two taps: the photo exists nowhere else.
                  onClick={() => (confirming === u.key ? onForget(u.key) : setConfirming(u.key))}
                  className="min-h-[44px] shrink-0 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  {confirming === u.key ? "Confirmer le retrait" : "Retirer de ce téléphone"}
                </button>
              </li>
            ))}
          </ul>
          {!busy && retryable && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-amber-400 bg-white px-4 text-sm font-semibold text-amber-900 transition hover:bg-amber-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Réessayer
            </button>
          )}
          <p className="mt-2 text-xs text-slate-600">
            Les photos non envoyées restent sur ce téléphone : la page de la visite les propose à nouveau.
          </p>
        </>
      )}
    </section>
  );
}
