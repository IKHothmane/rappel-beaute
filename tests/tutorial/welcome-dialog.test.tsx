import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TutorialDialog } from "@/components/tutorial/tutorial-dialog";

const html = renderToStaticMarkup(<TutorialDialog onStart={() => undefined} onClose={() => undefined} />);

describe("carte de bienvenue", () => {
  it("annonce qu'elle ne s'affiche qu'une fois et comment lancer le tutoriel ensuite", () => {
    expect(html).toContain("Bienvenue sur Rappel Beauty !");
    expect(html).toContain("ne s’affiche qu’une");
    expect(html).toContain("« Revoir le tutoriel »");
  });

  it("propose « Fermer » et « Commencer », sans promesse de reproposition ni mode reprise", () => {
    const labels = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);
    expect(labels).toEqual(["Fermer", "Commencer"]);
    expect(html).not.toMatch(/Plus tard|Reprenons|Reprendre/);
  });
});
