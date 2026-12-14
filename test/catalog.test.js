import { describe, it, expect, vi } from "vitest";
vi.mock("../app/db.server", () => ({ default: { session: { findFirst: async () => null } } }));
vi.mock("../app/services/shop-origin.server", () => ({ shopDomainFor: (h) => h }));
import { searchCatalog } from "../app/services/catalog.server";
const v=(id,c,t,a,img)=>({id:`gid://shopify/ProductVariant/${id}`,availableForSale:a,price:{amount:"229.0"},selectedOptions:[{name:"Couleur",value:c},{name:"Taille",value:t}],image:{url:img||"i"+id}});
const prods=[
 {id:"p1",title:"Pantalon Femme - Casual Large - Crêpe Prada",handle:"large-prada",productType:"Casual",tags:[],availableForSale:true,featuredImage:{url:"f1"},variants:{nodes:[v(1,"noir","44-XL",false),v(2,"noir","42-L",true),v(3,"beige","44-XL",true)]}},
 {id:"p2",title:"Pantalon Femme - Classique Droit - Gabardine",handle:"droit",productType:"classique",tags:[],availableForSale:true,featuredImage:{url:"f2"},variants:{nodes:[v(4,"noir","44",true)]}},
 {id:"p3",title:"Pantalon Femme - Palazzo à Plis",handle:"palazzo",productType:"classique",tags:[],availableForSale:false,variants:{nodes:[v(5,"noir","44",false)]}},
];
global.fetch=vi.fn(async()=>({status:200,text:async()=>JSON.stringify({data:{products:{pageInfo:{hasNextPage:false},nodes:prods}}}),json:async()=>({})}));
describe("catalogue",()=>{
 it("exact en stock",async()=>{const r=await searchCatalog("https://x.ma",{couleur:"noir",type:"large",taille:"42"});expect(r.similaires).toBe(false);expect(r.products[0].url).toBe("https://x.ma/products/large-prada?variant=2&utm_source=lina&utm_medium=chat");});
 it("large noir épuisé en XL -> droit noir (coupe proche) dans sa taille",async()=>{const r=await searchCatalog("https://y.ma",{couleur:"noir",type:"large",taille:"XL"});expect(r.rupture).toBe(false);expect(r.products[0].title).toContain("Droit");expect(r.products.every(p=>/XL|44/.test(p.taille_proposee))).toBe(true);});
 it("rupture -> modèles proches dans sa taille + choix",async()=>{const r=await searchCatalog("https://y2.ma",{couleur:"rose",type:"large",taille:"XL"});expect(r.rupture).toBe(true);expect(r.products.length).toBeGreaterThan(0);expect(r.products.every(p=>/XL|44/.test(p.taille_proposee))).toBe(true);});
 it("sans taille -> demander la taille",async()=>{const r=await searchCatalog("https://v.ma",{couleur:"noir",type:"large"});expect(r.besoin_taille).toBe(true);expect(r.products.length).toBe(0);});
 it("palazzo en rupture jamais proposé",async()=>{const r=await searchCatalog("https://z.ma",{type:"palazzo",taille:"42"});expect(r.products.map(p=>p.title).join()).not.toContain("Palazzo");});
});
describe("taille stricte",()=>{
 it("ne propose jamais une autre taille",async()=>{const r=await searchCatalog("https://w.ma",{couleur:"noir",type:"large",taille:"50"});expect(r.products.length).toBe(0);});
});
describe("saison",()=>{
 it("hiver met la flanelle avant le lin",async()=>{
  const v2=(id,a)=>({id:`gid://shopify/ProductVariant/${id}`,availableForSale:a,price:{amount:"200"},selectedOptions:[{name:"Couleur",value:"noir"},{name:"Taille",value:"44"}],image:{url:"x"}});
  prods.push({id:"p4",title:"Pantalon Femme - Classique Large - Lin",handle:"lin",productType:"",tags:[],availableForSale:true,variants:{nodes:[v2(10,true)]}});
  prods.push({id:"p5",title:"Pantalon Femme - Classique Large Chaud - Flanelle Drapée",handle:"flan",productType:"",tags:[],availableForSale:true,variants:{nodes:[v2(11,true)]}});
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-16"));
  const r=await searchCatalog("https://season.ma",{couleur:"noir",type:"classique large",taille:"44"});
  vi.useRealTimers();
  const t=r.products.map(p=>p.handle||p.title); expect(t.findIndex(x=>/Flanelle/.test(x))).toBeLessThan(t.findIndex(x=>/Lin$/.test(x)));
 });
});
describe("rapprochements",()=>{
 it("couleurs proches",async()=>{const {colorMatches:m}=await import("../app/services/catalog.server.js");expect(m("Grenat","bordeaux")).toBe(true);expect(m("Bordeaux","grenat")).toBe(true);expect(m("Noir","كحل")).toBe(true);expect(m("Bleu Marine","bleu")).toBe(true);expect(m("Bleu Ciel","bleu marine")).toBe(false);expect(m("Noir","bordeaux")).toBe(false);});
 it("coupes proches",async()=>{const {keywordScore:k}=await import("../app/services/catalog.server.js");const P=(t)=>({title:t,productType:"",tags:[]});expect(k(P("Pantalon Femme - Palazzo à Plis"),"large")).toBe(1);expect(k(P("Pantalon Femme - Classique à Fentes"),"étroit")).toBe(1);expect(k(P("Pantalon Femme - Jupe Longue"),"large")).toBe(0);});
});
describe("taille selon mesures",()=>{
 it("hanches 119 -> 48 sur Fentes CE Chaud (pas 52)",async()=>{const {recommendSize:r}=await import("../app/services/catalog.server.js");expect(r("Pantalon Femme - Classique à Fentes CE Chaud - Flanelle Drapée",{tour_hanches:119})).toBe("48");});
 it("chaque modèle sa taille",async()=>{const {recommendSize:r}=await import("../app/services/catalog.server.js");expect(r("Pantalon Femme - Palazzo à Plis - Crêpe Corée",{tour_hanches:119})).toBe("40");expect(r("Pantalon Femme - Classique à Fentes - Flanelle",{tour_hanches:119})).toBe("50");});
 it("taille fixe : le tour de taille compte",async()=>{const {recommendSize:r}=await import("../app/services/catalog.server.js");expect(r("Pantalon Femme - Classique à Fentes CE Chaud - Flanelle Drapée",{tour_hanches:100,tour_taille:108})).toBe("50");});
 it("simili cuir large chaud : son propre tableau",async()=>{const {recommendSize:r}=await import("../app/services/catalog.server.js");const t="Pantalon Femme - Large Chaud - Simili Cuir Etirable";expect(r(t,{tour_hanches:106,tour_taille:80})).toBe("40");expect(r(t,{tour_hanches:110,tour_taille:90})).toBe("42");expect(r(t,{tour_hanches:126,tour_taille:100})).toBe("50");});
});
describe("styles",()=>{
 it("sport/classique/casual",async()=>{const {styleOf:f}=await import("../app/services/catalog.server.js");const P=(t)=>({title:t,tags:[]});expect(f(P("Pantalon Femme - Droit Poches Zippées CE - Molleton"))).toBe("sport");expect(f(P("Pantalon Femme - Large à 2 Boutons - Milano Etirable"))).toBe("sport");expect(f(P("Pantalon Femme - Classique à Fentes - Flanelle"))).toBe("classique");expect(f(P("Pantalon Femme - Palazzo à Plis - Crêpe Corée"))).toBe("casual");});
});
describe("mesures incomplètes",()=>{
 it("hanches seules -> demander le tour de taille",async()=>{const r=await searchCatalog("https://m.ma",{couleur:"noir",type:"large",tour_hanches:123});expect(r.mesure_manquante).toBe("tour_taille");expect(r.products.length).toBe(0);});
});
describe("saison suivante",()=>{
 it("hiver -> demi, demi en octobre -> hiver, demi en avril -> été",async()=>{const {nextSeason:n}=await import("../app/services/catalog.server.js");expect(n("hiver")).toBe("demi");expect(n("ete")).toBe("demi");expect(n("demi",new Date("2026-10-19"))).toBe("hiver");expect(n("demi",new Date("2026-04-10"))).toBe("ete");});
});
describe("pantalon chaud", () => {
  it("« chaud » = saison hiver, pas un mot du titre", async () => {
    const r = await searchCatalog("https://chaud.ma", { type: "pantalon chaud", taille: "44" });
    expect(r.saison).toMatch(/hiver/);
  });
});
describe("jupes", () => { it("« large » ne matche pas « Jupe Evasée »", async () => { const { keywordScore: k } = await import("../app/services/catalog.server.js"); expect(k({ title: "Pantalon Femme - Jupe Evasée à Ceinture", productType: "", tags: [] }, "large")).toBe(0); }); });
describe("diagnostic des demandes", () => {
  it("absent / taille / rupture", async () => {
    const { diagnoseDemand } = await import("../app/services/catalog.server.js");
    expect(await diagnoseDemand("https://x.ma", { type: "large", couleur: "violet", taille: "" })).toBe("jamais");
    expect(await diagnoseDemand("https://x.ma", { type: "large", couleur: "noir", taille: "70" })).toBe("taille");
  });
});
describe("cappuccino", () => {
  it("proposé pour beige et marron", async () => {
    const { colorMatches: m } = await import("../app/services/catalog.server.js");
    expect(m("Cappuccino", "beige")).toBe(true); expect(m("Cappuccino", "marron")).toBe(true); expect(m("Cappuccino", "noir")).toBe(false);
  });
});
describe("modèles CE en premier", () => {
  it("classique flanelle à fentes : le CE avant l'ancienne version et la DC", async () => {
    const v3 = (id) => ({ id: `gid://shopify/ProductVariant/${id}`, availableForSale: true, price: { amount: "287" }, selectedOptions: [{ name: "Couleur", value: "Noir" }, { name: "Taille", value: "42" }], image: { url: "x" } });
    prods.push({ id: "f1", title: "Pantalon Femme - Classique à Fentes - Flanelle (DC)", handle: "fentes-dc", productType: "classique", tags: [], availableForSale: true, variants: { nodes: [v3(30)] } });
    prods.push({ id: "f2", title: "Pantalon Femme - Classique à Fentes Chaud - Flanelle Drapée", handle: "fentes-old", productType: "classique", tags: [], availableForSale: true, variants: { nodes: [v3(31)] } });
    prods.push({ id: "f3", title: "Pantalon Femme - Classique à Fentes CE Chaud - Flanelle Drapée", handle: "fentes-ce", productType: "classique", tags: [], availableForSale: true, variants: { nodes: [v3(32)] } });
    const r = await searchCatalog("https://ce.ma", { couleur: "noir", type: "classique flanelle à fentes", taille: "42" });
    const t = r.products.map((p) => p.title);
    expect(t[0]).toMatch(/\bCE\b/);
    expect(t.indexOf("Pantalon Femme - Classique à Fentes - Flanelle (DC)")).toBe(t.length - 1);
  });
});
describe("longueurs",()=>{
 it("longueur par modèle et taille (chiffre ou lettre)",async()=>{const {lengthFor:l}=await import("../app/services/catalog.server.js");
  expect(l("Pantalon Femme - Large Chaud - Simili Cuir Etirable","44")).toBe(103);
  expect(l("Pantalon Femme - Classique Large - Gabardine Tailleur","42-L")).toBe(104);
  expect(l("Pantalon Femme - Large Taille Haute - John Smith","48")).toBe(112);
  expect(l("Pantalon Femme - Droit Taille Haute - Jean Étirable","42")).toBe(101);
  expect(l("Pantalon Femme - Casual Large - Crêpe Prada","XL")).toBe(108);
  expect(l("Pantalon Femme - Modèle inconnu","44")).toBe(null);});
});
