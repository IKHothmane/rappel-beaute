export type AppRole =
  | "OWNER"
  | "MANAGER"
  | "STAFF"
  | "CASHIER"
  | "ACCOUNTANT";

const APP_ROLES: AppRole[] = ["OWNER", "MANAGER", "STAFF", "CASHIER", "ACCOUNTANT"];

export function isAppRole(role: string | undefined | null): role is AppRole {
  return Boolean(role && APP_ROLES.includes(role as AppRole));
}

type AccessLevel = "write" | "read" | "limited" | "none";

export type AppFeature =
  | "agenda"
  | "customers"
  | "services"
  | "staff"
  | "resources"
  | "stock"
  | "cash-register"
  | "expenses"
  | "commissions"
  | "loyalty"
  | "promotions"
  | "whatsapp"
  | "reactivation"
  | "marketing"
  | "reviews"
  | "analytics"
  | "settings"
  | "support"
  | "ai";

/** Matrice V1 — permissions métier par rôle */
export const FEATURE_ACCESS: Record<AppRole, Record<AppFeature, AccessLevel>> = {
  OWNER: {
    agenda: "write",
    customers: "write",
    services: "write",
    staff: "write",
    resources: "write",
    stock: "write",
    "cash-register": "write",
    expenses: "write",
    commissions: "write",
    loyalty: "write",
    promotions: "write",
    whatsapp: "write",
    reactivation: "write",
    marketing: "write",
    reviews: "write",
    analytics: "write",
    settings: "write",
    support: "write",
    ai: "write",
  },
  MANAGER: {
    agenda: "write",
    customers: "write",
    services: "write",
    staff: "write",
    resources: "write",
    stock: "write",
    "cash-register": "write",
    expenses: "write",
    commissions: "read",
    loyalty: "write",
    promotions: "write",
    whatsapp: "write",
    reactivation: "write",
    marketing: "write",
    reviews: "write",
    analytics: "write",
    settings: "limited",
    support: "write",
    ai: "write",
  },
  STAFF: {
    agenda: "write",
    customers: "limited",
    services: "read",
    staff: "read",
    resources: "read",
    stock: "none",
    "cash-register": "none",
    expenses: "none",
    commissions: "limited",
    loyalty: "limited",
    promotions: "read",
    whatsapp: "limited",
    reactivation: "limited",
    marketing: "limited",
    reviews: "limited",
    analytics: "limited",
    settings: "none",
    support: "limited",
    ai: "limited",
  },
  CASHIER: {
    agenda: "none",
    customers: "read",
    services: "read",
    staff: "limited",
    resources: "none",
    stock: "none",
    "cash-register": "write",
    expenses: "limited",
    commissions: "none",
    loyalty: "limited",
    promotions: "limited",
    whatsapp: "none",
    reactivation: "none",
    marketing: "none",
    reviews: "none",
    analytics: "limited",
    settings: "none",
    support: "none",
    ai: "limited",
  },
  ACCOUNTANT: {
    agenda: "read",
    customers: "read",
    services: "read",
    staff: "read",
    resources: "read",
    stock: "read",
    "cash-register": "read",
    expenses: "read",
    commissions: "read",
    loyalty: "read",
    promotions: "read",
    whatsapp: "none",
    reactivation: "none",
    marketing: "read",
    reviews: "read",
    analytics: "write",
    settings: "none",
    support: "none",
    ai: "write",
  },
};

export const ROLE_LABEL: Record<AppRole, string> = {
  OWNER: "Propriétaire",
  MANAGER: "Responsable",
  STAFF: "Employée",
  CASHIER: "Caisse",
  ACCOUNTANT: "Comptable",
};

/** Visibilité sidebar — dérivée de la matrice + modules transverses */
const ROLE_NAV: Record<AppRole, string[]> = {
  OWNER: ["*"],
  MANAGER: ["*"],
  STAFF: [
    "dashboard",
    "agenda",
    "salon-3d",
    "customers",
    "staff",
    "resources",
    "loyalty",
    "promotions",
    "whatsapp",
    "waiting-list",
    "reactivation",
    "marketing",
    "reviews",
    "analytics",
    "notifications",
    "support",
    "ai",
    "profile",
    "security",
  ],
  CASHIER: [
    "dashboard",
    "customers",
    "cash-register",
    "payments",
    "invoices",
    "expenses",
    "loyalty",
    "promotions",
    "gift-cards",
    "analytics",
    "ai",
    "notifications",
    "profile",
    "security",
  ],
  ACCOUNTANT: [
    "dashboard",
    "agenda",
    "customers",
    "staff",
    "products",
    "stock",
    "inventory",
    "cash-register",
    "payments",
    "expenses",
    "invoices",
    "loyalty",
    "promotions",
    "gift-cards",
    "analytics",
    "reports",
    "ai",
    "notifications",
    "profile",
    "security",
  ],
};

