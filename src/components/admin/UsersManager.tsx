"use client";

import { useEffect, useRef, useState } from "react";
import Link from "@/components/ui/AppLink";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Ban,
  Building2,
  Check,
  ChevronRight,
  FilePenLine,
  House,
  KeyRound,
  Plus,
  RotateCcw,
  ShieldCheck,
  UserCog,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { roleFunction } from "@/lib/roles";
import { PRIVILEGES, isPrivilege } from "@/lib/privileges";
import { viewHref } from "@/lib/dashboard-view";
import { DOCUMENT_NAME_MAX, defaultDocumentName, userDocumentName } from "@/lib/document-name";
import {
  ClientPicker,
  HabilitationsEditor,
  POLE_TONES,
  PRIVILEGE_ICONS,
  type PickedClient,
} from "./HabilitationsEditor";
import {
  EMPTY_EDITOR_STATE,
  PRIVILEGE_SHORT,
  casquetteChips,
  editorChanged,
  initialEditorState,
  isPortalAccount,
  payloadOf,
  saveBlocker,
  type EditorState,
} from "./habilitations-editor-logic";
import { disableConfirmation, elevatedRoleWarning } from "@/lib/account-confirmations";
import { USER_NAME_MAX_LENGTH } from "@/lib/portal-access";
import { InlineAlert } from "@/components/ui/InlineAlert";

/** The client of a « Client (portail) » account (PORTAIL.md §1). */
export type UserClient = {
  id: string;
  name: string;
  archived: boolean;
  mergedIntoId: string | null;
};

export type UserRow = {
  id: string;
  name: string;
  username: string | null;
  role: string | null;
  banned: boolean | null;
  /** « Dénomination sur les documents » (lot 1b); null = the default from the name. */
  documentName?: string | null;
  /**
   * « Mot de passe à changer » (Q81, RETOUR-LABO-19-10.md H1): created or
   * reset here, and the person has not chosen their own password yet.
   */
  mustChangePassword?: boolean;
  /** Optional: read from GET /api/admin/users when the page does not pass it. */
  clientId?: string | null;
  client?: UserClient | null;
  /**
   * Lot 9 (ROLES-MULTI-CASQUETTES.md §5): the casquettes in pôle order, the
   * effective privileges and the chosen accueil (null = the principal's).
   * An older caller without them shows the role alone.
   */
  roles?: string[];
  privileges?: string[];
  homeRole?: string | null;
  /**
   * Lot 9 (§1.6): casquettes written for another role than today's — the
   * previous version (a rollback) changed the role since. The account works
   * with that role's legacy accesses until its habilitations are saved again.
   */
  stale?: boolean;
};

/**
 * The portal clients of the accounts, by user id. /admin/utilisateurs selects
 * them with the users; a caller that does not (no `client` key on its rows)
 * gets them from GET /api/admin/users, read again whenever the list changes
 * (after a creation or a role change, `router.refresh()`).
 */
