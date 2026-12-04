import { canReadFeature, type AnalyticsScope, type AppRole } from "@/lib/rbac";
import type { AnalyticsOverview } from "@/types/analytics";

/**
 * Dépenses et marge (CA - dépenses) d'un rapport/analytics : un rôle "staff_self" ne les voit jamais ;
 * les autres les voient seulement si la matrice RBAC leur donne la lecture des dépenses
 * (OWNER/MANAGER/ACCOUNTANT, et CASHIER en lecture limitée : il lit déjà GET /api/expenses).
 */
export function canViewExpenseFigures(role: AppRole, scope: AnalyticsScope): boolean {
  if (scope === "staff_self") return false;
  return canReadFeature(role, "expenses");
}

/** Remplace expenses et margin par null quand le lecteur n'y a pas droit. */
export function redactOverview<T extends Pick<AnalyticsOverview, "expenses" | "margin">>(
  overview: T,
  showExpenses: boolean,
): T {
  if (showExpenses) return overview;
  return { ...overview, expenses: null, margin: null };
}
