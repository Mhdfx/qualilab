import { describe, expect, it } from "vitest";
import {
  BENCH_VIEWS,
  LATE_STATUSES,
  PRELEVEUR_VIEWS,
  PROGRAMMATION_QUEUE_STATUSES,
  PROGRAMMATION_VIEWS,
  TO_SEND_PAGE_SIZE,
  TO_SEND_STATUS,
  VALIDATION_VIEWS,
  benchViewWhere,
  inValidationView,
  validationViewWhere,
  isLate,
  isSendLate,
  programmationWhere,
  visitViewStart,
  visitsInView,
  type BenchView,
  type ProgrammationView,
} from "./circuit-views";
import { TAKEN_WHERE, UNCLAIMED_WHERE, benchQueueWhereFor, benchWhereFor } from "./bench-access";
import { labToday, parseView, viewHref } from "./dashboard-view";
import { parseSampleSearch, rechercheHref } from "./sample-search";

/**
 * « Rendre tous les blocs cliquables comme un tri »: a tile and the list it
 * opens read one definition. These tests pin each view to the filter its
 * tile counts with.
 */

const clock = {
  now: new Date(2026, 9, 8, 14, 30),
  startOfDay: new Date(2026, 9, 8, 0, 0, 0, 0),
};

describe("the views round-trip through the address", () => {
  const pages = [
    ["/programmation", PROGRAMMATION_VIEWS, "file"],
    ["/technicien", BENCH_VIEWS, "analyses"],
    ["/validation", VALIDATION_VIEWS, "file"],
    ["/preleveur", PRELEVEUR_VIEWS, "visites"],
  ] as const;

  it.each(pages)("%s reads back every view its tiles write", (path, views, anchor) => {
    const labels: Readonly<Record<string, string>> = views;
    for (const key of Object.keys(labels)) {
      const url = new URL(viewHref(path, key, anchor), "http://localhost");
      expect(url.pathname).toBe(path);
      expect(url.hash).toBe(`#${anchor}`);
      expect(parseView(url.searchParams.get("vue"), labels)).toBe(key);
    }
  });

  it("gives every view a label to name the list with", () => {
    for (const views of [PROGRAMMATION_VIEWS, BENCH_VIEWS, VALIDATION_VIEWS, PRELEVEUR_VIEWS]) {
      for (const label of Object.values(views)) expect(label.trim()).not.toBe("");
    }
  });
});

describe("labToday", () => {
  it("is the laboratory's day, whatever the server's zone (UTC since 20/09/2026, UTC+1 before)", () => {
    expect(labToday(new Date("2026-10-08T23:30:00Z"))).toEqual({
      day: "2026-10-08",
      from: new Date("2026-10-08T00:00:00.000Z"),
      to: new Date("2026-10-08T23:59:59.999Z"),
    });
    expect(labToday(new Date("2026-01-05T23:30:00Z")).day).toBe("2026-01-06");
  });

  it("opens on /recherche exactly the day « Reçus aujourd'hui » counts", () => {
    const today = labToday(new Date("2026-10-08T10:00:00Z"));
    const href = rechercheHref({ from: today.day, to: today.day });
    const search = parseSampleSearch(new URL(href, "http://localhost").searchParams);
    expect(search.dateField).toBe("reception");
    expect(search.from?.getTime()).toBe(today.from.getTime());
    expect(search.to?.getTime()).toBe(today.to.getTime());
  });
});

describe("programmationWhere", () => {
  it("without a view is the queue: received and programmed samples", () => {
    expect(programmationWhere(null, clock)).toEqual({ status: { in: ["RECU", "PROGRAMME"] } });
  });

  it("splits the queue between « À programmer » and « En attente de paillasse »", () => {
    expect(programmationWhere("a_programmer", clock)).toEqual({ status: "RECU" });
    expect(programmationWhere("programmes", clock)).toEqual({ status: "PROGRAMME" });
    expect(["RECU", "PROGRAMME"]).toEqual([...PROGRAMMATION_QUEUE_STATUSES]);
  });

  it("« Programmés aujourd'hui » reaches every step: programmed since the day began", () => {
    // No status: a sample programmed at 8 h may already be at the bench.
    expect(programmationWhere("aujourdhui", clock)).toEqual({ programmedAt: { gte: clock.startOfDay } });
  });

  it("« En retard » is a passed promise on a sample not yet validated", () => {
    expect(programmationWhere("retard", clock)).toEqual({
      dueAt: { lt: clock.now },
      status: { in: ["RECU", "PROGRAMME", "EN_ANALYSE", "RESULTATS_SAISIS"] },
    });
    expect(LATE_STATUSES).not.toContain("VALIDE");
    expect(LATE_STATUSES).not.toContain("ANNULE");
  });

  it("flags a line late by the same rule as the « En retard » view", () => {
    const past = new Date(2026, 9, 8, 14, 29);
    const future = new Date(2026, 9, 8, 14, 31);
    expect(isLate({ dueAt: past, status: "PROGRAMME" }, clock.now)).toBe(true);
    expect(isLate({ dueAt: past, status: "RESULTATS_SAISIS" }, clock.now)).toBe(true);
    // Validated, sent or cancelled: the promise is no longer owed.
    expect(isLate({ dueAt: past, status: "VALIDE" }, clock.now)).toBe(false);
    expect(isLate({ dueAt: past, status: "ANNULE" }, clock.now)).toBe(false);
    expect(isLate({ dueAt: future, status: "RECU" }, clock.now)).toBe(false);
    expect(isLate({ dueAt: clock.now, status: "RECU" }, clock.now)).toBe(false);
    expect(isLate({ dueAt: null, status: "RECU" }, clock.now)).toBe(false);
  });

  it("has a filter for every view", () => {
    for (const view of Object.keys(PROGRAMMATION_VIEWS) as ProgrammationView[]) {
      expect(programmationWhere(view, clock)).toBeTypeOf("object");
    }
  });
});

