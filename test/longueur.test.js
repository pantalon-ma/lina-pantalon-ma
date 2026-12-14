import { describe, it, expect, vi } from "vitest";
vi.mock("../app/db.server", () => ({ default: { session: { findFirst: async () => null } } }));
vi.mock("../app/services/shop-origin.server", () => ({ shopDomainFor: (h) => h }));
import { searchCatalog } from "../app/services/catalog.server";
const v = (id, t) => ({ id: `gid://shopify/ProductVariant/${id}`, availableForSale: true, price: { amount: "229.0" }, selectedOptions: [{ name: "Couleur", value: "Noir" }, { name: "Taille", value: t }], image: { url: "i" + id } });
const prods = [
  { id: "a", title: "Pantalon Femme - Classique à Fentes - Flanelle", handle: "a", productType: "", tags: [], availableForSale: true, variants: { nodes: [v(1, "48")] } },
  { id: "b", title: "Pantalon Femme - Large Taille Haute - John Smith", handle: "b", productType: "", tags: [], availableForSale: true, variants: { nodes: [v(2, "48")] } },
  { id: "c", title: "Pantalon Femme - Classique Large - Gabardine Tailleur", handle: "c", productType: "", tags: [], availableForSale: true, variants: { nodes: [v(3, "48")] } },
];
global.fetch = vi.fn(async () => ({ status: 200, text: async () => JSON.stringify({ data: { products: { pageInfo: { hasNextPage: false }, nodes: prods } } }), json: async () => ({}) }));
describe("plus de longueur", () => {
  it("les plus longs dans sa taille d'abord, avec la longueur", async () => {
    const r = await searchCatalog("https://long.ma", { couleur: "noir", taille: "48", plus_long: true, max: 8 });
    expect(r.products.map((p) => p.longueur_cm)).toEqual([112, 107, 100]);
    expect(r.products[0].title).toMatch(/John Smith/);
  });
});
describe("tableaux des fiches", () => {
  it("droit chaud flanelle : M = 42 … 5XL = 54", async () => {
    const { recommendSize: r, lengthFor: l } = await import("../app/services/catalog.server.js");
    const t = "Pantalon Femme - Classique Droit Chaud - Flanelle Drapée";
    expect(r(t, { tour_hanches: 108, tour_taille: 90 })).toBe("42");
    expect(l(t, "42")).toBe(101);
    expect(l(t, "54")).toBe(106);
  });
  it("velours : S = 38 sur la fiche", async () => {
    const { recommendSize: r } = await import("../app/services/catalog.server.js");
    expect(r("Pantalon Femme - Casual Large - Velours Côtelé Doux (DC)", { tour_hanches: 104, tour_taille: 80 })).toBe("38");
  });
});