function useAccountClients(users: UserRow[]): Record<string, UserClient | null> {
  const [clients, setClients] = useState<Record<string, UserClient | null>>({});
  const signature = users.map((user) => `${user.id}:${user.role}`).join("|");
  const provided = users.every((user) => user.client !== undefined);

  useEffect(() => {
    if (provided) return;
    let cancelled = false;
    fetch("/api/admin/users", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((rows: UserRow[] | null) => {
        if (cancelled || !Array.isArray(rows)) return;
        setClients(Object.fromEntries(rows.map((row) => [row.id, row.client ?? null])));
      })
      .catch(() => {
        // The list still works without the client names.
      });
    return () => {
      cancelled = true;
    };
  }, [signature, provided]);

  return clients;
}

/**
 * The laboratory's accounts.
 *
 * The admin provisions everyone — there is no self-service sign-up. Disabling
 * an account also revokes its sessions, so a departure is effective at once.
 * A technician leaving the bench (disabled, or the Technicien casquette
 * removed) with samples still taken is not refused: the answer's `warning`
 * says how many, and is shown until the next action (prise en charge libre,
 * PROGRAMME.md §10).
 *
 * Lot 9 (ROLES-MULTI-CASQUETTES.md §5): one person = one account. Each row
 * shows the account's casquettes (the pôle's colour, the one it lands on
 * first with the home icon) and its privileges; « Modifier les
 * habilitations » opens the editor under the row. One's own row is never
 * edited there (the server refuses it too).
 *
 * « Dénomination sur les documents » (lot 1b, RETOUR-LABO-16-10.md D5, D6):
 * how the report and the protocol name a préleveur — « Technicien de
 * QUALILAB 'I.NOM' » by default, computed from the name; typed here when
 * the default does not fit. The one thing the administrator may change on
 * their own account.
 *
 * « Mot de passe à changer » (Q81): a created account, or a reset password,
 * must be replaced by the person's own at the next sign-in — the badge stays
 * on the row until then.
 */
export function UsersManager({
  users,
  selfId,
}: {
  users: UserRow[];
  selfId: string;
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // A refusal of the creation (shown above the list, beside its form) or of
  // one account's action (`rowId`: shown in that account's row, where the
  // form that was sent is — lot 9: the list holds 200 accounts and a message
  // above it was off-screen).
  const [error, setErrorState] = useState<{ message: string; rowId: string | null }>({ message: "", rowId: null });
  const setError = (message: string, rowId: string | null = null) => setErrorState({ message, rowId });
  // The account just saved, with a warning that rides along (samples still
  // taken at the bench, a homonym at creation).
  const [notice, setNotice] = useState<{ name: string; message: string; bench: boolean } | null>(null);
  const [resetFor, setResetFor] = useState<string | null>(null);
  // The portal account whose client is being changed.
  const [clientFor, setClientFor] = useState<string | null>(null);
  // The account whose denomination on the documents is being typed.
  const [documentNameFor, setDocumentNameFor] = useState<string | null>(null);
  // The account whose habilitations are being edited.
  const [editFor, setEditFor] = useState<string | null>(null);
  const accountClients = useAccountClients(users);
  const activeNames = users.filter((user) => !user.banned).map((user) => user.name.trim().toLowerCase());

  function showWarning(id: string | null, data: { warning?: unknown; name?: unknown }, bench: boolean) {
    if (typeof data.warning !== "string" || !data.warning) return;
    const name = typeof data.name === "string" ? data.name : (users.find((user) => user.id === id)?.name ?? "");
    setNotice({ name, message: data.warning, bench });
  }

  async function patch(id: string, body: Record<string, unknown>, tag: string) {
    if (busy) return;
    setBusy(tag);
    setError("", id);
    setNotice(null);
    try {
      const response = await fetch(`/api/admin/users/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Action impossible.", id);
        return false;
      }
      // Saved — but the account still holds samples at the bench.
      showWarning(id, data, true);
      router.refresh();
      return true;
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.", id);
      return false;
    } finally {
      setBusy(null);
    }
  }

  /**
   * « Désactiver » closes the person's sessions at once: asked first, with
   * the account named (lot 9). « Réactiver » gives access back: not asked.
   */
  function toggleBan(user: UserRow) {
    if (!user.banned && !window.confirm(disableConfirmation(user))) return;
    void patch(user.id, { banned: !user.banned }, `ban-${user.id}`);
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">
          {users.length} compte{users.length > 1 ? "s" : ""} · un compte par personne, créé ici, jamais en
          libre-service.
        </p>
        <button
          type="button"
          aria-expanded={creating}
          onClick={() => setCreating((v) => !v)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 lg:min-h-[40px]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Nouveau compte
        </button>
      </div>

      {error.message && error.rowId === null && (
        <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error.message}
        </p>
      )}

      {/* Always in the page, so the warning is announced when it appears. */}
      <div role="status">
        {notice && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p>
                {notice.name && <b>{notice.name} — </b>}
                {notice.message}
              </p>
              {notice.bench && (
                <Link
                  href={viewHref("/technicien", null, "analyses")}
                  className="mt-1 inline-flex items-center gap-1 font-semibold text-amber-900 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  Ouvrir la paillasse
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              )}
            </div>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Masquer l'avertissement"
              className="-m-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-amber-800 transition hover:bg-amber-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 sm:h-8 sm:w-8"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {creating && (
        <CreateUserForm
          activeNames={activeNames}
          onDone={(data) => {
            setCreating(false);
            showWarning(null, data, false);
            router.refresh();
          }}
          onCancel={() => setCreating(false)}
          onError={(message) => setError(message)}
        />
      )}

      {/* No overflow clipping: the editor's band sticks to the bottom of the screen. */}
      <Card>
        <ul className="divide-y divide-slate-100">
          {users.map((user) => {
            const isSelf = user.id === selfId;
            const isPortal = isPortalAccount(user);
            const client = user.client ?? accountClients[user.id] ?? null;
            const clientClosed = !!client && (client.archived || client.mergedIntoId !== null);
            const chips = casquetteChips(user);
            const privileges = (user.privileges ?? []).filter(isPrivilege);
            // The lab's function of a single casquette (08/10), under the name.
            const duty = chips.length === 1 ? roleFunction(chips[0].role) : null;
            // A portal account never samples: it has no denomination. A
            // préleveur's — and any one typed — is read under the name.
            const customDocumentName = user.documentName?.trim() || null;
            const samples = chips.some((chip) => chip.role === "PRELEVEUR");
            const showDocumentName = !isPortal && (samples || customDocumentName !== null);
            const editing = editFor === user.id;
            return (
              <li key={user.id} className="px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium text-slate-800">
                      {user.name}
                      <span className="font-mono text-xs text-slate-500">
                        {user.username}
                      </span>
                      {user.banned && (
                        <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200">
                          désactivé
                        </span>
                      )}
                      {user.stale && (
                        <span
                          title="Le rôle de ce compte a été modifié hors de « Modifier les habilitations » (version précédente de l'application) : il travaille avec les accès standards de ce rôle. Enregistrez ses habilitations pour les remettre en ordre."
                          className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200"
                        >
                          désynchronisé
                        </span>
                      )}
                      {user.mustChangePassword && (
                        <span
                          title="Le mot de passe donné à la création ou à la réinitialisation n'a pas encore été remplacé par la personne."
                          className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200"
                        >
                          <KeyRound className="h-3 w-3" aria-hidden="true" />
                          Mot de passe à changer
                        </span>
                      )}
                      {isSelf && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                          vous
                        </span>
                      )}
                    </p>

                    {/* Casquettes (the landing one first) and privileges */}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5" data-testid={`casquettes-${user.username}`}>
                      <span className="sr-only">Casquettes :</span>
                      {chips.map((chip) => (
                        <span
                          key={chip.role}
                          data-role={chip.role}
                          title={chip.principal ? "Accueil principal après connexion" : undefined}
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${POLE_TONES[chip.pole ?? 0].chip}`}
                        >
                          {chip.principal && (
                            <>
                              <House className="h-3 w-3" aria-hidden="true" />
                              <span className="sr-only">Accueil : </span>
                            </>
                          )}
                          {chip.label}
                        </span>
                      ))}
                      {!isPortal && privileges.length > 0 && (
                        <span className="ml-1 inline-flex items-center gap-1 text-slate-500">
                          <span className="sr-only">Privilèges :</span>
                          {PRIVILEGES.filter((p) => privileges.includes(p)).map((privilege) => {
                            const Icon = PRIVILEGE_ICONS[privilege];
                            return (
                              <span
                                key={privilege}
                                title={PRIVILEGE_SHORT[privilege]}
                                className="inline-flex h-5 w-5 items-center justify-center rounded bg-slate-100"
                              >
                                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                                <span className="sr-only">{PRIVILEGE_SHORT[privilege]}</span>
                              </span>
                            );
                          })}
                        </span>
                      )}
                    </div>
                    {duty && <p className="mt-0.5 text-xs text-slate-500">{duty}</p>}
                    {showDocumentName && (
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        <FilePenLine className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        Sur les documents :
                        <span className="font-medium text-slate-700">{userDocumentName(user)}</span>
                        {!customDocumentName && <span className="text-slate-400">(par défaut)</span>}
                      </p>
                    )}
                    {isPortal && (
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        <Building2 className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        {client ? (
                          <>
                            Portail de <span className="font-medium text-slate-700">{client.name}</span>
                            {clientClosed && (
                              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-amber-200">
                                {client.mergedIntoId ? "client fusionné" : "client archivé"} — portail fermé
                              </span>
                            )}
                          </>
                        ) : user.id in accountClients ? (
                          <span className="font-medium text-rose-600">Aucun client rattaché — portail fermé</span>
                        ) : (
                          <span>Client (portail)</span>
                        )}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      disabled={isSelf || !!busy}
                      aria-expanded={editing}
                      aria-describedby={isSelf ? `self-lock-${user.id}` : undefined}
                      title={isSelf ? "Vous ne pouvez pas modifier votre propre compte ici." : undefined}
                      id={`habilitations-${user.id}`}
                      onClick={() => {
                        setEditFor(editing ? null : user.id);
                        setClientFor(null);
                        setResetFor(null);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold text-brand transition hover:bg-brand-light focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:text-slate-400 disabled:hover:bg-transparent lg:min-h-[36px]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Modifier les habilitations
                    </button>

                    {isPortal && (
                      <button
                        type="button"
                        disabled={isSelf || !!busy}
                        onClick={() => setClientFor(clientFor === user.id ? null : user.id)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40 lg:min-h-[36px]"
                      >
                        <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Client
                      </button>
                    )}

                    {!isPortal && (
                      // Allowed on one's own account: it changes no right.
                      <button
                        type="button"
                        disabled={!!busy}
                        aria-expanded={documentNameFor === user.id}
                        onClick={() => setDocumentNameFor(documentNameFor === user.id ? null : user.id)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40 lg:min-h-[36px]"
                      >
                        <FilePenLine className="h-3.5 w-3.5" aria-hidden="true" />
                        Dénomination
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isSelf || !!busy}
                      onClick={() => setResetFor(resetFor === user.id ? null : user.id)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40 lg:min-h-[36px]"
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      Mot de passe
                    </button>

                    <button
                      type="button"
                      disabled={isSelf || !!busy}
                      onClick={() => toggleBan(user)}
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40 lg:min-h-[36px] ${
                        user.banned
                          ? "text-emerald-700 hover:bg-emerald-50"
                          : "text-rose-600 hover:bg-rose-50"
                      }`}
                    >
                      {user.banned ? (
                        <>
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          Réactiver
                        </>
                      ) : (
                        <>
                          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                          Désactiver
                        </>
                      )}
                    </button>
                  </div>
                </div>
                {isSelf && (
                  <p id={`self-lock-${user.id}`} className="mt-1 text-[11px] text-slate-500">
                    Vous ne pouvez pas modifier votre propre compte ici.
                  </p>
                )}

                {editing && !isSelf && (
                  <HabilitationsPanel
                    user={user}
                    client={client}
                    onCancel={() => {
                      setEditFor(null);
                      // Focus back on the row's « Modifier les habilitations ».
                      requestAnimationFrame(() => document.getElementById(`habilitations-${user.id}`)?.focus());
                    }}
                    onSaved={(data) => {
                      setEditFor(null);
                      setError("");
                      showWarning(user.id, data, true);
                      router.refresh();
                    }}
                  />
                )}

                {clientFor === user.id && isPortal && (
                  <div className="mt-3 rounded-xl bg-slate-50 p-3">
                    <p className="mb-2 text-xs text-slate-600">
                      Choisissez le client dont ce compte consultera les échantillons et les rapports. Ses sessions
                      seront déconnectées.
                    </p>
                    <ClientPicker
                      id={`client-${user.id}`}
                      value={null}
                      onChange={async (picked) => {
                        if (!picked) return;
                        const ok = await patch(user.id, { clientId: picked.id }, `client-${user.id}`);
                        if (ok) setClientFor(null);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setClientFor(null)}
                      className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100 lg:min-h-[36px]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      Annuler
                    </button>
                  </div>
                )}

                {documentNameFor === user.id && !isPortal && (
                  <DocumentNameForm
                    id={`document-name-${user.id}`}
                    name={user.name}
                    current={customDocumentName}
                    saving={busy === `doc-${user.id}`}
                    onSubmit={async (documentName) => {
                      const ok = await patch(user.id, { documentName }, `doc-${user.id}`);
                      if (ok) setDocumentNameFor(null);
                    }}
                    onCancel={() => setDocumentNameFor(null)}
                  />
                )}

                {resetFor === user.id && (
                  <ResetPasswordForm
                    onSubmit={async (password) => {
                      const ok = await patch(user.id, { password }, `pw-${user.id}`);
                      if (ok) setResetFor(null);
                    }}
                    onCancel={() => setResetFor(null)}
                  />
                )}

                <InlineAlert message={error.rowId === user.id ? error.message : ""} className="mt-3" />
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}

/**
 * « Administration › Utilisateurs › Modifier les habilitations » for one
 * account, under its row: the editor, then PUT …/habilitations. The
 * server's refusal (D2, the portal, the last administrator) is shown as
 * is; nothing is saved then.
 */
function HabilitationsPanel({
  user,
  client: currentClient,
  onCancel,
  onSaved,
}: {
  user: UserRow;
  client: UserClient | null;
  onCancel: () => void;
  onSaved: (data: { warning?: unknown; name?: unknown }) => void;
}) {
  const [initial] = useState<EditorState>(() =>
    initialEditorState({
      roles: user.roles ?? (user.role ? [user.role] : []),
      privileges: user.privileges ?? [],
      homeRole: user.homeRole ?? null,
    })
  );
  const [state, setState] = useState<EditorState>(initial);
  const [client, setClient] = useState<PickedClient | null>(
    currentClient ? { id: currentClient.id, name: currentClient.name } : null
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "nearest" });
  }, []);

  const clientChanged = (client?.id ?? null) !== (currentClient?.id ?? null);
  const changed = editorChanged(initial, state) || clientChanged;
  const blocker = saveBlocker(state, { clientChosen: !!client });
  // Lot 9 (sweep #1): a casquette that opens the administration or the
  // Direction, newly ticked, is said once more before « Enregistrer ».
  const elevated = (["ADMIN", "DIRECTION"] as const).filter(
    (role) => state.roles.includes(role) && !initial.roles.includes(role)
  );

  async function save() {
    if (saving || blocker) return;
    setSaving(true);
    setError("");
    try {
      const portal = state.roles.length === 1 && state.roles[0] === "CLIENT";
      const response = await fetch(`/api/admin/users/${user.id}/habilitations`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payloadOf(state), ...(portal && client ? { clientId: client.id } : {}) }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Enregistrement impossible.");
        return;
      }
      onSaved(data);
    } catch {
      setError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  const id = `hab-${user.id}`;
  return (
    <section aria-labelledby={`${id}-title`} className="mt-3 rounded-xl border border-brand/20 bg-white px-4 pt-4 shadow-sm">
      <p className="text-[11px] text-slate-500">
        Administration › Utilisateurs › <span className="font-medium text-slate-700">Modifier les habilitations</span>
      </p>
      <h2
        id={`${id}-title`}
        ref={heading}
        tabIndex={-1}
        className="mt-1 flex flex-wrap items-baseline gap-x-2 text-base font-semibold text-slate-900 focus:outline-none"
      >
        <UserCog className="h-4 w-4 self-center text-brand" aria-hidden="true" />
        {user.name}
        <span className="font-mono text-xs font-normal text-slate-500">{user.username}</span>
      </h2>
      <div className="mt-3">
        <HabilitationsEditor
          idPrefix={id}
          state={state}
          onState={setState}
          client={client}
          onClient={setClient}
          disabled={saving}
          footer={
            <>
              {elevated.map((role) => (
                <p
                  key={role}
                  className="w-full rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
                >
                  {elevatedRoleWarning(role)}
                </p>
              ))}
              {error && (
                <p role="alert" className="w-full rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  {error}
                </p>
              )}
              <button
                type="button"
                onClick={save}
                disabled={saving || !changed || !!blocker}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                {saving ? "Enregistrement…" : "Enregistrer"}
              </button>
              <button
                type="button"
                onClick={onCancel}
                disabled={saving}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-4 text-sm font-medium text-slate-600 transition hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                Annuler
              </button>
              {!changed && !saving && <span className="self-center text-xs text-slate-500">Aucune modification.</span>}
            </>
          }
        />
      </div>
    </section>
  );
}

function CreateUserForm({
  activeNames,
  onDone,
  onCancel,
  onError,
}: {
  /** The active accounts' names, lower-cased (« un compte par personne »). */
  activeNames: string[];
  onDone: (data: { warning?: unknown; name?: unknown }) => void;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [state, setState] = useState<EditorState>(EMPTY_EDITOR_STATE);
  const [client, setClient] = useState<PickedClient | null>(null);
  const [saving, setSaving] = useState(false);
  const duplicateName = name.trim() !== "" && activeNames.includes(name.trim().toLowerCase());
  const blocker = saveBlocker(state, { clientChosen: !!client });

  async function save() {
    if (saving) return;
    if (blocker) {
      onError(blocker);
      return;
    }
    setSaving(true);
    onError("");
    try {
      const portal = state.roles.length === 1 && state.roles[0] === "CLIENT";
      const response = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          username,
          password,
          ...payloadOf(state),
          ...(portal && client ? { clientId: client.id } : {}),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        onError(data.error ?? "Création impossible.");
        return;
      }
      onDone({ ...data, name });
    } catch {
      onError("Une erreur réseau est survenue. Réessayez.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="mb-4 border-l-4 border-l-brand px-4 pt-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
        <UserCog className="h-4 w-4 text-brand" aria-hidden="true" />
        Nouveau compte
      </h2>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field id="u-name" label="Nom complet" value={name} onChange={setName} maxLength={USER_NAME_MAX_LENGTH} />
        <Field
          id="u-username"
          label="Identifiant"
          value={username}
          onChange={(v) => setUsername(v.toLowerCase())}
          hint="3–30 caractères, sans espace"
        />
        <Field
          id="u-password"
          label="Mot de passe initial"
          type="password"
          value={password}
          onChange={setPassword}
          hint="Au moins 8 caractères — à changer à la première connexion"
        />
      </div>
      {duplicateName && (
        <p role="status" className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 ring-1 ring-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Un autre compte actif porte déjà ce nom : si c&apos;est la même personne, donnez-lui ses casquettes sur son
          compte existant (un compte par personne).
        </p>
      )}
      <div className="mt-4">
        <HabilitationsEditor
          idPrefix="u-hab"
          state={state}
          onState={setState}
          client={client}
          onClient={setClient}
          duplicateName={duplicateName}
          disabled={saving}
          footer={
            <>
              <button
                type="button"
                onClick={save}
                disabled={saving || !!blocker}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-brand px-4 text-sm font-semibold text-white transition hover:bg-brand-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                {saving ? "Création…" : "Créer le compte"}
              </button>
              <button
                type="button"
                onClick={onCancel}
                disabled={saving}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-4 text-sm font-medium text-slate-600 transition hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                Annuler
              </button>
            </>
          }
        />
      </div>
    </Card>
  );
}

/**
 * « Dénomination sur les documents »: the default (« Technicien de QUALILAB
 * 'I.NOM' », from the name) as the placeholder; empty = back to it.
 */
function DocumentNameForm({
  id,
  name,
  current,
  saving,
  onSubmit,
  onCancel,
}: {
  id: string;
  name: string;
  current: string | null;
  saving: boolean;
  onSubmit: (documentName: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(current ?? "");
  const fallback = defaultDocumentName(name);

  return (
    <form
      className="mt-3 flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(value);
      }}
    >
      <div className="min-w-[260px] flex-1">
        <label htmlFor={id} className="block text-xs font-medium text-slate-600">
          Dénomination sur les documents
        </label>
        <input
          id={id}
          type="text"
          value={value}
          maxLength={DOCUMENT_NAME_MAX}
          placeholder={fallback}
          onChange={(event) => setValue(event.target.value)}
          aria-describedby={`${id}-hint`}
          autoComplete="off"
          className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
        />
        <p id={`${id}-hint`} className="mt-0.5 text-[11px] text-slate-500">
          Imprimée sur le rapport (« Préleveur ») et le protocole de prélèvement. Laissez vide pour la
          dénomination par défaut : {fallback}
        </p>
      </div>
      <button
        type="submit"
        disabled={saving}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-brand px-3.5 text-sm font-semibold text-white transition hover:bg-brand-dark disabled:opacity-50"
      >
        <Check className="h-4 w-4" aria-hidden="true" />
        {saving ? "Enregistrement…" : "Enregistrer"}
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100"
      >
        <X className="h-4 w-4" aria-hidden="true" />
        Annuler
      </button>
    </form>
  );
}

function ResetPasswordForm({
  onSubmit,
  onCancel,
}: {
  onSubmit: (password: string) => void;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState("");

  return (
    <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 p-3">
      <div className="min-w-[220px] flex-1">
        <Field
          id="reset-password"
          label="Nouveau mot de passe"
          type="password"
          value={password}
          onChange={setPassword}
          hint="Au moins 8 caractères — ses sessions seront déconnectées, et il choisira son propre mot de passe à la connexion suivante"
        />
      </div>
      <button
        type="button"
        onClick={() => onSubmit(password)}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-brand px-3.5 text-sm font-semibold text-white transition hover:bg-brand-dark"
      >
        <Check className="h-4 w-4" aria-hidden="true" />
        Réinitialiser
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3.5 text-sm font-medium text-slate-600 transition hover:bg-slate-100"
      >
        <X className="h-4 w-4" aria-hidden="true" />
        Annuler
      </button>
    </div>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  type = "text",
  hint,
  maxLength,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  hint?: string;
  maxLength?: number;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-medium text-slate-600">
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="new-password"
        maxLength={maxLength}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-300 px-2.5 text-sm text-slate-900 shadow-sm transition focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
      />
      {hint && <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}
