"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useCurrentUser } from "@/components/auth/session-provider";
import { ExpenseForm } from "@/components/expenses/expense-form";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { canArchiveExpense, canWriteExpenses } from "@/lib/rbac";
import { expenseShortId } from "@/components/expenses/expense-helpers";
import {
  EXPENSE_CATEGORY_LABEL,
  EXPENSE_STATUS_LABEL,
  formatMad,
  getExpense,
  updateExpense,
  voidExpense,
} from "@/modules/expenses/service";
import { listSuppliers } from "@/modules/procurement/service";
import { PAYMENT_METHOD_LABEL } from "@/types/finance";
import type { ExpenseDetail } from "@/types/expense";

export function ExpenseDetailView({ expenseId }: { expenseId: string }) {
  const { toast } = useToast();
  const user = useCurrentUser();
  const canEdit = canWriteExpenses(user.role);
  const canArchive = canArchiveExpense(user.role);

  const [loading, setLoading] = useState(true);
  const [expense, setExpense] = useState<ExpenseDetail | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [suppliers, setSuppliers] = useState<{ id: string; name: string }[]>([]);

  const refresh = useCallback(async () => {
    try {
      setExpense(await getExpense(expenseId));
    } catch {
      toast("Dépense introuvable.", "error");
      setExpense(null);
    }
  }, [expenseId, toast]);

  useEffect(() => {
    setLoading(true);
    refresh().finally(() => setLoading(false));
  }, [refresh]);

  useEffect(() => {
    listSuppliers({ active: true, limit: 100 })
      .then((r) => setSuppliers(r.data.map((s) => ({ id: s.id, name: s.name }))))
      .catch(() => undefined);
  }, []);

  if (loading) {
    return <div className="surface p-8 text-center text-sm text-ink/50">Chargement…</div>;
  }
  if (!expense) {
    return (
      <div className="surface p-8 text-center">
        <Link href="/expenses/" className="text-sm font-semibold text-primary max-lg:inline-flex max-lg:min-h-11 max-lg:items-center">
          ← Dépenses
        </Link>
        <div className="lg:hidden" role="alert">
          <p className="mt-2 text-sm">Dépense indisponible.</p>
          <button
            type="button"
            className="min-h-11 text-sm font-semibold text-[#641331] underline"
            onClick={() => {
              setLoading(true);
              refresh().finally(() => setLoading(false));
            }}
          >
            Réessayer
          </button>
        </div>
      </div>
    );
  }

  async function handleUpdate(data: Parameters<typeof updateExpense>[1]) {
    setSubmitting(true);
    const result = await updateExpense(expenseId, data);
    setSubmitting(false);
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    setExpense(result.expense);
    setEditOpen(false);
    toast("Dépense mise à jour (audit enregistré).", "success");
  }

  async function handleVoid() {
    setSubmitting(true);
    const result = await voidExpense(expenseId, voidReason || undefined);
    setSubmitting(false);
    if (!result.ok) {
      toast(result.error, "error");
      return;
    }
    setExpense(result.expense);
    setVoidOpen(false);
    toast("Dépense annulée (VOID).", "success");
  }

  return (
    <div className="space-y-4 [overflow-wrap:anywhere] lg:[overflow-wrap:normal]">
      <Link href="/expenses/" className="inline-block text-[13px] font-semibold text-primary max-lg:flex max-lg:min-h-11 max-lg:w-fit max-lg:items-center">
        ← Dépenses
      </Link>

      <div className="flex flex-col gap-3 rounded-xl bg-white p-6 shadow-sm sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#7B5900]">
            {expenseShortId(expense.id)}
          </p>
          <h1 className="mt-1 text-[22px] font-semibold max-lg:!text-xl max-lg:!leading-snug">
            {expense.description ?? EXPENSE_CATEGORY_LABEL[expense.category]}
          </h1>
          <p className="mt-1 text-[22px] font-extrabold text-primary">{formatMad(expense.amount)}</p>
          <p className="mt-1 text-[13px] text-ink/50">
            {EXPENSE_STATUS_LABEL[expense.status]} ·{" "}
            {new Date(expense.expenseDate).toLocaleDateString("fr-FR", {
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 max-lg:[overflow-wrap:normal] max-lg:[&>*]:h-11 max-lg:[&>*]:flex-1 max-lg:[&>*]:justify-center">
          {canEdit && expense.status === "RECORDED" ? (
            <button
              type="button"
              className="rb-btn-accent inline-flex h-10 items-center rounded-lg bg-primary px-4 text-[14px] font-semibold text-white"
              onClick={() => setEditOpen(true)}
            >
              Modifier
            </button>
          ) : null}
          {canArchive && expense.status === "RECORDED" ? (
            <Button type="button" variant="ghost" className="max-lg:bg-red-50 max-lg:text-red-800" onClick={() => setVoidOpen(true)}>
              {/* Sur mobile, « Annuler » seul se confond avec la fermeture. */}
              <span className="lg:hidden">Annuler la dépense</span>
              <span className="hidden lg:inline">Annuler</span>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="max-w-lg space-y-3 rounded-xl bg-white p-5 text-[13px] shadow-sm">
        <p>
          Fournisseur · <span className="font-medium">{expense.supplierName ?? "—"}</span>
        </p>
        <p>
          Méthode ·{" "}
          <span className="font-medium">{PAYMENT_METHOD_LABEL[expense.paymentMethod]}</span>
        </p>
        <p>
          Description · <span className="font-medium">{expense.description ?? "—"}</span>
        </p>
        <p>
          Créée par · <span className="font-medium">{expense.createdByName ?? "—"}</span>
        </p>
        {expense.paymentMethod === "CASH" && expense.status === "RECORDED" ? (
          <p className="text-xs text-ink/45">
            Dépense en espèces — suivi comptable, sans impact sur la caisse.
          </p>
        ) : null}
        {expense.category === "PRODUCT_PURCHASE" ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            Les achats de stock passent normalement par Purchase + InventoryMovement.
            N&apos;utilisez cette catégorie que pour une charge hors inventaire, afin d&apos;éviter
            le double-comptage.
          </p>
        ) : null}
      </div>

      <Drawer open={editOpen} onClose={() => setEditOpen(false)} title="Modifier la dépense">
        <ExpenseForm
          initial={expense}
          suppliers={suppliers}
          submitting={submitting}
          onSubmit={handleUpdate}
          onCancel={() => setEditOpen(false)}
        />
      </Drawer>

      <Drawer open={voidOpen} onClose={() => setVoidOpen(false)} title="Archiver la dépense">
        <div className="space-y-4 text-sm">
          <p className="text-ink/60">
            Passage en VOID — pas de suppression. La caisse n’est pas modifiée.
          </p>
          <label className="block">
            <span className="mb-1.5 block font-medium">Motif</span>
            <Input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} />
          </label>
          <Button
            type="button"
            variant="primary"
            className="w-full"
            disabled={submitting}
            onClick={handleVoid}
          >
            Confirmer
          </Button>
        </div>
      </Drawer>
    </div>
  );
}
