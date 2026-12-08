"use client";

import { useEffect, useId, useRef, useState, type FocusEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  BadgeEuro,
  Building2,
  ChevronDown,
  Contact,
  FileSpreadsheet,
  House,
  LayoutGrid,
  Lock,
  Mail,
  Search,
  ShieldCheck,
  WandSparkles,
} from "lucide-react";
import { ESPACE_LABELS, POLES, espacesOf, type Casquette } from "@/lib/casquettes";
import { HABILITATION_PRESETS, presetById } from "@/lib/habilitation-presets";
import { COMMERCIAL_RESENDS_REPORTS } from "@/lib/lab-proposals";
import { PRIVILEGES, PRIVILEGE_LABELS, type Privilege, type PrivilegeSwitches } from "@/lib/privileges";
import { ROLE_HOME, type Role } from "@/lib/roles";
import {
  applyPreset,
  applyStandard,
  casquetteBox,
  casquettesOfPole,
  chooseHome,
  editorWarnings,
  homeOptions,
  isoChips,
  openSpacesLabel,
  privilegeBox,
  saveBlocker,
  selectedHome,
  toggleCasquette,
  togglePrivilege,
  type EditorState,
} from "./habilitations-editor-logic";

/**
 * Lot 9 — « Administration › Utilisateurs › Modifier les habilitations »
 * (ROLES-MULTI-CASQUETTES.md §5): the casquettes of the lab's 5 pôles, the
 * 4 transverse privileges, the « Accueil principal après connexion », the
 * « Modèles » and « Pré-cocher les droits standards », the ISO band. Shared
 * by the creation form and the edit panel of /admin/utilisateurs; the
 * caller saves (`footer`).
 *
 * The editor only helps (greyed D2 boxes, portal exclusive, Direction
 * including Validateur): the server checks every rule again at save time.
 * On a phone each pôle is a native `<details>` accordion; every target is
 * at least 44 px; the band and the save buttons stay at the bottom.
 */

const SWITCHES: PrivilegeSwitches = { commercialResendsReports: COMMERCIAL_RESENDS_REPORTS };

/** The colour of each pôle (chips of the list, cards of the editor). */
export const POLE_TONES: Record<number, { chip: string; dot: string }> = {
  1: { chip: "bg-sky-50 text-sky-800 ring-sky-200", dot: "bg-sky-500" },
  2: { chip: "bg-violet-50 text-violet-800 ring-violet-200", dot: "bg-violet-500" },
  3: { chip: "bg-emerald-50 text-emerald-800 ring-emerald-200", dot: "bg-emerald-500" },
  4: { chip: "bg-amber-50 text-amber-900 ring-amber-200", dot: "bg-amber-500" },
  5: { chip: "bg-slate-100 text-slate-800 ring-slate-300", dot: "bg-slate-500" },
  0: { chip: "bg-rose-50 text-rose-800 ring-rose-200", dot: "bg-rose-500" },
};

export const PRIVILEGE_ICONS: Record<Privilege, typeof BadgeEuro> = {
  PRIX: BadgeEuro,
  FICHE_CLIENT: Contact,
  ENVOI_RAPPORTS: Mail,
  EXPORTS: FileSpreadsheet,
};

/** The Qualité casquette's three boxes of the lab's mock-up, as lines. */
const QUALITE_LINES = ["Métrologie, Températures & EIL", "Export Rapport ONSSA 7 feuilles"];

export type PickedClient = { id: string; name: string };

function isPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches;
}

