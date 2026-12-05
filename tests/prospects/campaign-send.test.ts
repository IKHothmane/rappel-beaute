import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  start: vi.fn(),
  claim: vi.fn(),
  suppressed: vi.fn(),
  sent: vi.fn(),
  failed: vi.fn(),
  skipped: vi.fn(),
  release: vi.fn(),
  complete: vi.fn(),
  send: vi.fn(),
  sending: vi.fn(),
  skipRecipients: vi.fn(),
}));

vi.mock("@/lib/db/prospect-campaigns", () => ({
  startCampaignIfDue: h.start,
  claimRecipients: h.claim,
  isSuppressed: h.suppressed,
  markRecipientSent: h.sent,
  markRecipientFailed: h.failed,
  markRecipientSkipped: h.skipped,
  releaseRecipients: h.release,
  isCampaignSending: h.sending,
  skipRecipients: h.skipRecipients,
  completeCampaignIfDone: h.complete,
  listDueCampaignIds: vi.fn(async () => ["pcmp_1"]),
}));
vi.mock("@/lib/email/send", () => ({
  EmailSendError: class EmailSendError extends Error {},
  isEmailConfigured: () => true,
  sendTransactionalEmail: h.send,
}));

import { sendCampaignBatch } from "@/lib/prospects/campaigns/send";

const campaign = { id: "pcmp_1", subject: "Pour {nom}", content: { headline: "H", intro: "I", message: "", ctaLabel: "Go" }, perRun: 50 };
const rec = (n: number) => ({ id: `pcrc_${n}`, email: `s${n}@exemple.ma`, name: `Salon ${n}` });

beforeEach(() => {
  vi.clearAllMocks();
  h.start.mockResolvedValue(campaign);
  h.suppressed.mockResolvedValue(false);
  h.complete.mockResolvedValue(false);
  h.sending.mockResolvedValue(true);
  h.send.mockResolvedValue({ messageId: "re_1" });
});

describe("envoi d'un lot de campagne", () => {
  it("envoie un e-mail personnalisé avec les en-têtes de désinscription et enregistre l'identifiant du message", async () => {
    h.claim.mockResolvedValue([rec(1)]);
    h.complete.mockResolvedValue(true);
    const res = await sendCampaignBatch("pcmp_1", { sleepMs: 0 });
    expect(res).toMatchObject({ sent: 1, failed: 0, completed: true });
    const mail = h.send.mock.calls[0][0];
    expect(mail.to).toBe("s1@exemple.ma");
    expect(mail.subject).toBe("Pour Salon 1");
    expect(mail.headers["List-Unsubscribe"]).toContain("/api/public/prospect-unsubscribe/?t=");
    expect(mail.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(mail.html).toContain("prospect-unsubscribe");
    expect(h.sent).toHaveBeenCalledWith("pcrc_1", "re_1");
  });

  it("ignore une adresse désinscrite entre-temps, sans rien envoyer", async () => {
    h.claim.mockResolvedValue([rec(1), rec(2)]);
    h.suppressed.mockResolvedValueOnce(true).mockResolvedValue(false);
    const res = await sendCampaignBatch("pcmp_1", { sleepMs: 0 });
    expect(res).toMatchObject({ sent: 1, skipped: 1 });
    expect(h.skipped).toHaveBeenCalledWith("pcrc_1", "suppressed");
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it("s'arrête après trois échecs consécutifs et remet le reste en file", async () => {
    h.claim.mockResolvedValue([rec(1), rec(2), rec(3), rec(4), rec(5)]);
    h.send.mockRejectedValue(new Error("down"));
    const res = await sendCampaignBatch("pcmp_1", { sleepMs: 0 });
    expect(res).toMatchObject({ sent: 0, failed: 3 });
    expect(res.stopped).toContain("interrompu");
    expect(h.release).toHaveBeenCalledWith(["pcrc_4", "pcrc_5"]);
    expect(h.send).toHaveBeenCalledTimes(3);
  });

  it("n'envoie plus rien dès que la campagne est annulée en cours de lot", async () => {
    h.claim.mockResolvedValue([rec(1), rec(2), rec(3)]);
    h.sending.mockResolvedValueOnce(true).mockResolvedValue(false);
    const res = await sendCampaignBatch("pcmp_1", { sleepMs: 0 });
    expect(res.sent).toBe(1);
    expect(res.stopped).toContain("annulée");
    expect(h.skipRecipients).toHaveBeenCalledWith(["pcrc_2", "pcrc_3"], "cancelled");
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it("un e-mail parti n'est jamais marqué « échoué » si l'écriture du statut échoue", async () => {
    h.claim.mockResolvedValue([rec(1)]);
    h.sent.mockRejectedValue(new Error("db down"));
    const res = await sendCampaignBatch("pcmp_1", { sleepMs: 0 });
    expect(res).toMatchObject({ sent: 1, failed: 0 });
    expect(h.failed).not.toHaveBeenCalled();
  });

  it("ne fait rien quand la campagne n'est pas à traiter (annulée, pas encore l'heure)", async () => {
    h.start.mockResolvedValue(null);
    const res = await sendCampaignBatch("pcmp_1", { sleepMs: 0 });
    expect(res).toMatchObject({ sent: 0, failed: 0, skipped: 0 });
    expect(h.claim).not.toHaveBeenCalled();
    expect(h.send).not.toHaveBeenCalled();
  });
});
