import { describe, expect, it } from "vitest";
import { ROLES } from "./roles";
import { SAMPLE_FIELD_SELECT, SAMPLE_LAB_SELECT, SAMPLE_OFFICE_SELECT, sampleSelectFor } from "./sample-select";
import { SERIE_FIELD_SELECT, SERIE_LAB_SELECT, SERIE_OFFICE_SELECT, serieSelectFor } from "./serie-select";

/**
 * The comptable's sample and série payloads (audit lot 9): GET /api/samples
 * and GET /api/series/[id] served it the full laboratory view, the
 * validator's rejection reason, the technician and the take and validation
 * instants included — none of which its screens show.
 */
const BENCH_INTERNALS = ["assignedAt", "technician", "validatedAt", "rejectionReason"] as const;

describe("SAMPLE_OFFICE_SELECT — the comptable's samples", () => {
  it("carries no bench nor validation internals", () => {
    for (const key of BENCH_INTERNALS) expect(SAMPLE_OFFICE_SELECT[key]).toBe(false);
  });

  it("keeps what the comptable's search shows: the numbering, the client, the reception", () => {
    expect(SAMPLE_OFFICE_SELECT.controlCode).toBe(true);
    expect(SAMPLE_OFFICE_SELECT.client).toEqual(SAMPLE_LAB_SELECT.client);
    expect(SAMPLE_OFFICE_SELECT.serie).toEqual(SAMPLE_LAB_SELECT.serie);
    expect(SAMPLE_OFFICE_SELECT.receivedAt).toBe(true);
    expect(SAMPLE_OFFICE_SELECT.status).toBe(true);
  });

  it("is served to the comptable and the gestionnaire; the préleveur keeps the field view, every other role the lab view", () => {
    for (const role of ROLES) {
      const expected =
        role === "COMPTABLE" || role === "GESTIONNAIRE" ? SAMPLE_OFFICE_SELECT : role === "PRELEVEUR" ? SAMPLE_FIELD_SELECT : SAMPLE_LAB_SELECT;
      expect(sampleSelectFor(role)).toBe(expected);
    }
  });
});

describe("SERIE_OFFICE_SELECT — the comptable's séries", () => {
  it("carries neither the technician nor the take instant of a line", () => {
    expect(SERIE_OFFICE_SELECT.samples.select.technician).toBe(false);
    expect(SERIE_OFFICE_SELECT.samples.select.assignedAt).toBe(false);
    expect(SERIE_OFFICE_SELECT.samples.orderBy).toEqual(SERIE_LAB_SELECT.samples.orderBy);
    expect(SERIE_OFFICE_SELECT.samples.select.controlCode).toBe(true);
  });

  it("is served to the comptable and the gestionnaire (review of lot 9)", () => {
    for (const role of ROLES) {
      const expected =
        role === "COMPTABLE" || role === "GESTIONNAIRE" ? SERIE_OFFICE_SELECT : role === "PRELEVEUR" ? SERIE_FIELD_SELECT : SERIE_LAB_SELECT;
      expect(serieSelectFor(role)).toBe(expected);
    }
  });
});
