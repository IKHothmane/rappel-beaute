import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { GET as frameGet } from "@/app/api/public/assistant/frame/route";

/** Régression A-1 : `publicId` est repris dans un <script> inline, il ne doit jamais pouvoir en sortir. */
describe("cadre de l'assistant : publicId hostile", () => {
  const hostile = [
    "</script><script>alert(1)</script>",
    "pub_x\u2028alert(1)",
    '";alert(1);//',
    "<!--<script>",
  ];

  it.each(hostile)("n'injecte pas %j dans la page", async (value) => {
    const url = `http://localhost:3000/api/public/assistant/frame/?publicId=${encodeURIComponent(value)}`;
    const res = await frameGet(new NextRequest(url));
    const html = await res.text();
    expect(html).not.toContain("</script><script>alert");
    expect(html).not.toContain("alert(1)");
    expect(html).toContain("const publicId = \"\";");
  });
});
