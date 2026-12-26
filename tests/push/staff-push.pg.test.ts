import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client, type Pool } from "pg";
import { randomUUID, createECDH } from "node:crypto";
import { appPool, prepareRoles, rolesAdminUrl } from "../db/role-pools";
import { runAsJob, runInScope } from "@/lib/db/tenant-context";
import type { AppSessionUser } from "@/lib/auth/types";

const mock = vi.hoisted(() => ({ query: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/db/pool", () => ({ pool: { query: mock.query } }));
vi.mock("@/lib/push/vapid", () => ({ vapidCredentials: () => ({publicKey:"fake",privateKey:"fake",subject:"mailto:fixture@example.test"}) }));
vi.mock("web-push", () => ({ default: { sendNotification: mock.send } }));
import { enableStaffPush, disableStaffPush, getStaffPushSubscription, dispatchStaffPushes, parseStaffSubscription, staffPushPayload, eligibleStaffPushSession } from "@/lib/push/staff-push";

const curve = createECDH("prime256v1");
const p256dh = curve.generateKeys().toString("base64url");
const auth = Buffer.alloc(16,3).toString("base64url");
const subInput = (suffix: string) => parseStaffSubscription({endpoint:`https://fcm.googleapis.com/fcm/send/staff-push-fixture-${suffix}`,p256dh,auth,expirationTime:null})!;
const session = (org: string, user: string): AppSessionUser => ({
  id:user,organizationId:org,scope:"app",accountType:"ORGANIZATION",email:"fixture@example.test",
  firstName:"Fixture",lastName:"User",role:"OWNER",orgName:"Fixture",orgSlug:org,orgLogoUrl:null,
  mustChangePassword:false,sessionVersion:0,jti:randomUUID(),authAt:Math.floor(Date.now()/1000),
});
const adminUrl = rolesAdminUrl();

describe("Web Push institut — validation et confidentialité", () => {
  it("refuse des URL arbitraires, les clés invalides et les abonnements expirés", () => {
    expect(parseStaffSubscription({endpoint:"https://127.0.0.1/x",p256dh,auth})).toBeNull();
    expect(parseStaffSubscription({endpoint:subInput("a").endpoint,p256dh:"a".repeat(32),auth})).toBeNull();
    expect(parseStaffSubscription({endpoint:subInput("a").endpoint,p256dh,auth,expirationTime:1})).toBeNull();
    expect(subInput("valid")).not.toBeNull();
  });
  it("session persistante requise, payload générique uniquement", () => {
    const s=session("org","user");
    expect(eligibleStaffPushSession(s)).toBe(true);
    expect(eligibleStaffPushSession({...s,remember:false})).toBe(false);
    expect(eligibleStaffPushSession({...s,jti:undefined})).toBe(false);
    expect(JSON.parse(staffPushPayload())).toEqual({
      title:"Rappel Beauty",body:"Vous avez une nouvelle notification. Ouvrez votre application pour la consulter.",
      url:"/notifications/",tag:"rb-staff-notification",
    });
  });
});

describe.skipIf(!adminUrl)("Web Push institut — PostgreSQL réel, fournisseur simulé", () => {
  let client: Client;
  let pool: Pool;
  let restore: () => void;
  const a=session("staff_push_fixture_a","staff_push_fixture_user_a");
  const b=session("staff_push_fixture_b","staff_push_fixture_user_b");
  const same=session(a.organizationId,"staff_push_fixture_other");
  const tenant = <T,>(s:AppSessionUser, fn:()=>Promise<T>) => runInScope({kind:"tenant",organizationId:s.organizationId},fn);
  const job = () => runAsJob("staff push fixture",dispatchStaffPushes);
  const notification = async (s:AppSessionUser,id:string) => {
    await client.query(`INSERT INTO "Notification"(id,"organizationId","userId",type,title,message,"idempotencyKey","createdAt")
      VALUES($1,$2,$3,'SYSTEM','Confidentiel fixture','Ne pas transmettre',$1,NOW()+interval '1 millisecond')`,[id,s.organizationId,s.id]);
  };
  beforeAll(async () => {
    client=new Client({connectionString:adminUrl}); await client.connect();
    restore=await prepareRoles(client,adminUrl); pool=appPool(adminUrl);
    mock.query.mockImplementation((...args: [string, unknown[]?]) => pool.query(args[0],args[1]));
    mock.send.mockResolvedValue({statusCode:201});
    await client.query(`DELETE FROM "Organization" WHERE id IN ($1,$2)`,[a.organizationId,b.organizationId]);
    for (const s of [a,b]) await client.query(`INSERT INTO "Organization"(id,name,slug,"updatedAt") VALUES($1,'Fixture',$1,NOW())`,[s.organizationId]);
    for (const s of [a,b,same]) await client.query(`INSERT INTO "User"(id,"organizationId","firstName","lastName",role,"updatedAt") VALUES($1,$2,'Fixture','User','OWNER',NOW())`,[s.id,s.organizationId]);
  });
  afterAll(async()=>{
    await pool?.end();
    if(client){ await client.query(`DELETE FROM "SessionRevocation" WHERE "userId" IN ($1,$2,$3)`,[a.id,b.id,same.id]); await client.query(`DELETE FROM "Organization" WHERE id IN ($1,$2)`,[a.organizationId,b.organizationId]); await client.end(); }
    restore?.();
  });
  it("consentement, isolation entre instituts et entre utilisateurs, déduplication", async () => {
    const one=subInput("a"); const two=subInput("b");
    expect(await tenant(a,()=>enableStaffPush(a,one))).toBe(true);
    expect(await tenant(b,()=>enableStaffPush(b,two))).toBe(true);
    expect(await tenant(a,()=>getStaffPushSubscription(a,one.endpoint))).toBeTruthy();
    expect(await tenant(b,()=>getStaffPushSubscription(b,one.endpoint))).toBeNull();
    expect(await tenant(same,()=>getStaffPushSubscription(same,one.endpoint))).toBeNull();
    await expect(tenant(a,()=>pool.query('SELECT * FROM "StaffPushDelivery"'))).rejects.toMatchObject({code:"42501"});
    await expect(tenant(b,()=>pool.query('SELECT * FROM "StaffPushSubscription" WHERE "organizationId"=$1',[a.organizationId]))).resolves.toMatchObject({rows:[]});
    await notification(a,"staff_push_fixture_n_a"); await notification(same,"staff_push_fixture_n_other");
    expect(await job()).toBe(1);
    expect(mock.send).toHaveBeenCalledTimes(1);
    expect(mock.send.mock.calls[0][0].endpoint).toBe(one.endpoint);
    expect(mock.send.mock.calls[0][1]).not.toContain("Confidentiel");
    expect(await job()).toBe(0);
  });
  it("déconnexion, désactivation et expiration empêchent l’envoi",async()=>{
    await client.query(`INSERT INTO "SessionRevocation"(jti,kind,scope,"userId","organizationId","expiresAt") VALUES($1,'session','app',$2,$3,NOW()+interval '1 day')`,[a.jti,a.id,a.organizationId]);
    await notification(a,"staff_push_fixture_n_revoked");
    await tenant(b,()=>disableStaffPush(b,subInput("b").endpoint));
    await notification(b,"staff_push_fixture_n_disabled");
    expect(await job()).toBe(0);
    expect(mock.send).toHaveBeenCalledTimes(1);
  });
});
