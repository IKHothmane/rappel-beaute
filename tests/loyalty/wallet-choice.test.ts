import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { availableWallets, resolveWalletChoice, walletInstallPath, validGoogleWalletSaveLink } from "@/lib/loyalty/wallet-choice";
import { directEnrollPage } from "@/app/(marketing)/carte/rejoindre/[token]/join-pages";
const mock = vi.hoisted(() => ({
  appleConfigured: vi.fn(), googleConfigured: vi.fn(), session: vi.fn(), apple: vi.fn(), google: vi.fn(),
  preview: vi.fn(), joinSession: vi.fn(), apply: vi.fn(),
}));
vi.mock("@/lib/http/route-scope", () => ({ publicRoute: (handler: unknown) => handler }));
vi.mock("@/lib/loyalty/wallet-config", () => ({appleWalletConfigured:mock.appleConfigured,googleWalletConfigured:mock.googleConfigured}));
vi.mock("@/lib/loyalty/customer-session", () => ({getLoyaltyCardSession:mock.session,resolveLoyaltyJoinSession:mock.joinSession,applyLoyaltySession:mock.apply}));
vi.mock("@/lib/loyalty/apple-wallet", () => ({createAppleWalletPass:mock.apple}));
vi.mock("@/lib/loyalty/google-wallet", () => ({createGoogleWalletSaveUrl:mock.google}));
vi.mock("@/lib/loyalty/join-qr", () => ({previewJoinQr:mock.preview,isPlaceholderPhone:(p:string)=>p.startsWith("WL")}));
import { GET as walletGET } from "@/app/(marketing)/carte/[token]/google/route";
import { GET as joinGET } from "@/app/(marketing)/carte/rejoindre/[token]/route";

const token="RBLOY_ABCDEFGH";
const joinToken="RBJOIN_ABCDEFGH";
const both={apple:true,google:true};
const url="https://pay.google.com/gp/v/save/aaa.bbb.ccc";
const iPhone="Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";
const android="Mozilla/5.0 (Linux; Android 14; Pixel 9)";
const request = (wallet:string|null,agent=iPhone) => new NextRequest("https://rappelbeauty.com/carte/"+token+"/google/"+(wallet===null?"":"?wallet="+encodeURIComponent(wallet)),{headers:{"user-agent":agent}});
const joinRequest=(query="",agent=iPhone)=>new NextRequest("https://rappelbeauty.com/carte/rejoindre/"+joinToken+"/"+query,{headers:{"user-agent":agent}});

beforeEach(()=>{
  vi.resetAllMocks();
  mock.appleConfigured.mockReturnValue(true);mock.googleConfigured.mockReturnValue(true);
  mock.session.mockResolvedValue({customerId:"fixture-customer"});
  mock.apple.mockResolvedValue(Buffer.from("PKtest"));
  mock.google.mockResolvedValue(url);
  mock.preview.mockResolvedValue({organizationId:"fixture-org",organizationName:"Institut de test",active:true});
  mock.joinSession.mockResolvedValue(null);
});

describe("Choix Wallet",()=>{
  it("sélectionne le bon téléphone, y compris iPad et option web",()=>{
    expect(availableWallets(iPhone,both)).toEqual(["apple"]);
    expect(availableWallets(android,both)).toEqual(["google"]);
    expect(availableWallets("Mozilla Macintosh Mobile/15E148",both)).toEqual(["apple"]);
    expect(availableWallets("desktop",both)).toEqual(["apple","google"]);
    expect(availableWallets(iPhone,{apple:false,google:true})).toEqual([]);
    expect(availableWallets(android,{apple:true,google:false})).toEqual([]);
    expect(resolveWalletChoice(null,iPhone,{apple:false,google:true})).toBeNull();
    expect(resolveWalletChoice("bad",android,both)).toBeNull();
    expect(walletInstallPath(token,"apple")).toBe("/carte/"+token+"/google/?wallet=apple");
  });
  it("n'accepte que les liens Google de sauvegarde signés",()=>{
    expect(validGoogleWalletSaveLink(url)).toBe(true);
    for(const invalid of [null,"https://pay.google.com.evil.test/gp/v/save/a.b.c","https://pay.google.com/gp/v/save/a.b.c?evil=1","https://evil.test"])expect(validGoogleWalletSaveLink(invalid)).toBe(false);
  });
});

