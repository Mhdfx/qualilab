import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StockValueNotice } from "./StockValueNotice";

/**
 * Lot 8 review recheck (A3) — « Corriger l'entrée » became the
 * administrator's only: « Valeur à vérifier » must not send the magasinier
 * to a button he does not see. (Rendered without `stockHref`: its link
 * needs the app router.)
 */
const outliers = [{ id: "a", name: "Article inventé", value: 250_000, share: 80 }];
const render = (canCorrect: boolean) =>
  renderToStaticMarkup(createElement(StockValueNotice, { outliers, canCorrect })).replace(/&#x27;|&apos;/g, "'");

describe("StockValueNotice — who corrects", () => {
  it("tells the administrator to use « Corriger »", () => {
    expect(render(true)).toContain("corrigez l'entrée avec « Corriger »");
  });

  it("tells the magasinier to ask the administrator — never to click a button he does not have", () => {
    const html = render(false);
    expect(html).toContain("demandez à l'administrateur de la corriger");
    expect(html).not.toContain("corrigez l'entrée avec");
  });

  it("shows nothing without an outlier", () => {
    expect(renderToStaticMarkup(createElement(StockValueNotice, { outliers: [], canCorrect: false }))).toBe("");
  });
});
