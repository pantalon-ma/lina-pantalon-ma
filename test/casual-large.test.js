import { describe, it, expect, vi } from "vitest";
vi.mock("../app/db.server", () => ({ default: { session: { findFirst: async () => null } } }));
vi.mock("../app/services/shop-origin.server", () => ({ shopDomainFor: (h) => h }));
import { searchCatalog } from "../app/services/catalog.server";
const v = (id) => ({ id: `gid://shopify/ProductVariant/${id}`, availableForSale: true, price: { amount: "250" }, selectedOptions: [{ name: "Couleur", value: "Noir" }, { name: "Taille", value: "54" }], image: { url: "i" } });
const hiver = { nodes: [{ handle: "selection-hiver" }] };
const prods = [
  { id: "a", title: "Pantalon Femme - Classique Large Chaud - Flanelle Drapée", handle: "flanelle", productType: "Classique", tags: [], availableForSale: true, collections: hiver, variants: { nodes: [v(1)] } },
  { id: "b", title: "Pantalon Femme - Classique Large - Gabardine Tailleur", handle: "gabardine", productType: "Classique", tags: [], availableForSale: true, collections: hiver, variants: { nodes: [v(2)] } },
  { id: "c", title: "Pantalon Femme - Large à 2 Boutons - Milano Etirable", handle: "milano", productType: "Casual", tags: [], availableForSale: true, collections: hiver, variants: { nodes: [v(3)] } },
];
global.fetch = vi.fn(async () => ({ status: 200, text: async () => JSON.stringify({ data: { products: { pageInfo: { hasNextPage: false }, nodes: prods } } }), json: async () => ({}) }));
describe("casual large en hiver", () => {
  it("propose le Milano en premier, la gabardine après, jamais la flanelle drapée", async () => {
    const r = await searchCatalog("https://cl.ma", { style: "casual", type: "large", couleur: "noir", taille: "54", saison: "hiver" });
    const h = r.products.map((p) => p.url.split("/products/")[1].split("?")[0]);
    expect(h[0]).toBe("milano");
    expect(h).toContain("gabardine");
    expect(h).not.toContain("flanelle");
  });
  it("la flanelle drapée reste proposée en classique", async () => {
    const r = await searchCatalog("https://cl2.ma", { style: "classique", type: "large", couleur: "noir", taille: "54", saison: "hiver" });
    expect(r.products.map((p) => p.title).join()).toContain("Flanelle Drapée");
  });
});
describe("chaque style d'abord", () => {
  it("casual : la flanelle légère n'est plus proposée", async () => {
    prods.push({ id: "d", title: "Pantalon Femme - Classique Large à Bouton - Flanelle Légère", handle: "flanelle-legere", productType: "Classique", tags: [], availableForSale: true, collections: hiver, variants: { nodes: [v(4)] } });
    const r = await searchCatalog("https://cl3.ma", { style: "casual", type: "large", couleur: "noir", taille: "54", saison: "hiver" });
    expect(r.products.map((p) => p.title).join()).not.toContain("Flanelle");
  });
  it("classique : uniquement des classiques", async () => {
    const r = await searchCatalog("https://cl4.ma", { style: "classique", type: "large", couleur: "noir", taille: "54", saison: "hiver" });
    expect(r.products.length).toBeGreaterThan(0);
    expect(r.products.every((p) => /Classique/.test(p.title))).toBe(true);
  });
});
