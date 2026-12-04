import { describe, expect, it } from "vitest";
import {
  MAX_PUSH_SUBSCRIPTIONS_PER_CUSTOMER,
  PUSH_SEND_TIMEOUT_MS,
  validPushEndpoint,
} from "@/lib/push/eligibility";

/** Y-7 : l'endpoint d'un abonnement est appelé par le serveur ; seuls les services push connus sont admis. */
describe("validPushEndpoint : liste blanche des services push", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/dX3abcDEFghi:APA91bExampleTokenValue",
    "https://fcm.googleapis.com:443/wp/ExampleTokenValueForChrome1234567890",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAAABexampletoken1234567890",
    "https://updates-autopush.push.services.mozilla.com/wpush/v2/gAAAAABexampletoken1234",
    "https://web.push.apple.com/QGexampleSafariToken1234567890abcdefghij",
    "https://api.push.apple.com/3/device/abcdef0123456789abcdef0123456789",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAAexampletoken1234567890",
    "https://db5p.notify.windows.com/w/?token=BQYAAAexampletoken1234567890",
    "https://FCM.GoogleAPIs.com/fcm/send/MajusculesAcceptees123456789",
  ])("accepte %s", (endpoint) => {
    expect(validPushEndpoint(endpoint)).toBe(true);
  });

  it.each([
    ["http", "http://fcm.googleapis.com/fcm/send/abcdefghijklmnop"],
    ["hôte inconnu", "https://push.example/abonnement-inconnu-123"],
    ["domaine nu push.apple.com", "https://push.apple.com/3/device/abcdefghijklmnop"],
    ["suffixe collé", "https://evilpush.apple.com.attacker.test/abcdefghijklmnop"],
    ["préfixe collé", "https://notfcm.googleapis.com/fcm/send/abcdefghijklmnop"],
    ["sous-domaine d'un hôte exact", "https://evil.fcm.googleapis.com/fcm/send/abcdefghijklmnop"],
    ["IPv4 littérale", "https://127.0.0.1/fcm/send/abcdefghijklmnop"],
    ["IPv4 réseau interne", "https://169.254.169.254/latest/meta-data/abcdef"],
    ["IPv6 littérale", "https://[::1]/fcm/send/abcdefghijklmnop"],
    ["IPv4 en décimal", "https://2130706433/fcm/send/abcdefghijklmnop"],
    ["localhost", "https://localhost/fcm/send/abcdefghijklmnop"],
    ["port non standard", "https://fcm.googleapis.com:8443/fcm/send/abcdefghijklmnop"],
    ["identifiants dans l'URL", "https://user:pass@fcm.googleapis.com/fcm/send/abcdefghijklmnop"],
    ["identifiant détournant l'hôte", "https://fcm.googleapis.com@attacker.test/fcm/send/abcdefghijklmnop"],
    ["antislash", "https://attacker.test\\@fcm.googleapis.com/fcm/send/abcdefghijklmnop"],
    ["espace", "https://fcm.googleapis.com/fcm/send/abc defghijklmnop"],
    ["schéma javascript", "javascript://fcm.googleapis.com/%0aalert(1)//abcdefghij"],
    ["trop long", `https://fcm.googleapis.com/${"a".repeat(2000)}`],
  ])("refuse : %s", (_label, endpoint) => {
    expect(validPushEndpoint(endpoint)).toBe(false);
  });

  it("refuse les valeurs qui ne sont pas du texte", () => {
    for (const value of [null, undefined, 42, {}, ["https://fcm.googleapis.com/fcm/send/abcdefghij"]]) {
      expect(validPushEndpoint(value)).toBe(false);
    }
  });

  it("fixe un plafond d'abonnements par cliente et un délai d'envoi", () => {
    expect(MAX_PUSH_SUBSCRIPTIONS_PER_CUSTOMER).toBe(5);
    expect(PUSH_SEND_TIMEOUT_MS).toBe(10_000);
  });
});