export function HabilitationsEditor({
  idPrefix,
  state,
  onState,
  client,
  onClient,
  duplicateName = false,
  disabled = false,
  footer,
}: {
  /** Unique per editor on the page (ids of the boxes). */
  idPrefix: string;
  state: EditorState;
  onState: (next: EditorState) => void;
  /** The portal account's client (Portail client ticked). */
  client: PickedClient | null;
  onClient: (client: PickedClient | null) => void;
  /** « Un autre compte actif porte déjà ce nom » (warning only). */
  duplicateName?: boolean;
  disabled?: boolean;
  /** The save and cancel buttons, under the band. */
  footer: ReactNode;
}) {
  // Desktop: every pôle open. Phone: only the pôles holding a ticked
  // casquette (the editor mounts on a click, never on the server).
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const phone = isPhone();
    const out: Record<string, boolean> = {};
    for (const { pole } of POLES) out[pole] = !phone || casquettesOfPole(pole).some((c) => state.roles.includes(c.role));
    out.portail = !phone || state.roles.includes("CLIENT");
    return out;
  });
  const [preset, setPreset] = useState("");

  const portal = state.roles.length === 1 && state.roles[0] === "CLIENT";
  const blocker = saveBlocker(state, { clientChosen: !!client });
  const warnings = editorWarnings(state);
  const homes = homeOptions(state);
  const home = selectedHome(state);
  const chips = isoChips(state, { duplicateName });
  const espaces = espacesOf(state.roles);

  function setPole(key: string, value: boolean) {
    setOpen((current) => (current[key] === value ? current : { ...current, [key]: value }));
  }

  function tick(role: Role, on: boolean) {
    onState(toggleCasquette(state, role, on));
  }

  // The band stays at the bottom of the view (sticky): a box reached with Tab
  // under it is scrolled above it (WCAG 2.4.11, focus not obscured). What
  // must clear the band is the whole casquette card (its label), not only the
  // checkbox at its top; and the scroll is instant, because the page scrolls
  // smoothly (globals.css) and the focus ring must be visible at once.
  // Keyboard focus only (`:focus-visible`): a tap or a click focuses its
  // target between pointer-down and pointer-up — scrolling then would move
  // the target from under the finger and lose the click (a client result of
  // the portal's picker on Android, closing re-review).
  const bandRef = useRef<HTMLDivElement>(null);
  function keepFocusAboveBand(event: FocusEvent<HTMLDivElement>) {
    const band = bandRef.current;
    const target = event.target as HTMLElement;
    if (!band || band.contains(target) || !target.matches(":focus-visible")) return;
    const shown = target.closest("label") ?? target;
    const hidden = shown.getBoundingClientRect().bottom - band.getBoundingClientRect().top;
    if (hidden > 0) scrollContainerOf(target).scrollBy({ top: hidden + 12, behavior: "instant" });
  }

  return (
    <div className="space-y-4" onFocus={keepFocusAboveBand}>
      {/* Models, accueil, standard rights */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
        <div>
          <label htmlFor={`${idPrefix}-preset`} className="block text-xs font-medium text-slate-600">
            Modèles
          </label>
          <select
            id={`${idPrefix}-preset`}
            value={preset}
            disabled={disabled}
            onChange={(event) => {
              const picked = presetById(event.target.value);
              setPreset("");
              if (!picked) return;
              onState(applyPreset(picked));
              onClient(null);
              setOpen((current) => {
                const next = { ...current };
                for (const { pole } of POLES) {
                  if (casquettesOfPole(pole).some((c) => picked.roles.includes(c.role))) next[pole] = true;
                }
                return next;
              });
            }}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-50"
          >
            <option value="">Choisir un modèle…</option>
            <optgroup label="Exemples du laboratoire">
              {HABILITATION_PRESETS.filter((p) => p.group === "exemple").map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Les accès d'un rôle d'avant">
              {HABILITATION_PRESETS.filter((p) => p.group === "role").map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          </select>
          <p className="mt-0.5 text-[11px] text-slate-500">Pré-remplit les cases : tout reste modifiable avant d&apos;enregistrer.</p>
        </div>

        <div>
          <label htmlFor={`${idPrefix}-home`} className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <House className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            Accueil principal après connexion
          </label>
          <select
            id={`${idPrefix}-home`}
            value={home ?? ""}
            disabled={disabled || homes.length === 0}
            onChange={(event) => onState(chooseHome(state, event.target.value))}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-slate-50 disabled:text-slate-400"
          >
            {homes.length === 0 && <option value="">Cochez d&apos;abord une casquette</option>}
            {homes.map((option) => (
              <option key={option.href} value={option.role}>
                {option.label} — {option.href}
              </option>
            ))}
          </select>
          <p className="mt-0.5 text-[11px] text-slate-500">Parmi les espaces des casquettes cochées.</p>
        </div>

        <div className="md:pb-[18px]">
          <button
            type="button"
            disabled={disabled || state.roles.length === 0}
            onClick={() => onState(applyStandard(state))}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-brand/30 bg-brand-light px-3.5 text-sm font-semibold text-brand transition hover:bg-brand/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50 md:w-auto"
          >
            <WandSparkles className="h-4 w-4" aria-hidden="true" />
            Pré-cocher les droits standards
          </button>
        </div>
      </div>

      {/* The 5 pôles */}
      <fieldset disabled={disabled} className="min-w-0">
        <legend className="mb-2 text-sm font-semibold text-slate-800">Casquettes</legend>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {POLES.map(({ pole, label }) => {
            const casquettes = casquettesOfPole(pole);
            const ticked = casquettes.filter((c) => state.roles.includes(c.role)).length;
            return (
              <PoleCard
                key={pole}
                tone={pole}
                title={`Pôle ${pole} — ${label}`}
                count={ticked}
                open={!!open[pole]}
                onToggle={(value) => setPole(String(pole), value)}
              >
                {casquettes.map((casquette) => (
                  <CasquetteRow
                    key={casquette.role}
                    id={`${idPrefix}-c-${casquette.role}`}
                    casquette={casquette}
                    state={state}
                    onTick={tick}
                  >
                    {casquette.role === "QUALITE" && (
                      <span className="mt-1 block space-y-0.5 text-[11px] text-slate-500">
                        {QUALITE_LINES.map((line) => (
                          <span key={line} className="block">
                            · {line}
                          </span>
                        ))}
                        <span className="flex items-center gap-1 text-slate-400">
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          Correspondances ONSSA — Administrateur système
                        </span>
                      </span>
                    )}
                  </CasquetteRow>
                ))}
              </PoleCard>
            );
          })}

          <PoleCard
            tone={0}
            title="Portail client — compte exclusif"
            count={portal ? 1 : 0}
            open={!!open.portail}
            onToggle={(value) => setPole("portail", value)}
          >
            {casquettesOfPole(null).map((casquette) => (
              <CasquetteRow
                key={casquette.role}
                id={`${idPrefix}-c-${casquette.role}`}
                casquette={casquette}
                state={state}
                onTick={(role, on) => {
                  tick(role, on);
                  if (!on) onClient(null);
                }}
              />
            ))}
            {portal && (
              <div className="mt-2 rounded-lg bg-slate-50 p-2.5">
                <p className="mb-1.5 text-xs font-medium text-slate-600">
                  Client <span className="text-rose-600">*</span>
                </p>
                <ClientPicker id={`${idPrefix}-client`} value={client} onChange={onClient} />
                <p className="mt-1 text-[11px] text-slate-500">
                  Le compte ne verra que les échantillons et les rapports de ce client.
                </p>
              </div>
            )}
          </PoleCard>
        </div>
      </fieldset>

      {/* The 4 transverse privileges */}
      <fieldset disabled={disabled} className="min-w-0 rounded-xl border border-slate-200 p-3">
        <legend className="px-1 text-sm font-semibold text-slate-800">Privilèges transverses</legend>
        <p className="mb-2 text-[11px] text-slate-500">
          Un privilège décide des chiffres et des actions sur les écrans ouverts par les casquettes ; il n&apos;ouvre
          aucun écran à lui seul.
        </p>
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {PRIVILEGES.map((privilege) => {
            const box = privilegeBox(state, privilege, SWITCHES);
            const Icon = PRIVILEGE_ICONS[privilege];
            const id = `${idPrefix}-p-${privilege}`;
            return (
              <label
                key={privilege}
                htmlFor={id}
                title={box.reason ?? undefined}
                className={`flex min-h-[44px] items-start gap-2.5 rounded-lg px-2 py-2 text-sm transition ${
                  box.disabled ? "cursor-not-allowed text-slate-500" : "cursor-pointer text-slate-800 hover:bg-slate-50"
                }`}
              >
                <input
                  id={id}
                  type="checkbox"
                  checked={box.checked}
                  disabled={box.disabled}
                  onChange={(event) => onState(togglePrivilege(state, privilege, event.target.checked, SWITCHES))}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 text-brand focus:ring-brand disabled:opacity-60"
                />
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                <span className="min-w-0">
                  {PRIVILEGE_LABELS[privilege]}
                  {box.reason && <span className="block text-[11px] text-slate-500">{box.reason}</span>}
                </span>
              </label>
            );
          })}
        </div>
        <p className="mt-1 text-[11px] text-slate-500" aria-live="polite">
          {state.mode === "standard"
            ? "Droits standards des casquettes cochées."
            : "Privilèges choisis à la main (le journal le précise)."}
        </p>
      </fieldset>

      {/* Band, warnings and the save buttons — kept in view at the bottom */}
      <div
        ref={bandRef}
        className="sticky bottom-0 z-10 -mx-4 border-t border-slate-200 bg-white/95 px-4 pb-3 pt-2.5 backdrop-blur supports-[backdrop-filter]:bg-white/85"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
          <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
            <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" />
            Contrôles ISO/IEC 17025 :
          </span>
          {chips.map((chip) => (
            <span
              key={chip.key}
              data-tone={chip.tone}
              className={`inline-flex items-center rounded-full px-2 py-0.5 font-medium ring-1 ${
                chip.tone === "ok"
                  ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
                  : "bg-amber-50 text-amber-900 ring-amber-300"
              }`}
            >
              {chip.label}
              {chip.note && <span className="ml-1 font-normal">— {chip.note}</span>}
            </span>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-slate-600">
          <LayoutGrid className="mr-1.5 inline h-3.5 w-3.5 align-[-2px] text-slate-400" aria-hidden="true" />
          <span className="font-semibold text-slate-700">{openSpacesLabel(state)}</span>
          {espaces.length > 0 && <span className="text-slate-500"> · {espaces.map((e) => ESPACE_LABELS[e]).join(" · ")}</span>}
        </p>

        {(warnings.length > 0 || blocker) && (
          <ul
            className="mt-2 max-h-[15vh] space-y-1 overflow-y-auto text-xs sm:max-h-none sm:overflow-visible"
            aria-live="polite"
            aria-label="Avertissements"
          >
            {blocker && (
              <li className="flex items-start gap-1.5 rounded-lg bg-rose-50 px-2 py-1.5 text-rose-800 ring-1 ring-rose-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {blocker}
              </li>
            )}
            {warnings.map((warning) => (
              <li key={warning} className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-amber-900 ring-1 ring-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {warning}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-2.5 flex flex-wrap gap-2">{footer}</div>
      </div>
    </div>
  );
}

function PoleCard({
  tone,
  title,
  count,
  open,
  onToggle,
  children,
}: {
  tone: number;
  title: string;
  count: number;
  open: boolean;
  onToggle: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details
      open={open}
      onToggle={(event) => onToggle((event.currentTarget as HTMLDetailsElement).open)}
      className="group min-w-0 rounded-xl border border-slate-200 bg-white"
    >
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand [&::-webkit-details-marker]:hidden">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${POLE_TONES[tone].dot}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">{title}</span>
        {count > 0 && (
          <span className="rounded-full bg-brand-light px-2 py-0.5 text-[11px] font-semibold text-brand">
            {count} cochée{count > 1 ? "s" : ""}
          </span>
        )}
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 transition group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="space-y-0.5 px-2 pb-2">{children}</div>
    </details>
  );
}

function CasquetteRow({
  id,
  casquette,
  state,
  onTick,
  children,
}: {
  id: string;
  casquette: Casquette;
  state: EditorState;
  onTick: (role: Role, on: boolean) => void;
  children?: ReactNode;
}) {
  const box = casquetteBox(state, casquette.role);
  const reasonId = `${id}-reason`;
  return (
    <label
      htmlFor={id}
      title={box.reason ?? undefined}
      className={`flex min-h-[44px] items-start gap-2.5 rounded-lg px-2 py-2 transition ${
        box.disabled ? "cursor-not-allowed" : "cursor-pointer hover:bg-slate-50"
      }`}
    >
      <input
        id={id}
        type="checkbox"
        checked={box.checked}
        disabled={box.disabled}
        aria-describedby={box.reason ? reasonId : undefined}
        onChange={(event) => onTick(casquette.role, event.target.checked)}
        className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 text-brand focus:ring-brand disabled:opacity-60"
      />
      <span className="min-w-0 text-sm">
        <span className={`font-medium ${box.disabled && !box.checked ? "text-slate-400" : "text-slate-800"}`}>
          {casquette.label}
        </span>
        <span className="block text-xs text-slate-500">{casquette.description}</span>
        <span className="block text-[11px] text-slate-400">
          Espace {ESPACE_LABELS[casquette.espace]} · {ROLE_HOME[casquette.role]}
        </span>
        {box.reason && (
          <span
            id={reasonId}
            className={`mt-0.5 block text-[11px] font-medium ${box.checked ? "text-slate-500" : "text-amber-800"}`}
          >
            {box.reason}
          </span>
        )}
        {children}
      </span>
    </label>
  );
}

/**
 * Picks the client of a portal account: a search on the active clients
 * (an archived or merged one never opens the portal), 20 results at most.
 */
export function ClientPicker({
  id,
  value,
  onChange,
}: {
  id: string;
  value: PickedClient | null;
  onChange: (client: PickedClient | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ id: string; name: string; ice: string | null }[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const listId = useId();

  useEffect(() => {
    if (value) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setFailed(false);
      try {
        const response = await fetch(`/api/admin/users/clients?q=${encodeURIComponent(query.trim())}`, {
          cache: "no-store",
        });
        const data = response.ok ? await response.json() : null;
        if (!cancelled) {
          setResults(Array.isArray(data) ? data : []);
          setFailed(!response.ok);
        }
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, value]);

  if (value) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
        <Building2 className="h-4 w-4 text-brand" aria-hidden="true" />
        <span className="font-medium text-slate-800">{value.name}</span>
        <button
          type="button"
          onClick={() => onChange(null)}
          className="ml-auto inline-flex min-h-[44px] items-center px-2 text-xs font-medium text-brand hover:underline sm:min-h-[32px]"
        >
          Changer
        </button>
      </div>
    );
  }

  return (
    <div>
      <label htmlFor={id} className="sr-only">
        Rechercher un client
      </label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
          aria-hidden="true"
        />
        <input
          id={id}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Rechercher un client (nom ou ICE)…"
          autoComplete="off"
          aria-controls={listId}
          className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2.5 text-sm text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
        />
      </div>
      <div id={listId} className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white" aria-live="polite">
        {failed ? (
          <p className="px-3 py-2 text-xs text-rose-600">La liste des clients n&apos;a pas pu être chargée.</p>
        ) : loading && results.length === 0 ? (
          <p className="px-3 py-2 text-xs text-slate-500">Recherche…</p>
        ) : results.length === 0 ? (
          <p className="px-3 py-2 text-xs text-slate-500">Aucun client actif ne correspond.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {results.map((result) => (
              <li key={result.id}>
                <button
                  type="button"
                  onClick={() => onChange({ id: result.id, name: result.name })}
                  className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50 focus:bg-slate-50 focus:outline-none"
                >
                  <span className="truncate">{result.name}</span>
                  {result.ice && <span className="shrink-0 font-mono text-[11px] text-slate-400">ICE {result.ice}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** The element that scrolls `node` (the editor sits in the page or in a scrolling panel). */
function scrollContainerOf(node: HTMLElement): Element {
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if ((overflowY === "auto" || overflowY === "scroll") && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return document.scrollingElement ?? document.documentElement;
}