describe("benchViewWhere", () => {
  const technician = { id: "tech1", role: "TECHNICIEN" as const };
  const admin = { id: "adm", role: "ADMIN" as const };

  it("without a view is the bench itself", () => {
    expect(benchViewWhere(null, technician)).toEqual(benchQueueWhereFor(technician));
    expect(benchViewWhere(null, admin)).toEqual(benchQueueWhereFor(admin));
  });

  it("keeps every view but « À prendre » inside the technician's own bench", () => {
    for (const view of Object.keys(BENCH_VIEWS) as BenchView[]) {
      if (view === "a_prendre") continue;
      const where = benchViewWhere(view, technician);
      expect(where.AND).toEqual([benchWhereFor(technician), expect.any(Object)]);
    }
  });

  it("shares « À prendre » with every technician and the admin: the free samples (13/10)", () => {
    expect(Object.keys(BENCH_VIEWS)[0]).toBe("a_prendre");
    expect(benchViewWhere("a_prendre", technician)).toEqual(UNCLAIMED_WHERE);
    expect(benchViewWhere("a_prendre", admin)).toEqual(UNCLAIMED_WHERE);
    expect(benchViewWhere("a_prendre", { id: "tech2", role: "TECHNICIEN" })).toEqual(UNCLAIMED_WHERE);
  });

  it("filters the two bench steps, on taken samples only", () => {
    expect(benchViewWhere("a_commencer", technician)).toEqual({
      AND: [benchWhereFor(technician), { status: "PROGRAMME", ...TAKEN_WHERE }],
    });
    expect(benchViewWhere("en_analyse", technician)).toEqual({
      AND: [benchWhereFor(technician), { status: "EN_ANALYSE", ...TAKEN_WHERE }],
    });
    // The admin's « À commencer » leaves the free samples to « À prendre ».
    expect(benchViewWhere("a_commencer", admin)).toEqual({ AND: [{}, { status: "PROGRAMME", ...TAKEN_WHERE }] });
  });

  it("counts « Anomalies » in samples, whatever their step", () => {
    expect(benchViewWhere("anomalies", technician)).toEqual({
      AND: [benchWhereFor(technician), { results: { some: { workStatus: "ANOMALIE" } } }],
    });
  });

  it("« Résultats soumis » are the samples handed to validation", () => {
    expect(benchViewWhere("soumis", technician)).toEqual({
      AND: [benchWhereFor(technician), { status: "RESULTATS_SAISIS" }],
    });
  });

  it("lets the admin oversee every bench", () => {
    expect(benchViewWhere("soumis", admin)).toEqual({ AND: [{}, { status: "RESULTATS_SAISIS" }] });
  });
});

