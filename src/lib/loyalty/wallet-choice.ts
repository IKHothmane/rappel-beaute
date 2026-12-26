/** Choix du Wallet : toujours après une action explicite, jamais un téléchargement au simple scan. */
export type LoyaltyWallet = "apple" | "google";
export type WalletAvailability = { apple: boolean; google: boolean };

export function walletPlatform(userAgent: string): LoyaltyWallet | null {
  if (/iPhone|iPad|iPod/i.test(userAgent) || /Macintosh.*Mobile/i.test(userAgent)) return "apple";
  if (/Android/i.test(userAgent)) return "google";
  return null;
}

/** Ne propose pas Google Wallet à un iPhone si Apple Wallet n'est pas configuré, ni l'inverse. */
export function availableWallets(userAgent: string, availability: WalletAvailability): LoyaltyWallet[] {
  const platform = walletPlatform(userAgent);
  if (platform) return availability[platform] ? [platform] : [];
  return (["apple", "google"] as const).filter((wallet) => availability[wallet]);
}

/** Ancien lien /google/ conservé pour les cartes déjà distribuées ; sélection explicite prioritaire. */
export function resolveWalletChoice(requested: string | null, userAgent: string, availability: WalletAvailability): LoyaltyWallet | null {
  if (requested !== null) return (requested === "apple" || requested === "google") && availability[requested] ? requested : null;
  const platform = walletPlatform(userAgent);
  if (platform) return availability[platform] ? platform : null;
  // Le lien historique fonctionne aussi depuis un navigateur connecté à Google.
  return availability.google ? "google" : availability.apple ? "apple" : null;
}

export function walletLabel(wallet: LoyaltyWallet) {
  return wallet === "apple" ? "Apple Wallet" : "Google Wallet";
}

export function walletInstallPath(token: string, wallet: LoyaltyWallet) {
  return `/carte/${encodeURIComponent(token)}/google/?wallet=${wallet}`;
}

export function validGoogleWalletSaveLink(value: string | null): value is string {
  return typeof value === "string" && /^https:\/\/pay\.google\.com\/gp\/v\/save\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
}
