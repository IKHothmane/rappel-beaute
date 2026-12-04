import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
// Lecteur plafonné existant (réutilisé, non modifié).
import { readBodyBytesCapped } from "@/lib/auth/auth-route-utils";

/** Plafond d'un corps JSON public (réservation, commande, avis, événement, abonnement push). */
export const PUBLIC_JSON_MAX_BYTES = 64 * 1024;

/**
 * Lit un formulaire (multipart ou urlencoded) avec un plafond d'octets appliqué pendant la lecture, puis le
 * décode. 413 au-delà du plafond ; 400 si le type de contenu ou le formulaire est invalide.
 */
export async function readCappedFormData(
  request: NextRequest | Request,
  maxBytes: number,
): Promise<{ ok: true; form: FormData } | { ok: false; response: NextResponse }> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^(multipart\/form-data|application\/x-www-form-urlencoded)\b/i.test(contentType)) {
    return { ok: false, response: NextResponse.json({ error: "Formulaire invalide." }, { status: 400 }) };
  }
  const bytes = await readBodyBytesCapped(request, maxBytes);
  if (!bytes) {
    return { ok: false, response: NextResponse.json({ error: "Requête trop volumineuse." }, { status: 413 }) };
  }
  try {
    const form = await new Response(bytes as BodyInit, { headers: { "content-type": contentType } }).formData();
    return { ok: true, form };
  } catch {
    return { ok: false, response: NextResponse.json({ error: "Formulaire invalide." }, { status: 400 }) };
  }
}

/** Plafond d'un corps d'abonnement push (endpoint 2000 caractères + clés + préférences). */
export const PUSH_BODY_MAX_BYTES = 8 * 1024;

export type PublicJsonBody =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; response: NextResponse };

/**
 * Lit un corps JSON objet avec un plafond d'octets appliqué PENDANT la lecture, avant tout traitement.
 * 413 au-delà du plafond ; 400 pour un JSON invalide, `null`, un tableau ou un scalaire (jamais 500).
 */
export async function readPublicJson(
  request: NextRequest | Request,
  maxBytes = PUBLIC_JSON_MAX_BYTES,
): Promise<PublicJsonBody> {
  const bytes = await readBodyBytesCapped(request, maxBytes);
  if (!bytes) {
    return { ok: false, response: NextResponse.json({ error: "Requête trop volumineuse." }, { status: 413 }) };
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, response: NextResponse.json({ error: "Requête invalide." }, { status: 400 }) };
  }
}
