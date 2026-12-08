"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ClipboardList,
  History,
  PackagePlus,
  Pencil,
  Scale,
  SquarePen,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import {
  CORRECTION_REASON_MIN,
  EXPIRY_STATE_LABELS,
  LARGE_ENTRY_AMOUNT,
  entryAmount,
  stockTotals,
  type ItemExpiry,
  type MovementType,
} from "@/lib/stock";
import { StockValueNotice } from "./StockValueNotice";
import { formatCurrency, formatDecimal } from "@/lib/labels";
import { formatDateOnly, parseIsoDay } from "@/lib/date-only";
import { MOVEMENT_TYPE_LABELS } from "@/lib/stock-journal";

/**
 * The stock screen: articles, their levels, and the movements that are the
 * only way a level changes — so the history always explains the number.
 * Lot 3D (RETOUR-LABO-28-10.md M1, M4, M5): the place of each article, the
 * movement's day and the level after it, an entry's unit price HT, the
 * expiry of the units presumed on the shelf, the last price and the
 * stock's value; the history pages through every movement. Lot 8: the
 * value « dont périmés » (A4) and « Valeur à vérifier » (A2), the
 * confirmation of an unusual entry amount (A2), and « Corriger » on an
 * entry of the history (A3) — offered to the administrator only, as its
 * route (`canCorrect`).
 */

export type StockItemRow = {
  id: string;
  name: string;
  category: string | null;
  unit: string;
  location: string | null;
  quantity: number;
  minQuantity: number;
  low: boolean;
  archived: boolean;
  expiry: ItemExpiry | null;
  lastUnitPrice: number | null;
  value: number | null;
  /** Lot 8 (A4) — of `value`, the expired lots (FIFO); null without a price. */
  expiredValue: number | null;
};

type Movement = {
  id: string;
  type: MovementType;
  quantity: number;
  lot: string | null;
  expiryDate: string | null;
  note: string | null;
  day: string;
  levelBefore: number | null;
  levelAfter: number | null;
  unitPriceHT: number | null;
  orderReference: string | null;
  createdBy: { name: string } | null;
};

