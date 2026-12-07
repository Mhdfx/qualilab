"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Camera, ImagePlus, Video, X } from "lucide-react";
import { LIVE_CAMERA } from "@/lib/lab-proposals";

/**
 * The three ways to add a « Photo du prélèvement » (lot 8, B2), as the
 * laboratory's mock-up lays them out: « Appareil photo » (the phone's own
 * camera app — `capture="environment"`, the back camera), « Caméra en
 * direct » (a live preview in the page, `getUserMedia`) and « Joindre
 * photo » (the gallery, several at once). `accept="image/*"`, as the signed
 * protocol's photo: every Android browser then opens its camera the same
 * way; the phone re-encodes to JPEG and the server checks the bytes anyway.
 *
 * « Caméra en direct » needs HTTPS (a secure context) and the switch
 * `LIVE_CAMERA` (lab-proposals.ts, off: production is plain HTTP and its
 * Permissions-Policy forbids the camera). Until then the button shows
 * disabled with the reason.
 */

const subscribeNoop = () => () => {};

/** Whether this page may open the live camera (read after mount: false on the server). */
function useLiveCamera(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => LIVE_CAMERA && window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === "function",
    () => false
  );
}

export const PHOTO_HINT = "Prenez ou joignez une photo du flacon, du produit ou du lieu (JPEG/PNG/WebP).";
const LIVE_CAMERA_UNAVAILABLE = "Disponible après passage du site en HTTPS";

const BUTTON =
  "inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold transition focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:flex-none";
const PRIMARY = "border-brand bg-brand text-white shadow-sm shadow-brand/20 hover:bg-brand/90";
const SECONDARY = "border-slate-200 bg-white text-slate-700 hover:border-brand hover:text-brand";
const DISABLED = "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400";

export function PhotoCaptureButtons({
  idPrefix,
  remaining,
  disabled = false,
  onFiles,
  onBeforeCapture,
}: {
  /** Unique per line: the inputs' ids. */
  idPrefix: string;
  /** Photos the line can still take (6 − taken). */
  remaining: number;
  disabled?: boolean;
  /** The files chosen (never more than `remaining`), in their order. */
  onFiles: (files: File[], refused: number) => void;
  /** Called just before the phone's camera or gallery opens: the form is saved first (the tab may be reloaded). */
  onBeforeCapture?: () => void;
}) {
  const live = useLiveCamera();
  const [cameraOpen, setCameraOpen] = useState(false);
  const full = remaining <= 0;
  const off = disabled || full;

  function take(list: FileList | null, input: HTMLInputElement) {
    const files = list ? Array.from(list) : [];
    // The same file chosen again must fire again.
    input.value = "";
    if (files.length === 0) return;
    onFiles(files.slice(0, Math.max(0, remaining)), Math.max(0, files.length - remaining));
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <label htmlFor={`${idPrefix}-camera`} className={`${BUTTON} ${off ? DISABLED : PRIMARY}`}>
          <Camera className="h-4 w-4" aria-hidden="true" />
          Appareil photo
          <input
            id={`${idPrefix}-camera`}
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            disabled={off}
            onClick={() => onBeforeCapture?.()}
            onChange={(e) => take(e.currentTarget.files, e.currentTarget)}
          />
        </label>
        <button
          type="button"
          className={`${BUTTON} ${off || !live ? DISABLED : SECONDARY}`}
          disabled={off || !live}
          aria-describedby={live ? undefined : `${idPrefix}-live-hint`}
          onClick={() => {
            onBeforeCapture?.();
            setCameraOpen(true);
          }}
        >
          <Video className="h-4 w-4" aria-hidden="true" />
          Caméra en direct
        </button>
        <label htmlFor={`${idPrefix}-gallery`} className={`${BUTTON} ${off ? DISABLED : SECONDARY}`}>
          <ImagePlus className="h-4 w-4" aria-hidden="true" />
          Joindre photo
          <input
            id={`${idPrefix}-gallery`}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            disabled={off}
            onClick={() => onBeforeCapture?.()}
            onChange={(e) => take(e.currentTarget.files, e.currentTarget)}
          />
        </label>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {full ? "Le maximum de photos est atteint pour cet échantillon." : PHOTO_HINT}
      </p>
      {!live && (
        <p id={`${idPrefix}-live-hint`} className="mt-0.5 text-xs text-slate-400">
          Caméra en direct — {LIVE_CAMERA_UNAVAILABLE}.
        </p>
      )}
      {cameraOpen && (
        <LiveCameraDialog
          onClose={() => setCameraOpen(false)}
          onShot={(file) => {
            setCameraOpen(false);
            onFiles([file], 0);
          }}
        />
      )}
    </div>
  );
}

/**
 * The live camera in a modal dialog: the back camera's preview, « Prendre
 * la photo », « Fermer ». The stream stops whenever the dialog closes.
 */
function LiveCameraDialog({ onClose, onShot }: { onClose: () => void; onShot: (file: File) => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    let stream: MediaStream | null = null;
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false })
      .then((media) => {
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = media;
        const video = videoRef.current;
        if (video) {
          video.srcObject = media;
          void video.play().then(() => setReady(true)).catch(() => setReady(true));
        }
      })
      .catch(() => setError("La caméra n'a pas pu s'ouvrir : autorisez-la dans le navigateur, ou utilisez « Appareil photo »."));
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
      if (dialog?.open) dialog.close();
    };
  }, []);

  function shoot() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (blob) onShot(new File([blob], "camera.jpg", { type: "image/jpeg" }));
        else setError("La photo n'a pas pu être prise. Réessayez.");
      },
      "image/jpeg",
      0.92
    );
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="live-camera-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-full max-w-lg rounded-2xl bg-white p-0 shadow-xl backdrop:bg-slate-900/60"
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <h2 id="live-camera-title" className="text-base font-semibold text-slate-900">Caméra en direct</h2>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-11 w-11 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <X className="h-5 w-5" aria-hidden="true" />
          <span className="sr-only">Fermer</span>
        </button>
      </div>
      <div className="p-4">
        {error ? (
          <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 ring-1 ring-red-100">{error}</p>
        ) : (
          <video ref={videoRef} playsInline muted className="aspect-[3/4] w-full rounded-xl bg-slate-900 object-cover" />
        )}
        <button
          type="button"
          onClick={shoot}
          disabled={!ready || Boolean(error)}
          className={`${BUTTON} ${!ready || error ? DISABLED : PRIMARY} mt-3 w-full`}
        >
          <Camera className="h-4 w-4" aria-hidden="true" />
          Prendre la photo
        </button>
      </div>
    </dialog>
  );
}