describe("QR d'adhésion et ajout au Wallet",()=>{
  it("affiche uniquement le choix disponible et garde la création web",async()=>{
    const apple = await joinGET(joinRequest(),{params:{token:joinToken}});
    const appleHtml=await apple.text();
    expect(appleHtml).toContain("Créer et ajouter à Apple Wallet");
    expect(appleHtml).not.toContain('data-wallet="google"');
    expect(appleHtml).toContain("Créer ma carte sur le web");
    const google=await joinGET(joinRequest("",android),{params:{token:joinToken}});
    expect(await google.text()).toContain("Créer et ajouter à Google Wallet");
    mock.appleConfigured.mockReturnValue(false);
    const unavailable=await joinGET(joinRequest(),{params:{token:joinToken}});
    const noWallet=await unavailable.text();
    expect(noWallet).not.toContain('data-wallet="google"');
    expect(noWallet).not.toContain('data-wallet="apple"');
    expect(noWallet).toContain("Créer ma carte");
  });
  it("ne crée pas une carte au scan, retrouve une session et conserve la récupération assistée",async()=>{
    mock.joinSession.mockResolvedValue({customerId:"c",phone:"0612345678",cardToken:token});
    const existing=await joinGET(joinRequest(),{params:{token:joinToken}});
    expect(existing.status).toBe(307);
    expect(existing.headers.get("location")).toBe("/carte/"+token+"/");
    expect(mock.apple).not.toHaveBeenCalled();
    expect(mock.google).not.toHaveBeenCalled();
    mock.joinSession.mockResolvedValue(null);
    const recover=await joinGET(joinRequest("?mode=recover"),{params:{token:joinToken}});
    expect(await recover.text()).toContain("Obtenir mon code de vérification");
  });
  it("lien explicite Apple renvoie un pass signé, lien Google redirige vers Google",async()=>{
    const apple=await walletGET(request("apple"),{params:{token}});
    expect(apple.status).toBe(200);
    expect(apple.headers.get("content-type")).toBe("application/vnd.apple.pkpass");
    expect(mock.apple).toHaveBeenCalledWith(token,"fixture-customer");
    const google=await walletGET(request("google",android),{params:{token}});
    expect(google.status).toBe(307);
    expect(google.headers.get("location")).toBe(url);
    expect(google.headers.get("cache-control")).toBe("no-store");
    expect(google.headers.get("referrer-policy")).toBe("no-referrer");
    expect(mock.google).toHaveBeenCalledWith(token,"https://rappelbeauty.com","fixture-customer");
  });
  it("ne délivre jamais une carte sans session et n'envoie pas un iPhone vers Google faute d'Apple",async()=>{
    mock.session.mockResolvedValueOnce(null);
    const noSession=await walletGET(request("google"),{params:{token}});
    expect(noSession.headers.get("location")).toBe("https://rappelbeauty.com/carte/"+token+"/");
    expect(mock.google).not.toHaveBeenCalled();
    mock.appleConfigured.mockReturnValue(false);
    const failed=await walletGET(request(null),{params:{token}});
    expect(failed.headers.get("location")).toContain("?wallet=unavailable");
    expect(mock.apple).not.toHaveBeenCalled();
    expect(mock.google).not.toHaveBeenCalled();
    mock.google.mockResolvedValue("https://evil.test");
    const bad=await walletGET(request("google",android),{params:{token}});
    expect(bad.headers.get("location")).toContain("?wallet=unavailable");
  });
  it("la page d'inscription ne lance le Wallet qu'après une action explicite",()=>{
    const html=directEnrollPage({token:joinToken,organizationName:"Institut",wallets:["apple"]});
    expect(html).toContain('data-wallet="apple"');
    expect(html).toContain("event.submitter");
    expect(html).toContain('location.assign(destination)');
    expect(html).toContain('id="card-link"');
    expect(html).toContain('href="?mode=recover"');
    const js=/<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
    expect(()=>new Function(js)).not.toThrow();
  });
});