const inputClass = "input-field px-3 text-sm" as const;
/** A number typed in a field (« 12,5 »), or null when it does not read as one. */
const typedNumber = (value: string): number | null => {
  const parsed = value.trim() === "" ? Number.NaN : Number(value.replace(",", ".").replace(/\s/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
};
const day = (iso: string) => formatDateOnly(parseIsoDay(iso.slice(0, 10)) ?? new Date(iso));

export function StockManager({
  initialItems,
  locations,
  today,
  expiryWarningDays,
  canCorrect,
}: {
  initialItems: StockItemRow[];
  /** The places already used: the suggestions of « Lieu de stockage ». */
  locations: string[];
  /** The lab's today « AAAA-MM-JJ »: a movement's default day and its latest. */
  today: string;
  expiryWarningDays: number;
  /** Lot 8 (A3) — « Corriger l'entrée » is the administrator's (`PATCH /api/stock/movements/[id]`). */
  canCorrect: boolean;
}) {
  const [items, setItems] = useState(initialItems);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    const response = await fetch("/api/stock/items");
    if (response.ok) setItems(await response.json());
  }, []);

  const totals = stockTotals(items);
  const expiring = items.filter((item) => item.expiry).length;

  return (
    <div>
      <datalist id="stock-locations">
        {locations.map((location) => (
          <option key={location} value={location} />
        ))}
      </datalist>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {items.length} article{items.length > 1 ? "s" : ""} · {items.filter((item) => item.low).length} sous le seuil ·{" "}
          {expiring} à surveiller (péremption, {expiryWarningDays} j) · valeur{" "}
          <span className="font-semibold text-slate-700">{formatCurrency(totals.value)}</span> HT
          {totals.unpriced > 0 && ` (${totals.unpriced} sans prix)`}
          {totals.expired > 0 && (
            <span className="text-rose-700"> · dont périmés : {formatCurrency(totals.expired)}</span>
          )}
        </p>
        <button
          type="button"
          onClick={() => setCreating((current) => !current)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 sm:min-h-[42px]"
        >
          <PackagePlus className="h-4 w-4" aria-hidden="true" />
          {creating ? "Fermer" : "Nouvel article"}
        </button>
      </div>

      <StockValueNotice outliers={totals.outliers} canCorrect={canCorrect} />

      {creating && (
        <ItemForm
          onDone={() => {
            setCreating(false);
            reload();
          }}
          onError={setError}
        />
      )}

      {error && (
        <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}

      {items.length === 0 ? (
        <Card className="p-10 text-center text-sm text-slate-500">
          Aucun article — créez le premier, ou importez votre fiche de stock (Import des listes).
        </Card>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.id}>
              <ItemRow item={item} today={today} canCorrect={canCorrect} onChanged={reload} onError={setError} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ItemForm({
  item,
  onDone,
  onError,
}: {
  item?: StockItemRow;
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [category, setCategory] = useState(item?.category ?? "");
  const [unit, setUnit] = useState(item?.unit ?? "");
  const [location, setLocation] = useState(item?.location ?? "");
  const [minQuantity, setMinQuantity] = useState(
    item && item.minQuantity > 0 ? String(item.minQuantity) : ""
  );
  const [saving, setSaving] = useState(false);

  async function save() {
    if (saving) return;
    setSaving(true);
    onError("");
    try {
      const response = await fetch(
        item ? `/api/stock/items/${item.id}` : "/api/stock/items",
        {
          method: item ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, category, unit, minQuantity, location }),
        }
      );
      const data = await response.json();
      if (!response.ok) {
        onError(data.error ?? "Enregistrement impossible.");
        return;
      }
      onDone();
    } catch {
      onError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="mb-4 border-l-4 border-brand p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Article</span>
          <input value={name} onChange={(e) => setName(e.target.value)} className={`mt-1 ${inputClass}`} placeholder="Gélose PCA" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Catégorie</span>
          <input value={category} onChange={(e) => setCategory(e.target.value)} className={`mt-1 ${inputClass}`} placeholder="Milieux de culture" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Unité</span>
          <input value={unit} onChange={(e) => setUnit(e.target.value)} className={`mt-1 ${inputClass}`} placeholder="boîte" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Seuil d&apos;alerte</span>
          <input value={minQuantity} onChange={(e) => setMinQuantity(e.target.value)} inputMode="decimal" className={`mt-1 ${inputClass}`} placeholder="Vide = aucun" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Lieu de stockage</span>
          <input value={location} onChange={(e) => setLocation(e.target.value)} list="stock-locations" className={`mt-1 ${inputClass}`} placeholder="Réfrigérateur 2" />
        </label>
      </div>
      <button
        type="button"
        onClick={save}
        disabled={saving}
        className="mt-3 inline-flex min-h-[44px] items-center rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark disabled:opacity-50 sm:min-h-[40px]"
      >
        {saving ? "Enregistrement…" : item ? "Enregistrer" : "Créer l'article"}
      </button>
    </Card>
  );
}

function ItemRow({
  item,
  today,
  canCorrect,
  onChanged,
  onError,
}: {
  item: StockItemRow;
  today: string;
  canCorrect: boolean;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [panel, setPanel] = useState<"none" | "move" | "edit" | "history">("none");
  const expired = item.expiry?.state === "PERIME";

  return (
    <Card className={`p-4 ${expired ? "border-rose-300 bg-rose-50/30" : item.low || item.expiry ? "border-amber-300 bg-amber-50/40" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-medium text-slate-800">
            {item.name}
            {item.low && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                sous le seuil
              </span>
            )}
            {item.expiry && (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${
                  expired ? "bg-rose-100 text-rose-800 ring-rose-200" : "bg-amber-100 text-amber-800 ring-amber-200"
                }`}
              >
                {EXPIRY_STATE_LABELS[item.expiry.state].toLowerCase()} · {day(item.expiry.expiryDay)}
                {item.expiry.lot ? ` · lot ${item.expiry.lot}` : ""}
              </span>
            )}
          </p>
          <p className="mt-0.5 text-sm text-slate-500">
            {item.category ?? "Sans catégorie"} · seuil{" "}
            {item.minQuantity > 0 ? `${item.minQuantity} ${item.unit}` : "aucun"}
            {item.location && ` · ${item.location}`}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            {item.lastUnitPrice !== null
              ? `Dernier prix ${formatCurrency(item.lastUnitPrice)} HT / ${item.unit} · valeur ${formatCurrency(item.value ?? 0)} HT`
              : "Aucun prix d'achat enregistré"}
            {item.expiredValue !== null && item.expiredValue > 0 && (
              <span className="text-rose-700"> · dont périmés : {formatCurrency(item.expiredValue)}</span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-2 text-lg font-bold tabular-nums text-slate-900">
            {item.quantity}
            <span className="ml-1 text-sm font-medium text-slate-500">{item.unit}</span>
          </p>
          <RowButton
            icon={ClipboardList}
            label="Mouvement"
            active={panel === "move"}
            onClick={() => setPanel(panel === "move" ? "none" : "move")}
          />
          <RowButton
            icon={History}
            label="Historique"
            active={panel === "history"}
            onClick={() => setPanel(panel === "history" ? "none" : "history")}
          />
          <RowButton
            icon={Pencil}
            label="Modifier"
            active={panel === "edit"}
            onClick={() => setPanel(panel === "edit" ? "none" : "edit")}
          />
        </div>
      </div>

      {panel === "move" && (
        <MovementForm
          item={item}
          today={today}
          onDone={() => {
            setPanel("none");
            onChanged();
          }}
          onError={onError}
        />
      )}
      {panel === "edit" && (
        <div className="mt-3">
          <ItemForm
            item={item}
            onDone={() => {
              setPanel("none");
              onChanged();
            }}
            onError={onError}
          />
        </div>
      )}
      {panel === "history" && <MovementHistory item={item} canCorrect={canCorrect} onChanged={onChanged} />}
    </Card>
  );
}

function RowButton({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: typeof Pencil;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:min-h-[38px] ${
        active
          ? "border-brand bg-brand/5 text-brand"
          : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
      }`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </button>
  );
}

function MovementForm({
  item,
  today,
  onDone,
  onError,
}: {
  item: StockItemRow;
  today: string;
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const [type, setType] = useState<MovementType>("ENTREE");
  const [movementDate, setMovementDate] = useState(today);
  const [quantity, setQuantity] = useState("");
  const [unitPriceHT, setUnitPriceHT] = useState("");
  const [lot, setLot] = useState("");
  const [orderReference, setOrderReference] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  // Lot 8 (A2): an unusual entry amount is confirmed — above 100 000 DH as typed,
  // or when the server finds it 20 times the article's previous entry.
  const [confirmed, setConfirmed] = useState(false);
  const [serverAsks, setServerAsks] = useState("");
  const typedQuantity = typedNumber(quantity);
  const typedPrice = typedNumber(unitPriceHT);
  const amount = type === "ENTREE" && typedQuantity !== null && typedPrice !== null ? entryAmount(typedQuantity, typedPrice) : null;
  const askConfirm = type === "ENTREE" && ((amount !== null && amount > LARGE_ENTRY_AMOUNT) || serverAsks !== "");
  // A changed figure is a new amount: confirmed again.
  const reset = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setConfirmed(false);
    setServerAsks("");
  };

  async function save() {
    if (saving || (askConfirm && !confirmed)) return;
    setSaving(true);
    onError("");
    try {
      const response = await fetch("/api/stock/movements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemId: item.id,
          type,
          movementDate,
          quantity,
          unitPriceHT: type === "ENTREE" ? unitPriceHT : "",
          orderReference: type === "ENTREE" ? orderReference : "",
          lot,
          expiryDate,
          note,
          confirmLargeAmount: askConfirm && confirmed,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.needsConfirmation) {
          setServerAsks(data.error ?? "Montant inhabituel : confirmez-le.");
          setConfirmed(false);
          return;
        }
        onError(data.error ?? "Mouvement impossible.");
        return;
      }
      onDone();
    } catch {
      onError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  const typeIcons: Record<MovementType, typeof Scale> = {
    ENTREE: ArrowDownToLine,
    SORTIE: ArrowUpFromLine,
    AJUSTEMENT: Scale,
  };

  return (
    <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Type</span>
          <select
            value={type}
            onChange={(e) => reset(setType)(e.target.value as MovementType)}
            className={`mt-1 ${inputClass} bg-white`}
          >
            {(Object.keys(MOVEMENT_TYPE_LABELS) as MovementType[]).map((key) => (
              <option key={key} value={key}>
                {MOVEMENT_TYPE_LABELS[key]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Date du mouvement</span>
          <input type="date" value={movementDate} max={today} onChange={(e) => setMovementDate(e.target.value)} className={`mt-1 ${inputClass}`} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">
            {type === "AJUSTEMENT" ? "Quantité comptée" : "Quantité"} ({item.unit})
          </span>
          <input value={quantity} onChange={(e) => reset(setQuantity)(e.target.value)} inputMode="decimal" className={`mt-1 ${inputClass}`} placeholder="0" />
        </label>
        {type === "ENTREE" && (
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Prix unitaire HT (facultatif)</span>
            <input value={unitPriceHT} onChange={(e) => reset(setUnitPriceHT)(e.target.value)} inputMode="decimal" className={`mt-1 ${inputClass}`} placeholder={item.lastUnitPrice !== null ? formatDecimal(item.lastUnitPrice, 2) : "DH"} />
          </label>
        )}
        {type === "ENTREE" && (
          <label className="block text-sm">
            <span className="font-medium text-slate-700">Bon de commande (facultatif)</span>
            <input value={orderReference} onChange={(e) => setOrderReference(e.target.value)} maxLength={64} className={`mt-1 ${inputClass}`} placeholder="12/26" />
          </label>
        )}
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Lot (facultatif)</span>
          <input value={lot} onChange={(e) => setLot(e.target.value)} className={`mt-1 ${inputClass}`} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Péremption (facultatif)</span>
          <input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className={`mt-1 ${inputClass}`} />
        </label>
        <label className="block text-sm sm:col-span-2">
          <span className="font-medium text-slate-700">Note</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} className={`mt-1 ${inputClass}`} placeholder="Facultatif" />
        </label>
      </div>
      {askConfirm && (
        <LargeAmountConfirm
          id={`confirm-${item.id}`}
          message={
            serverAsks ||
            `Montant de l'entrée : ${formatCurrency(amount ?? 0)} HT, plus de 100 000 DH. Vérifiez l'unité et le prix (prix d'un carton ou d'une pièce ?).`
          }
          checked={confirmed}
          onChange={setConfirmed}
        />
      )}
      <button
        type="button"
        onClick={save}
        disabled={saving || (askConfirm && !confirmed)}
        className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark disabled:opacity-50 sm:min-h-[40px]"
      >
        {(() => {
          const Icon = typeIcons[type];
          return <Icon className="h-4 w-4" aria-hidden="true" />;
        })()}
        {saving ? "Enregistrement…" : "Enregistrer le mouvement"}
      </button>
    </div>
  );
}

/** Lot 8 (A2) — « Je confirme ce montant »: the figures, what to check, the box to tick. */
function LargeAmountConfirm({
  id,
  message,
  checked,
  onChange,
}: {
  id: string;
  message: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
      <p id={`${id}-message`} role="status">
        {message}
      </p>
      <label htmlFor={id} className="mt-1 flex min-h-[44px] cursor-pointer items-center gap-2.5 font-medium">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby={`${id}-message`}
          className="h-5 w-5 rounded border-amber-400 text-brand focus:ring-brand"
        />
        Je confirme ce montant
      </label>
    </div>
  );
}

function MovementHistory({ item, canCorrect, onChanged }: { item: StockItemRow; canCorrect: boolean; onChanged: () => void }) {
  const itemId = item.id;
  const unit = item.unit;
  const [movements, setMovements] = useState<Movement[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [correcting, setCorrecting] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/stock/movements?itemId=${encodeURIComponent(itemId)}&paged=1`)
      .then((response) => (response.ok ? response.json() : { items: [], nextCursor: null }))
      .then((data) => {
        if (cancelled) return;
        setMovements(data.items);
        setNextCursor(data.nextCursor);
      })
      .catch(() => {
        if (!cancelled) setMovements([]);
      });
    return () => {
      cancelled = true;
    };
  }, [itemId, version]);

  async function more() {
    if (!nextCursor || loading) return;
    setLoading(true);
    try {
      const response = await fetch(`/api/stock/movements?itemId=${encodeURIComponent(itemId)}&paged=1&cursor=${encodeURIComponent(nextCursor)}`);
      if (response.ok) {
        const data = await response.json();
        setMovements((current) => [...(current ?? []), ...data.items]);
        setNextCursor(data.nextCursor);
      }
    } finally {
      setLoading(false);
    }
  }

  if (movements === null) {
    return <p className="mt-3 text-sm text-slate-500">Chargement de l&apos;historique…</p>;
  }
  if (movements.length === 0) {
    return <p className="mt-3 text-sm text-slate-500">Aucun mouvement enregistré.</p>;
  }

  return (
    <div className="mt-3">
      {done && (
        <p role="status" className="mb-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {done}
        </p>
      )}
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {movements.map((movement) => (
          <li key={movement.id} className="px-3.5 py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`font-medium ${
                  movement.type === "ENTREE"
                    ? "text-emerald-700"
                    : movement.type === "SORTIE"
                      ? "text-rose-700"
                      : "text-slate-700"
                }`}
              >
                {MOVEMENT_TYPE_LABELS[movement.type]} · {movement.quantity}
                {movement.levelAfter !== null && (
                  <span className="font-normal text-slate-500"> → stock {movement.levelAfter} {unit}</span>
                )}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500">
                  {day(movement.day)}
                  {movement.orderReference && ` · BC ${movement.orderReference}`}
                  {movement.lot && ` · lot ${movement.lot}`}
                  {movement.expiryDate && ` · péremption ${day(movement.expiryDate)}`}
                  {movement.unitPriceHT !== null && ` · ${formatCurrency(movement.unitPriceHT)} HT / ${unit}`}
                  {movement.createdBy && ` · ${movement.createdBy.name}`}
                  {movement.note && ` · ${movement.note}`}
                </span>
                {canCorrect && movement.type === "ENTREE" && (
                  <button
                    type="button"
                    onClick={() => {
                      setDone("");
                      setCorrecting(correcting === movement.id ? null : movement.id);
                    }}
                    aria-expanded={correcting === movement.id}
                    aria-controls={`correction-${movement.id}`}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:min-h-[32px] ${
                      correcting === movement.id
                        ? "border-brand bg-brand/5 text-brand"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                    }`}
                  >
                    <SquarePen className="h-3.5 w-3.5" aria-hidden="true" />
                    Corriger
                  </button>
                )}
              </span>
            </div>
            {correcting === movement.id && (
              <CorrectionForm
                id={`correction-${movement.id}`}
                movement={movement}
                item={item}
                onCancel={() => setCorrecting(null)}
                onDone={(summary) => {
                  setCorrecting(null);
                  setDone(summary);
                  setVersion((current) => current + 1);
                  onChanged();
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {nextCursor && (
        <button
          type="button"
          onClick={more}
          disabled={loading}
          className="mt-2 inline-flex min-h-[44px] items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50 sm:min-h-[36px]"
        >
          {loading ? "Chargement…" : "Mouvements plus anciens"}
        </button>
      )}
    </div>
  );
}

/**
 * Lot 8 (A3) — « Corriger l'entrée »: price, quantity, lot, expiry, and
 * optionally the article's new unit, with a reason; the effect is shown
 * before saving (the entry's amount, the article's level, the unit). The
 * server replays the levels of the later movements and journals it.
 */
function CorrectionForm({
  id,
  movement,
  item,
  onCancel,
  onDone,
}: {
  id: string;
  movement: Movement;
  item: StockItemRow;
  onCancel: () => void;
  onDone: (summary: string) => void;
}) {
  const [unitPriceHT, setUnitPriceHT] = useState(movement.unitPriceHT !== null ? String(movement.unitPriceHT) : "");
  const [quantity, setQuantity] = useState(String(movement.quantity));
  const [lot, setLot] = useState(movement.lot ?? "");
  const [expiryDate, setExpiryDate] = useState(movement.expiryDate ? movement.expiryDate.slice(0, 10) : "");
  const [unit, setUnit] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [serverAsks, setServerAsks] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const newQuantity = typedNumber(quantity);
  const newPrice = unitPriceHT.trim() === "" ? null : typedNumber(unitPriceHT);
  const priceReadable = unitPriceHT.trim() === "" || newPrice !== null;
  const before = entryAmount(movement.quantity, movement.unitPriceHT);
  const after = newQuantity !== null && newQuantity > 0 && priceReadable ? entryAmount(newQuantity, newPrice) : null;
  const newUnit = unit.trim() && unit.trim() !== item.unit ? unit.trim() : null;
  const quantityChanged = newQuantity !== null && Math.round(newQuantity * 100) !== Math.round(movement.quantity * 100);
  const amountChanged = quantityChanged || (priceReadable && newPrice !== movement.unitPriceHT);
  const askConfirm = (amountChanged && after !== null && after > LARGE_ENTRY_AMOUNT) || serverAsks !== "";
  const reasonOk = reason.trim().length >= CORRECTION_REASON_MIN;
  // The article's level, as the server will move it (a later inventory adjustment would fix it again).
  const levelAfter = newQuantity !== null ? Math.round((item.quantity + newQuantity - movement.quantity) * 100) / 100 : null;
  const reset = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setConfirmed(false);
    setServerAsks("");
  };

  async function save() {
    if (saving || !reasonOk || (askConfirm && !confirmed)) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/stock/movements/${encodeURIComponent(movement.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          unitPriceHT,
          quantity,
          lot,
          expiryDate,
          ...(newUnit ? { unit: newUnit } : {}),
          reason,
          confirmLargeAmount: askConfirm && confirmed,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.needsConfirmation) {
          setServerAsks(data.error ?? "Montant inhabituel : confirmez-le.");
          setConfirmed(false);
          return;
        }
        setError(data.error ?? "Correction impossible.");
        return;
      }
      onDone(
        `Entrée corrigée (${(data.changes as string[]).join(", ")}) — stock de l'article : ${data.item.quantity} ${data.item.unit}.` +
          (data.relevelled > 0 ? ` Niveaux de ${data.relevelled} mouvement${data.relevelled > 1 ? "s" : ""} suivant${data.relevelled > 1 ? "s" : ""} recalculés.` : "")
      );
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div id={id} className="mt-2 rounded-xl border border-brand/30 bg-slate-50/80 p-3.5">
      <p className="text-sm font-semibold text-slate-800">Corriger l&apos;entrée du {day(movement.day)}</p>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Prix unitaire HT</span>
          <input value={unitPriceHT} onChange={(e) => reset(setUnitPriceHT)(e.target.value)} inputMode="decimal" className={`mt-1 ${inputClass}`} placeholder="Vide = sans prix" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Quantité</span>
          <input value={quantity} onChange={(e) => reset(setQuantity)(e.target.value)} inputMode="decimal" className={`mt-1 ${inputClass}`} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Nouvelle unité de l&apos;article (facultatif)</span>
          <input value={unit} onChange={(e) => setUnit(e.target.value)} maxLength={191} className={`mt-1 ${inputClass}`} placeholder={item.unit} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Lot</span>
          <input value={lot} onChange={(e) => setLot(e.target.value)} maxLength={191} className={`mt-1 ${inputClass}`} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Péremption</span>
          <input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className={`mt-1 ${inputClass}`} />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-slate-700">Motif (obligatoire)</span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={1000}
            required
            aria-invalid={reason !== "" && !reasonOk}
            className={`mt-1 ${inputClass}`}
            placeholder="Ex. : 2500 pièces = 2 cartons de 1250"
          />
        </label>
      </div>

      <div className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600" aria-live="polite">
        <p className="font-semibold text-slate-700">Effet de la correction</p>
        <ul className="mt-1 space-y-0.5">
          <li>
            Montant HT de l&apos;entrée : {before !== null ? formatCurrency(before) : "sans prix"} →{" "}
            <span className="font-semibold text-slate-800">
              {!priceReadable || newQuantity === null || newQuantity <= 0 ? "à vérifier" : after !== null ? formatCurrency(after) : "sans prix"}
            </span>
          </li>
          {quantityChanged && levelAfter !== null && (
            <li>
              Stock de l&apos;article : {item.quantity} → <span className="font-semibold text-slate-800">{levelAfter}</span> {newUnit ?? item.unit}{" "}
              (les niveaux des mouvements suivants sont recalculés ; un ajustement d&apos;inventaire postérieur fixe à nouveau le niveau)
            </li>
          )}
          {newUnit && (
            <li>
              Unité de l&apos;article : « {item.unit} » → <span className="font-semibold text-slate-800">« {newUnit} »</span> (les quantités des autres
              mouvements ne sont pas converties)
            </li>
          )}
        </ul>
      </div>

      {askConfirm && (
        <LargeAmountConfirm
          id={`${id}-confirm`}
          message={
            serverAsks ||
            `Montant de l'entrée : ${formatCurrency(after ?? 0)} HT, plus de 100 000 DH. Vérifiez l'unité et le prix (prix d'un carton ou d'une pièce ?).`
          }
          checked={confirmed}
          onChange={setConfirmed}
        />
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={save}
          disabled={saving || !reasonOk || (askConfirm && !confirmed)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50 sm:min-h-[40px]"
        >
          {saving ? "Enregistrement…" : "Enregistrer la correction"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-600 transition hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:min-h-[40px]"
        >
          Annuler
        </button>
      </div>
      {!reasonOk && <p className="mt-2 text-xs text-slate-500">Le motif est obligatoire ({CORRECTION_REASON_MIN} caractères au moins).</p>}
    </div>
  );
}
