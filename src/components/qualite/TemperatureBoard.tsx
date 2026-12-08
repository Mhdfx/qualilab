"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { History, Thermometer } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { formatDayTime, formatDecimal } from "@/lib/labels";
/**
 * The daily readings board: one card per monitored equipment, quick entry,
 * immediate in/out-of-range verdict. The verdict comes from the server —
 * the same isOutOfRange() that stores it.
 */

export type MonitoredEquipment = {
  id: string;
  name: string;
  location: string | null;
  tempMin: number | null;
  tempMax: number | null;
  lastReading: { value: number; readAt: string; outOfRange: boolean } | null;
};

type Reading = {
  id: string;
  value: number;
  readAt: string;
  outOfRange: boolean;
  note: string | null;
  createdBy: { name: string } | null;
};

export function TemperatureBoard({ equipments }: { equipments: MonitoredEquipment[] }) {
  if (equipments.length === 0) {
    return (
      <Card className="p-10 text-center text-sm text-slate-500">
        Aucun équipement sous surveillance de température — définissez des
        bornes (min/max) sur un équipement dans le registre métrologie.
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {equipments.map((equipment) => (
        <EquipmentTempCard key={equipment.id} equipment={equipment} />
      ))}
    </div>
  );
}

/**
 * Each card says its own refusal under its own field (lot 9): a board-wide
 * message at the top of the page stayed out of sight on a phone, the card
 * typed in being several screens below it.
 */
function EquipmentTempCard({ equipment }: { equipment: MonitoredEquipment }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const errorId = `temperature-error-${equipment.id}`;
  // The refusal renders under the field, possibly below the fold: bring it in.
  useEffect(() => {
    if (error) document.getElementById(errorId)?.scrollIntoView({ block: "nearest" });
  }, [error, errorId]);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [flash, setFlash] = useState<null | { outOfRange: boolean; value: number }>(null);
  // Counts saves, so the open history reloads even for a repeated value.
  const [historyTick, setHistoryTick] = useState(0);

  async function save() {
    if (saving || !value.trim()) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/temperatures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ equipmentId: equipment.id, value, note }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Relevé impossible.");
        return;
      }
      setFlash({ outOfRange: data.outOfRange, value: data.value });
      setHistoryTick((tick) => tick + 1);
      setValue("");
      setNote("");
      router.refresh();
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  const last = flash
    ? { value: flash.value, outOfRange: flash.outOfRange, readAt: new Date().toISOString() }
    : equipment.lastReading;

  return (
    <Card className={`p-4 ${last?.outOfRange ? "border-rose-300" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-slate-800 [overflow-wrap:anywhere]">{equipment.name}</p>
          <p className="mt-0.5 text-sm text-slate-500 [overflow-wrap:anywhere]">
            {equipment.location ?? "Sans emplacement"} · plage [
            {equipment.tempMin === null ? "—" : formatDecimal(equipment.tempMin)} ;{" "}
            {equipment.tempMax === null ? "—" : formatDecimal(equipment.tempMax)}] °C
          </p>
        </div>
        {last ? (
          <div className="shrink-0 text-right">
            <p
              className={`text-2xl font-bold tabular-nums ${
                last.outOfRange ? "text-rose-600" : "text-emerald-700"
              }`}
            >
              {formatDecimal(last.value)} °C
            </p>
            <p className="text-xs text-slate-500">
              {last.outOfRange ? "HORS PLAGE — " : ""}
              {formatDayTime(last.readAt)}
            </p>
          </div>
        ) : (
          <p className="shrink-0 text-sm italic text-slate-400">Aucun relevé</p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="block text-sm">
          <span className="block font-medium text-slate-700">Relevé (°C)</span>
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            inputMode="decimal"
            placeholder="4,2"
            className="input-field mt-1 w-28 px-3 text-sm"
          />
        </label>
        <label className="block min-w-[10rem] flex-1 text-sm">
          <span className="block font-medium text-slate-700">Note</span>
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Facultatif"
            className="input-field mt-1 w-full px-3 text-sm"
          />
        </label>
        <button
          type="button"
          onClick={save}
          disabled={saving || !value.trim()}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
        >
          <Thermometer className="h-4 w-4" aria-hidden="true" />
          {saving ? "…" : "Enregistrer"}
        </button>
        <button
          type="button"
          onClick={() => setShowHistory((current) => !current)}
          aria-pressed={showHistory}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-600 transition hover:border-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <History className="h-4 w-4" aria-hidden="true" />
          Historique
        </button>
      </div>

      {error && (
        <p id={errorId} role="alert" className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      )}

      {showHistory && <ReadingHistory equipmentId={equipment.id} refreshKey={historyTick} />}
    </Card>
  );
}

function ReadingHistory({
  equipmentId,
  refreshKey,
}: {
  equipmentId: string;
  refreshKey?: number;
}) {
  const [readings, setReadings] = useState<Reading[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/temperatures?equipmentId=${equipmentId}`)
      .then((response) => (response.ok ? response.json() : []))
      .then((data) => {
        if (!cancelled) setReadings(data);
      })
      .catch(() => {
        if (!cancelled) setReadings([]);
      });
    return () => {
      cancelled = true;
    };
  }, [equipmentId, refreshKey]);

  if (readings === null) {
    return <p className="mt-3 text-sm text-slate-500">Chargement…</p>;
  }
  if (readings.length === 0) {
    return <p className="mt-3 text-sm text-slate-500">Aucun relevé enregistré.</p>;
  }

  return (
    <ul className="mt-3 max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-white">
      {readings.map((reading) => (
        <li key={reading.id} className="flex items-center justify-between gap-2 px-3.5 py-2 text-sm">
          <span className={`font-semibold tabular-nums ${reading.outOfRange ? "text-rose-600" : "text-slate-700"}`}>
            {formatDecimal(reading.value)} °C{reading.outOfRange ? " — hors plage" : ""}
          </span>
          <span className="text-xs text-slate-500">
            {formatDayTime(reading.readAt)}
            {reading.createdBy && ` · ${reading.createdBy.name}`}
            {reading.note && ` · ${reading.note}`}
          </span>
        </li>
      ))}
    </ul>
  );
}
