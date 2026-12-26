import { Wallet } from "lucide-react";
import { walletInstallPath, walletLabel, type LoyaltyWallet } from "@/lib/loyalty/wallet-choice";

/** Seules les plateformes configurées et compatibles avec ce téléphone sont proposées. */
export function LoyaltyWalletCta({ token, wallets, unavailable = false }: { token: string; wallets: LoyaltyWallet[]; unavailable?: boolean }) {
  if (!wallets.length && !unavailable) return null;
  return (
    <section aria-labelledby="loyalty-wallet-title" className="rounded-2xl border border-[#E7B9CD] bg-[#FFF8FB] p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#A83E70] text-white">
          <Wallet size={20} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 id="loyalty-wallet-title" className="!font-extrabold !tracking-normal text-lg text-[#43293A]">
            Gardez votre carte sur votre téléphone
          </h2>
          <p className="mt-1 text-sm text-[#6B5763]">
            Retrouvez votre carte et vos récompenses directement dans votre Wallet, sans application supplémentaire.
          </p>
        </div>
      </div>
      {unavailable && <p role="status" className="mt-3 rounded-xl bg-white p-3 text-sm text-[#6B5763]">Le Wallet est momentanément indisponible. Votre carte web et vos passages sont toujours conservés.</p>}
      <div className="mt-4 grid gap-2">
        {wallets.map((wallet) => (
          <a key={wallet} href={walletInstallPath(token,wallet)}
            className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-[#31242E] px-4 text-sm font-bold text-white transition hover:bg-[#50374A] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#3A2533]">
            <Wallet size={18} aria-hidden="true" /> Ajouter à {walletLabel(wallet)}
          </a>
        ))}
      </div>
    </section>
  );
}
