import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";

/** Régression A-13 : AES-GCM exige un tag de 16 octets ; un tag tronqué est refusé. */
beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", "encryption-key-for-tests-0123456789");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("chiffrement des secrets : longueur du tag GCM", () => {
  it("relit une valeur chiffrée normalement", () => {
    const stored = encryptSecret("jeton-de-test", "aad-test");
    expect(decryptSecret(stored, "aad-test")).toBe("jeton-de-test");
  });

  it("refuse un tag tronqué même si la valeur est reconnue", () => {
    const stored = encryptSecret("jeton-de-test", "aad-test");
    const parts = stored.split(".");
    const tagIndex = parts.length - 2;
    parts[tagIndex] = Buffer.from(parts[tagIndex], "base64url").subarray(0, 4).toString("base64url");
    expect(() => decryptSecret(parts.join("."), "aad-test")).toThrow("CIPHER_INVALID");
  });
});
