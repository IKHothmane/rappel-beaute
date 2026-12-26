import { describe, expect, it, vi } from "vitest";
import { pool } from "@/lib/db/pool";
import { randomUUID } from "node:crypto";
const mock = vi.hoisted(() => ({signal:vi.fn(),tokens:vi.fn()}));
vi.mock("@/lib/loyalty/wallet-config", () => ({appleWalletConfigured:()=>true}));
vi.mock("@/lib/loyalty/apple-wallet-updates", () => ({signalApplePassUpdate:mock.signal}));
vi.mock("@/lib/loyalty/apple-wallet-store", () => ({pushTokensForPass:mock.tokens,removeAppleDevice:vi.fn()}));
import { publishApplePassUpdates } from "@/lib/loyalty/apple-wallet-sync";

describe.skipIf(!process.env.DATABASE_URL || !/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL))("PassKit : lots de cartes sans plafond permanent",()=>{
  it("ignore les 55 anciennes cartes non modifiées et atteint la suivante",async()=>{
    const prefix="wallet_batch_"+randomUUID();
    const org=prefix+"_org",device=prefix+"_device";
    mock.signal.mockResolvedValue(200);
    mock.tokens.mockResolvedValue([{deviceId:device,pushToken:"fixture"}]);
    try {
      await pool.query(`INSERT INTO "Organization"(id,name,slug,"updatedAt") VALUES($1,'Fixture',$1,NOW())`,[org]);
      await pool.query(`INSERT INTO "Customer"(id,"organizationId","firstName","lastName",phone,"updatedAt")
        SELECT $1||'_c'||g,$2,'Fixture','Wallet','06'||lpad(g::text,8,'0'),NOW() FROM generate_series(1,56) g`,[prefix,org]);
      await pool.query(`INSERT INTO "LoyaltyCard"(id,"organizationId","customerId","publicToken","updatedAt")
        SELECT $1||'_card'||g,$2,$1||'_c'||g,'RBLOY_'||translate(upper(substr(md5($1||g),1,18)),'01','XY'),
          CASE WHEN g=56 THEN NOW()-interval '1 hour' ELSE NOW()-interval '2 days' END FROM generate_series(1,56) g`,[prefix,org]);
      await pool.query(`INSERT INTO "AppleWalletPass"(id,"organizationId","loyaltyCardId","serialNumber","authenticationToken","updatedAt")
        SELECT $1||'_p'||g,$2,c.id,c."publicToken",'fixture-test-token',NOW()-interval '1 day'
        FROM generate_series(1,56) g JOIN "LoyaltyCard" c ON c.id=$1||'_card'||g`,[prefix,org]);
      await pool.query(`INSERT INTO "AppleWalletDevice"(id,"deviceLibraryIdentifier","pushToken","updatedAt") VALUES($1,$1,'fixture',NOW())`,[device]);
      await pool.query(`INSERT INTO "AppleWalletRegistration"(id,"passId","deviceId")
        SELECT $1||'_r'||g,$1||'_p'||g,$2 FROM generate_series(1,56) g`,[prefix,device]);
      await publishApplePassUpdates();
      expect(mock.tokens).toHaveBeenCalledWith(prefix+"_p56");
      expect(mock.tokens.mock.calls.filter(([id])=>String(id).startsWith(prefix))).toEqual([[prefix+"_p56"]]);
      expect(mock.signal).toHaveBeenCalled();
      const marked=await pool.query(`SELECT count(*)::int AS n FROM "AppleWalletPass" WHERE "organizationId"=$1 AND "updatedAt">NOW()-interval '1 minute'`,[org]);
      expect(marked.rows[0].n).toBe(1);
    } finally {
      await pool.query(`DELETE FROM "Organization" WHERE id=$1`,[org]);
      await pool.query(`DELETE FROM "AppleWalletDevice" WHERE id=$1`,[device]);
    }
  });
});
