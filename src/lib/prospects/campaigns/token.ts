import { createHmac, timingSafeEqual } from "node:crypto";
import { deriveKey } from "@/lib/auth/crypto";
import { getSessionSecret } from "@/lib/auth/env";
import { publicAppOrigin } from "@/lib/site";

/**
 * Lien de désinscription : « <adresse en base64url>.<signature HMAC> ». Sans expiration (un lien ancien doit
 * toujours fonctionner) ; la signature empêche de désinscrire une adresse arbitraire.
 */
const PURPOSE = "prospect-unsubscribe:v1";
/** PROSPECT_UNSUBSCRIBE_SECRET (32 caractères minimum) si défini : les liens déjà envoyés survivent à une rotation de SESSION_SECRET. */
const rootSecret = () => {
  const dedicated = process.env.PROSPECT_UNSUBSCRIBE_SECRET?.trim();
  return dedicated && dedicated.length >= 32 ? dedicated : getSessionSecret();
};
const key = () => deriveKey(rootSecret(), PURPOSE);
const sign = (payload: string) => createHmac("sha256", key()).update(payload).digest("base64url");

export function signUnsubscribeToken(email: string): string {
  const payload = Buffer.from(email.trim().toLowerCase(), "utf8").toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** Adresse contenue dans un jeton valide, sinon null. */
export function verifyUnsubscribeToken(token: string): string | null {
  if (typeof token !== "string" || token.length > 600) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const email = Buffer.from(payload, "base64url").toString("utf8");
  return email && email.length <= 254 && email.includes("@") ? email : null;
}

export function unsubscribeUrlFor(email: string, origin = publicAppOrigin()): string {
  return `${origin.replace(/\/$/, "")}/api/public/prospect-unsubscribe/?t=${encodeURIComponent(signUnsubscribeToken(email))}`;
}