const NAV_FEATURE: Record<string, AppFeature | null> = {
  agenda: "agenda",
  planning: "agenda",
  "salon-3d": "resources",
  customers: "customers",
  services: "services",
  staff: "staff",
  resources: "resources",
  inventory: "stock",
  products: "stock",
  stock: "stock",
  purchases: "stock",
  suppliers: "stock",
  "cash-register": "cash-register",
  pos: "cash-register",
  ventes: "cash-register",
  payments: "cash-register",
  invoices: "cash-register",
  expenses: "expenses",
  commissions: "commissions",
  loyalty: "loyalty",
  promotions: "promotions",
  "gift-cards": "promotions",
  whatsapp: "whatsapp",
  "waiting-list": "agenda",
  reactivation: "reactivation",
  "post-visit": "marketing",
  marketing: "marketing",
  reviews: "reviews",
  analytics: "analytics",
  reports: "analytics",
  settings: "settings",
  users: "settings",
  support: "support",
  ai: "ai",
};

export function getFeatureAccess(role: AppRole, feature: AppFeature): AccessLevel {
  return FEATURE_ACCESS[role][feature] ?? "none";
}

export function canReadFeature(role: AppRole, feature: AppFeature): boolean {
  const level = getFeatureAccess(role, feature);
  return level === "read" || level === "write" || level === "limited";
}

export function canWriteFeature(role: AppRole, feature: AppFeature): boolean {
  return getFeatureAccess(role, feature) === "write";
}

/** STAFF : écriture limitée (pas marketing / champs admin) */
export function canWriteFeatureLimited(role: AppRole, feature: AppFeature): boolean {
  const level = getFeatureAccess(role, feature);
  return level === "write" || level === "limited";
}

export function canEditCustomerMarketing(role: AppRole): boolean {
  return getFeatureAccess(role, "customers") === "write";
}

/** Modification des prix de prestations — OWNER / MANAGER uniquement */
export function canEditServicePrice(role: AppRole): boolean {
  return getFeatureAccess(role, "services") === "write";
}

export function canWriteStaff(role: AppRole): boolean {
  return getFeatureAccess(role, "staff") === "write";
}

export function canWriteResources(role: AppRole): boolean {
  return getFeatureAccess(role, "resources") === "write";
}

export function canWriteStock(role: AppRole): boolean {
  return getFeatureAccess(role, "stock") === "write";
}

export function canWriteCashRegister(role: AppRole): boolean {
  return getFeatureAccess(role, "cash-register") === "write";
}

export function canWriteExpenses(role: AppRole): boolean {
  return getFeatureAccess(role, "expenses") === "write";
}

/** Création : OWNER/MANAGER (write) + CASHIER (limited) */
export function canCreateExpense(role: AppRole): boolean {
  const level = getFeatureAccess(role, "expenses");
  return level === "write" || level === "limited";
}

export function canArchiveExpense(role: AppRole): boolean {
  return getFeatureAccess(role, "expenses") === "write";
}

/**
 * Remboursement : OWNER/MANAGER libre ; CASHIER jusqu'au seuil (200), cumulé par paiement :
 * `alreadyRefunded` est le total déjà remboursé sur le paiement d'origine.
 */
export function canCreateRefund(role: AppRole, amount: number, alreadyRefunded = 0): boolean {
  if (role === "OWNER" || role === "MANAGER") return true;
  if (role === "CASHIER") {
    return Math.round((Math.max(0, alreadyRefunded) + amount) * 100) / 100 <= 200;
  }
  return false;
}

/** Prix, acompte et promotion d'un rendez-vous fixés librement : OWNER/MANAGER. Les autres rôles suivent le catalogue. */
export function canSetAppointmentPricing(role: AppRole): boolean {
  return role === "OWNER" || role === "MANAGER";
}