describe("inValidationView", () => {
  const toValidate = { status: "RESULTATS_SAISIS" as const, validatedById: null };
  const signed = { status: "RESULTATS_SAISIS" as const, validatedById: "valid1" };
  const approved = { status: "VALIDE" as const, validatedById: "valid1" };
  const sent = { status: "RAPPORT_ENVOYE" as const, validatedById: "valid1" };

  it("splits the submitted samples on the technical signature", () => {
    expect(inValidationView("a_valider", toValidate)).toBe(true);
    expect(inValidationView("a_valider", signed)).toBe(false);
    expect(inValidationView("attente_admin", signed)).toBe(true);
    expect(inValidationView("attente_admin", toValidate)).toBe(false);
  });

  it("keeps the whole queue without a view, and the two views cover the queue exactly once", () => {
    for (const item of [toValidate, signed]) {
      expect(inValidationView(null, item)).toBe(true);
      const hits = (["a_valider", "attente_admin", "a_envoyer"] as const).filter((view) => inValidationView(view, item));
      expect(hits).toHaveLength(1);
    }
  });

  it("« Validés — à envoyer » holds the approved samples whose report has not left (16/10, Q92)", () => {
    expect(VALIDATION_VIEWS.a_envoyer).toBe("Validés — à envoyer");
    expect(TO_SEND_STATUS).toBe("VALIDE");
    expect(inValidationView("a_envoyer", approved)).toBe(true);
    expect(inValidationView("a_envoyer", sent)).toBe(false);
    expect(inValidationView("a_envoyer", signed)).toBe(false);
    // Never counted twice: an approved sample is not in the queue.
    expect(inValidationView(null, approved)).toBe(false);
    expect(inValidationView("attente_admin", approved)).toBe(false);
  });

  it("flags a report validated, not sent, past its promised date — the validation desk's « En retard », never the programme's", () => {
    const past = new Date(2026, 9, 8, 14, 29);
    const future = new Date(2026, 9, 8, 14, 31);
    expect(isSendLate({ dueAt: past, status: "VALIDE" }, clock.now)).toBe(true);
    expect(isSendLate({ dueAt: future, status: "VALIDE" }, clock.now)).toBe(false);
    expect(isSendLate({ dueAt: clock.now, status: "VALIDE" }, clock.now)).toBe(false);
    expect(isSendLate({ dueAt: null, status: "VALIDE" }, clock.now)).toBe(false);
    // Sent: nothing owed any more; before the approval, `isLate` decides.
    expect(isSendLate({ dueAt: past, status: "RAPPORT_ENVOYE" }, clock.now)).toBe(false);
    expect(isSendLate({ dueAt: past, status: "RESULTATS_SAISIS" }, clock.now)).toBe(false);
    expect(isLate({ dueAt: past, status: "VALIDE" }, clock.now)).toBe(false);
  });

  it("shows « à envoyer » a page at a time; the rest opens in /recherche (statut VALIDE)", () => {
    expect(TO_SEND_PAGE_SIZE).toBe(50);
    expect(rechercheHref({ status: TO_SEND_STATUS })).toBe("/recherche?statut=VALIDE");
  });

  it("lists exactly what each view counts (`validationViewWhere`)", () => {
    expect(validationViewWhere(null)).toEqual({ status: "RESULTATS_SAISIS" });
    expect(validationViewWhere("a_valider")).toEqual({ status: "RESULTATS_SAISIS" });
    expect(validationViewWhere("attente_admin")).toEqual({ status: "RESULTATS_SAISIS" });
    expect(validationViewWhere("a_envoyer")).toEqual({ status: "VALIDE" });
    for (const item of [toValidate, signed, approved, sent]) {
      for (const view of [null, "a_valider", "attente_admin", "a_envoyer"] as const) {
        if (inValidationView(view, item)) expect(validationViewWhere(view), `${view}`).toEqual({ status: item.status });
      }
    }
  });
});

describe("préleveur views", () => {
  const now = new Date(2026, 9, 8, 9, 15);

  // Audit 06/12: the laboratory's midnight (UTC since 20/09/2026), whatever the device's zone.
  it("starts today at the laboratory's midnight, the week seven days before", () => {
    const at = new Date(Date.UTC(2026, 9, 8, 9, 15));
    expect(visitViewStart("aujourdhui", at)).toEqual(new Date(Date.UTC(2026, 9, 8)));
    expect(visitViewStart("semaine", at)).toEqual(new Date(Date.UTC(2026, 9, 1)));
    // 23:30 UTC is still the 8th on the laboratory's clock.
    expect(visitViewStart("aujourdhui", new Date(Date.UTC(2026, 9, 8, 23, 30)))).toEqual(new Date(Date.UTC(2026, 9, 8)));
  });

  it("crosses a month boundary", () => {
    expect(visitViewStart("semaine", new Date(Date.UTC(2026, 9, 3, 7, 0)))).toEqual(new Date(Date.UTC(2026, 8, 26)));
  });

  const visits = [
    { id: "a", startedAt: new Date(Date.UTC(2026, 9, 8, 8, 0)).toISOString() },
    { id: "b", startedAt: new Date(Date.UTC(2026, 9, 8, 0, 0)).toISOString() },
    { id: "c", startedAt: new Date(Date.UTC(2026, 9, 7, 23, 59)).toISOString() },
    { id: "d", startedAt: new Date(Date.UTC(2026, 9, 1, 0, 0)) },
    { id: "e", startedAt: new Date(Date.UTC(2026, 8, 30, 23, 59)) },
  ];
  const utcNow = new Date(Date.UTC(2026, 9, 8, 9, 15));

  it("filters the loaded visits in their order, bounds included", () => {
    expect(visitsInView(visits, "aujourdhui", utcNow).map((v) => v.id)).toEqual(["a", "b"]);
    expect(visitsInView(visits, "semaine", utcNow).map((v) => v.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("keeps the whole list without a view, as a copy", () => {
    const all = visitsInView(visits, null, now);
    expect(all.map((v) => v.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(all).not.toBe(visits);
  });
});
