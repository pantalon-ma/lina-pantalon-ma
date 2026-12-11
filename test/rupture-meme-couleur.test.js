import { describe, it, expect, vi } from "vitest";
vi.mock("../app/db.server", () => ({ default: { session: { findFirst: async () => null } } }));
vi.mock("../app/services/shop-origin.server", () => ({ shopDomainFor: (h) => h }));
import { searchCatalog } from "../app/services/catalog.server";
import { closingText } from "../app/services/closing.server";
const v = (id, c, t, a) => ({ id: `gid://shopify/ProductVariant/${id}`, availableForSale: a, price: { amount: "229.0" }, selectedOptions: [{ name: "Couleur", value: c }, { name: "Taille", value: t }], image: { url: "i" + id } });
const prods = [
  { id: "droit1", title: "Pantalon Femme - Classique Droit Chaud - Flanelle Drapée", handle: "droit1", productType: "classique", tags: [], availableForSale: true, variants: { nodes: [v(1, "Vert Olive", "48", true), v(2, "Bordeaux", "48", false)] } },
  { id: "droit2", title: "Pantalon Femme - Droit à Zip Latéral - Twill Tailleur Léger", handle: "droit2", productType: "classique", tags: [], availableForSale: true, variants: { nodes: [v(3, "Tabac", "48", true)] } },
  { id: "gab", title: "Pantalon Femme - Classique Large - Gabardine Tailleur", handle: "gab", productType: "classique", tags: [], availableForSale: true, variants: { nodes: [v(4, "Bordeaux", "48", true), v(5, "Noir", "48", true)] } },
];
global.fetch = vi.fn(async () => ({ status: 200, text: async () => JSON.stringify({ data: { products: { pageInfo: { hasNextPage: false }, nodes: prods } } }), json: async () => ({}) }));
describe("coupes proches et rupture", () => {
  it("droit bordeaux 48 épuisé → gabardine large bordeaux proposée (large ≈ droit)", async () => {
    const r = await searchCatalog("https://rc.ma", { style: "classique", couleur: "bordeaux", type: "droit", taille: "48" });
    expect(r.rupture).toBe(false);
    expect(r.products[0].title).toContain("Gabardine");
    expect(r.products[0].couleur_proposee).toBe("Bordeaux");
  });
  it("étroit bordeaux 48 : pas de coupe proche en bordeaux → large bordeaux d'abord, puis les coupes proches", async () => {
    const r = await searchCatalog("https://rc2.ma", { style: "classique", couleur: "bordeaux", type: "étroit", taille: "48" });
    expect(r.rupture).toBe(true);
    expect(r.meme_couleur_autre_coupe).toBe(1);
    expect(r.products[0].title).toContain("Gabardine");
    expect(r.products[0].couleur_proposee).toBe("Bordeaux");
    const txt = closingText(r, { promoDeja: true });
    expect(txt).not.toMatch(/plus de stock/);
    expect(txt).toMatch(/autre coupe/);
  });
});
