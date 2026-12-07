import { fingerprint } from "./fingerprint";

/**
 * The version of a client fiche as the edit form shows it (audit lot 9): a
 * fingerprint of every field « Modifier » writes — the identity, the
 * coordinates and the recipient list — nothing else (not the archiving, the
 * merge or the billing links, which have their own actions). The table has
 * no `updatedAt`, so the values themselves are compared, as
 * `parameterVersion`. Pure and the same in the browser and on the server:
 * the page computes it from the fiche it renders, the route from the fiche
 * it holds under lock. Two tabs opened on the same fiche: the second save
 * would write back the first one's phone and ICE as they were (empty) — it
 * is refused (409) instead.
 */
export type ClientVersionSource = {
  name: string;
  contact: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  ice: string | null;
  fiscalId: string | null;
  tradeRegister: string | null;
  emails: readonly {
    email: string;
    label: string | null;
    forReports: boolean;
    forAlerts: boolean;
    siteId: string | null;
  }[];
};

export function clientVersion(client: ClientVersionSource): string {
  // Null and "" are the same empty field: the form sends "", the base holds null.
  const v = (value: string | null) => value ?? "";
  const emails = client.emails
    .map((entry) => [entry.email.toLowerCase(), v(entry.label), entry.forReports, entry.forAlerts, v(entry.siteId)])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return fingerprint(
    JSON.stringify([
      client.name,
      v(client.contact),
      v(client.email),
      v(client.phone),
      v(client.address),
      v(client.ice),
      v(client.fiscalId),
      v(client.tradeRegister),
      emails,
    ])
  );
}

/**
 * The `version` a save sent against the stored fiche: "ok" when it is the
 * stored one — or when none was sent (a script, an older screen: no token,
 * no check; the form always sends one) — "stale" when the fiche changed
 * since the form was opened, "invalid" when it is not a version.
 */
export function checkClientVersion(sent: unknown, stored: ClientVersionSource): "ok" | "stale" | "invalid" {
  if (sent === undefined || sent === null) return "ok";
  if (typeof sent !== "string") return "invalid";
  return sent === clientVersion(stored) ? "ok" : "stale";
}

/** The 409 of a fiche saved from a form opened before another save. */
export const CLIENT_CHANGED_ERROR =
  "Cette fiche a été modifiée entre-temps (autre onglet ou autre personne). Rien n'a été enregistré : rechargez la page pour voir la fiche à jour, puis refaites votre modification.";
