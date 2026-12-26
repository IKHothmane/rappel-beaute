import { logger } from "@/lib/logger";
import { runAsJob } from "@/lib/db/tenant-context";

const globalState = globalThis as { customerPushTimer?: ReturnType<typeof setInterval>; staffPushBusy?: boolean };

export function startCustomerPushScheduler() {
  if (globalState.customerPushTimer) return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const tick = () => {
    if (!globalState.staffPushBusy) {
      globalState.staffPushBusy = true;
      void runAsJob("notifications push institut", () => import("@/lib/push/staff-push").then((mod) => mod.dispatchStaffPushes()))
        .catch(() => logger.warn("staff push tick failed"))
        .finally(() => { globalState.staffPushBusy = false; });
    }
    void runAsJob("relances push clientes", () => import("@/lib/push/customer-push").then((mod) => mod.dispatchAllDueCustomerPushes()))
      .catch(() => {
        logger.warn("customer push tick failed");
      });
  };
  const starter = setTimeout(tick, 15_000);
  starter.unref?.();
  globalState.customerPushTimer = setInterval(tick, 60_000);
  globalState.customerPushTimer.unref?.();
}
