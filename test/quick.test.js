import { describe, it, expect } from "vitest";
import { quickRepliesFor as q } from "../app/services/quick-replies.server.js";
describe("boutons", () => {
  it("type", () => expect(q("Quel type de pantalon : classique ou casual / sport ?", {})[1]).toBe("Casual / Sport"));
  it("coupe", () => expect(q("Quelle coupe : droite ou large ?", {})).toContain("Étroite"));
  it("couleur", () => expect(q("Quelle couleur ?", {})[0]).toBe("Noir"));
  it("taille", () => expect(q("Votre taille ?", {})).toContain("44"));
  it("mesures -> rien", () => expect(q("Quel est votre tour de hanches et votre tour de taille en cm ?", {})).toEqual([]));
  it("choix taille inconnue", () => expect(q("Pas de souci 😊 Je calcule votre taille avec vos mesures, ou vous préférez voir les modèles d'abord ?", {})).toEqual(["Calculer ma taille", "Voir les modèles"]));
  it("choix taille darija", () => expect(q("ماشي مشكل 😊 نحسب ليك المقاس من القياسات ديالك، ولا بغيتي تشوفي الموديلات أولا؟", { langue: "darija" })).toEqual(["نحسب المقاس", "نشوف الموديلات"]));
  it("darija coupe", () => expect(q("شمن قصة: واسع، ديريكت ولا ضيق؟", { langue: "darija" })[0]).toBe("واسع"));
  it("après cartes", () => expect(q("Lequel vous plaît ? 😊", { produitsAffiches: true })).toContain("Autres couleurs"));
  it("saison", () => expect(q("Pour quelle saison : hiver, demi-saison ou été ?", {})).toContain("Demi-saison"));
  it("autre couleur -> autres teintes", () => expect(q("Quelle couleur ?", { dernierMessage: "Autres couleurs" })).toContain("Rose"));
});