/** Annulation d'une facture, remise manuelle sur facture, remise libre au POS : OWNER/MANAGER. */
export function canManageInvoiceAdjustments(role: AppRole): boolean {
  return role === "OWNER" || role === "MANAGER";
}

/** Codes complets des cartes cadeaux (valeur au porteur) : OWNER/MANAGER. */
export function canViewGiftCardCodes(role: AppRole): boolean {
  return role === "OWNER" || role === "MANAGER";
}

export function canViewStaffCommissions(role: AppRole): boolean {
  return canReadFeature(role, "commissions");
}

/** Module /commissions — OWNER write ; MANAGER/ACCOUNTANT read ; STAFF limited (soi) */
export function canWriteCommissions(role: AppRole): boolean {
  return getFeatureAccess(role, "commissions") === "write";
}

export function canCloseCommissionPeriod(role: AppRole): boolean {
  return role === "OWNER";
}

export function canExportCommissions(role: AppRole): boolean {
  return (
    getFeatureAccess(role, "commissions") === "write" ||
    getFeatureAccess(role, "commissions") === "read" ||
    role === "ACCOUNTANT"
  );
}

export function canWriteLoyalty(role: AppRole): boolean {
  return getFeatureAccess(role, "loyalty") === "write";
}

/** Caisse peut utiliser / voir récompenses (limited) */
export function canRedeemLoyalty(role: AppRole): boolean {
  const level = getFeatureAccess(role, "loyalty");
  return level === "write" || level === "limited";
}

export function canWritePromotions(role: AppRole): boolean {
  return getFeatureAccess(role, "promotions") === "write";
}

/** Envoi / marquer envoyé — OWNER, MANAGER, STAFF */
export function canSendWhatsapp(role: AppRole): boolean {
  const level = getFeatureAccess(role, "whatsapp");
  return level === "write" || level === "limited";
}

/** Modèles WhatsApp — OWNER / MANAGER */
export function canWriteWhatsappTemplates(role: AppRole): boolean {
  return getFeatureAccess(role, "whatsapp") === "write";
}

export function canSendReactivation(role: AppRole): boolean {
  const level = getFeatureAccess(role, "reactivation");
  return level === "write" || level === "limited";
}

export function canWriteReactivationSettings(role: AppRole): boolean {
  return getFeatureAccess(role, "reactivation") === "write";
}

export function canWriteCampaigns(role: AppRole): boolean {
  return getFeatureAccess(role, "marketing") === "write";
}

export function canPrepareCampaigns(role: AppRole): boolean {
  const level = getFeatureAccess(role, "marketing");
  return level === "write" || level === "limited";
}

export function canSendReviews(role: AppRole): boolean {
  const level = getFeatureAccess(role, "reviews");
  return level === "write" || level === "limited";
}

export function canManageReviewSettings(role: AppRole): boolean {
  return getFeatureAccess(role, "reviews") === "write";
}

/** Lier / délier Google Calendar — propriétaire et gérante */
export function canManageGoogleCalendar(role: AppRole): boolean {
  return role === "OWNER" || role === "MANAGER";
}

export type AnalyticsScope = "full" | "staff_self" | "cash_only";

export function getAnalyticsScope(role: AppRole): AnalyticsScope | null {
  const level = getFeatureAccess(role, "analytics");
  if (level === "none") return null;
  if (level === "write" || level === "read") return "full";
  if (role === "STAFF") return "staff_self";
  if (role === "CASHIER") return "cash_only";
  return null;
}

export function canReadAnalytics(role: AppRole): boolean {
  return getAnalyticsScope(role) !== null;
}

export function canEditStaffLeaves(role: AppRole): boolean {
  return getFeatureAccess(role, "staff") === "write";
}

/** STAFF voit performance limitée (sans CA détaillé) */
export function canViewStaffPerformanceFull(role: AppRole): boolean {
  return getFeatureAccess(role, "staff") === "write" || role === "ACCOUNTANT";
}

export function canAccessNav(role: AppRole | string | undefined, navKey: string): boolean {
  if (!isAppRole(role)) return false;
  const allowed = ROLE_NAV[role];
  if (!allowed) return false;
  if (allowed.includes("*")) return true;
  if (allowed.includes(navKey)) return true;

  const feature = NAV_FEATURE[navKey];
  if (!feature) return allowed.includes(navKey);
  return canReadFeature(role, feature);
}

