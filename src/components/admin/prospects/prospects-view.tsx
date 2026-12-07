"use client";

import { FileUp, Loader2, Mail, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  EMPTY_PROSPECT_FILTERS,
  PROSPECT_PAGE_SIZE,
  STATUS_LABEL,
  fetchProspects,
  isFiltering,
  updateProspect,
  type Prospect,
  type ProspectFilters,
  type ProspectEmailResult,
  type ProspectListResponse,
  sendProspectsEmail,
  sendProspectWhatsapp,
  type ProspectStatus,
} from "@/lib/admin/prospects-client";
import { cn } from "@/lib/utils";
import { ProspectCreatePanel } from "./prospect-create-panel";
import { ProspectDetailsPanel } from "./prospect-details-panel";
import { btnSecondary } from "./prospect-styles";
import { ProspectsFilters } from "./prospects-filters";
import { ProspectsDownloadMenu } from "./prospects-download-menu";
import { ProspectsEmailDialog } from "./prospects-email-dialog";
import { ProspectsImportDialog } from "./prospects-import-dialog";
import { ProspectsCards, ProspectsPagination, ProspectsTable } from "./prospects-list";
import { ProspectsMap, type ProspectMapViewport } from "./prospects-map";
import { ProspectsSelectionBar, WHATSAPP_BATCH_MAX, emailRecipients, whatsappRecipients } from "./prospects-selection-bar";
import {
  ProspectsEmptyState,
  ProspectsErrorBanner,
  ProspectsLegalNote,
  ProspectsNoResults,
  ProspectsSkeleton,
} from "./prospects-states";
import { ProspectsStats } from "./prospects-stats";
import { ProspectsViewToggle, type ProspectsViewMode } from "./prospects-view-toggle";

type Notice = { tone: "success" | "error"; text: string };
const SEARCH_DEBOUNCE_MS = 300;
/** Au clavier (flèches sous Windows), chaque valeur traversée déclenche `change` : on n'envoie que la dernière. */
const STATUS_DEBOUNCE_MS = 400;
const nf = new Intl.NumberFormat("fr-FR");

/** Remplace une fiche de la page affichée et déplace son compte de statut. */
function applyItem(data: ProspectListResponse | null, item: Prospect): ProspectListResponse | null {
  const current = data?.items.find((p) => p.id === item.id);
  if (!data || !current) return data;
  const byStatus = { ...data.stats.byStatus };
  if (current.status !== item.status) {
    byStatus[current.status] = Math.max(0, (byStatus[current.status] ?? 0) - 1);
    byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
  }
  return {
    ...data,
    items: data.items.map((p) => (p.id === item.id ? item : p)),
    stats: { ...data.stats, byStatus },
  };
}

/** `initialData` : première page déjà chargée (rendu serveur, tests) ; la liste est quand même rechargée au montage. */
export function AdminProspectsView({ initialData = null }: { initialData?: ProspectListResponse | null } = {}) {
  const [filters, setFilters] = useState<ProspectFilters>(EMPTY_PROSPECT_FILTERS);
  const [searchInput, setSearchInput] = useState("");
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [data, setData] = useState<ProspectListResponse | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(new Set());
  const [details, setDetails] = useState<Prospect | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [sendingNow, setSendingNow] = useState(false);
  const sendingNowRef = useRef(false);
  /** Lignes cochées : la sélection est conservée en changeant de page, de filtre ou de tri. */
  const [selected, setSelected] = useState<ReadonlyMap<string, Prospect>>(new Map());
  const [viewMode, setViewMode] = useState<ProspectsViewMode>("list");
  /** Cadrage de la carte, conservé quand on repasse par la liste. */
  const mapViewportRef = useRef<ProspectMapViewport | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const listTopRef = useRef<HTMLDivElement>(null);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  // Statuts : dernière valeur demandée, fiche confirmée par le serveur, envois en cours et minuteries par fiche.
  const pendingStatusRef = useRef(new Map<string, ProspectStatus>());
  const confirmedRef = useRef(new Map<string, Prospect>());
  const inflightRef = useRef(new Set<string>());
  const statusTimersRef = useRef(new Map<string, number>());

  useEffect(() => {
    const timers = statusTimersRef.current;
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  // Recherche différée : une requête par pause de frappe.
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (filtersRef.current.search === searchInput) return;
      setFilters((f) => ({ ...f, search: searchInput }));
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    setRefreshing(true);
    fetchProspects(filters, page, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil((res.total ?? 0) / Math.max(1, res.pageSize || PROSPECT_PAGE_SIZE)));
        if (page > lastPage) {
          setPage(lastPage);
          return;
        }
        setData(res);
        setError(null);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : "Chargement impossible.");
      })
      .finally(() => {
        if (controller.signal.aborted) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => controller.abort();
  }, [filters, page, reloadKey]);

  // Tout changement de filtre revient à la page 1 (même lot de rendu : une seule requête).
  const updateFilters = useCallback((patch: Partial<ProspectFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  }, []);

  const resetFilters = useCallback(() => {
    setSearchInput("");
    setFilters(EMPTY_PROSPECT_FILTERS);
    setPage(1);
  }, []);

  const goToPage = useCallback((next: number) => {
    setPage(next);
    listTopRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, []);

  function setSaving(id: string, saving: boolean) {
    setSavingIds((prev) => {
      const next = new Set(prev);
      if (saving) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /** Envoie la dernière valeur demandée pour une fiche, une requête à la fois. */
  async function flushStatus(id: string) {
    if (inflightRef.current.has(id)) return;
    inflightRef.current.add(id);
    setSaving(id, true);
    try {
      let status = pendingStatusRef.current.get(id);
      while (status) {
        pendingStatusRef.current.delete(id);
        const base = confirmedRef.current.get(id);
        if (base && base.status !== status) {
          try {
            const { item } = await updateProspect(id, { status });
            confirmedRef.current.set(id, item);
            setAnnouncement(`${item.name} : statut « ${STATUS_LABEL[item.status]} » enregistré.`);
          } catch (e) {
            setNotice({
              tone: "error",
              text: `Statut non enregistré pour ${base.name} : ${e instanceof Error ? e.message : "erreur inconnue."}`,
            });
          }
        }
        status = pendingStatusRef.current.get(id);
      }
      // Plus rien en attente : la ligne reflète l'état confirmé (ou revient à l'ancien statut après une erreur).
      const confirmed = confirmedRef.current.get(id);
      if (confirmed && !statusTimersRef.current.has(id)) {
        setData((d) => applyItem(d, confirmed));
        confirmedRef.current.delete(id);
      }
    } finally {
      inflightRef.current.delete(id);
      setSaving(id, false);
    }
  }

  function changeStatus(prospect: Prospect, status: ProspectStatus) {
    if (prospect.status === status && !pendingStatusRef.current.has(prospect.id)) return;
    if (!confirmedRef.current.has(prospect.id)) confirmedRef.current.set(prospect.id, prospect);
    setData((d) => applyItem(d, { ...prospect, status }));
    // La sélection garde une copie des fiches : on l'aligne pour ne pas renvoyer un premier message.
    setSelected((prev) => (prev.has(prospect.id) ? new Map(prev).set(prospect.id, { ...prospect, status }) : prev));
    pendingStatusRef.current.set(prospect.id, status);
    setSaving(prospect.id, true);
    const timers = statusTimersRef.current;
    window.clearTimeout(timers.get(prospect.id));
    timers.set(
      prospect.id,
      window.setTimeout(() => {
        timers.delete(prospect.id);
        if (inflightRef.current.has(prospect.id)) return; // la boucle en cours enverra la dernière valeur
        void flushStatus(prospect.id);
      }, STATUS_DEBOUNCE_MS),
    );
  }

  const toggleSelected = useCallback((prospect: Prospect) => {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(prospect.id)) next.delete(prospect.id);
      else next.set(prospect.id, prospect);
      return next;
    });
  }, []);

  const togglePage = useCallback((pageItems: Prospect[], checked: boolean) => {
    setSelected((prev) => {
      const next = new Map(prev);
      for (const p of pageItems) {
        if (checked) next.set(p.id, p);
        else next.delete(p.id);
      }
      return next;
    });
  }, []);

  const clearSelection = useCallback(() => setSelected(new Map()), []);

  function onEmailSent(result: ProspectEmailResult) {
    const sent = new Set(result.sentIds);
    const contacted = result.contactedIds ?? [];
    if (contacted.length > 0) {
      // Le serveur a déjà fait passer ces fiches à « Contacté » : on aligne la liste et les compteurs.
      setData((d) =>
        contacted.reduce((acc, id) => {
          const current = acc?.items.find((p) => p.id === id);
          return current ? applyItem(acc, { ...current, status: "CONTACTED" }) : acc;
        }, d),
      );
    }
    setSelected((prev) => new Map(Array.from(prev).filter(([id]) => !sent.has(id))));
    setNotice({
      tone: result.sent > 0 ? "success" : "error",
      text: `E-mail : ${nf.format(result.sent)} envoyé${result.sent > 1 ? "s" : ""} sur ${nf.format(result.requested)}${
        result.failed.length + result.notAttempted > 0 ? `, ${nf.format(result.failed.length + result.notAttempted)} non envoyé(s)` : ""
      }.${contacted.length > 0 ? ` ${nf.format(contacted.length)} fiche${contacted.length > 1 ? "s" : ""} passée${contacted.length > 1 ? "s" : ""} à « Contacté ».` : ""}`,
    });
  }

  /** Envoi direct de l'e-mail commercial aux lignes cochées : une seule confirmation, pas de fenêtre de rédaction. */
  async function sendNow(template: "commercial" | "simple") {
    if (sendingNowRef.current) return;
    const recipients = emailRecipients(selected.values());
    if (recipients.length === 0) return;
    const plural = recipients.length > 1 ? "s" : "";
    const label = template === "simple" ? "le message texte simple" : "l'e-mail commercial";
    if (!window.confirm(`Envoyer ${label} à ${recipients.length} prospect${plural} maintenant ? L'envoi ne peut pas être annulé.`)) return;
    sendingNowRef.current = true;
    setSendingNow(true);
    setNotice(null);
    try {
      const result = await sendProspectsEmail({ ids: recipients.map((p) => p.id), template });
      onEmailSent(result);
      if (result.stopped) setNotice({ tone: "error", text: result.stopped });
    } catch (e) {
      setNotice({ tone: "error", text: `Envoi impossible : ${e instanceof Error ? e.message : "erreur inconnue."}` });
    } finally {
      sendingNowRef.current = false;
      setSendingNow(false);
    }
  }

  /** Envoi WhatsApp groupé, un message à la fois ; s'arrête au premier refus ou résultat incertain. */
  async function sendWhatsapp() {
    if (sendingNowRef.current) return;
    const recipients = whatsappRecipients(selected.values());
    if (recipients.length === 0 || recipients.length > WHATSAPP_BATCH_MAX) return;
    const question = `Envoyer le message WhatsApp à ${recipients.length} prospect(s) ? En confirmant, vous attestez qu'ils ont accepté de recevoir vos messages. L'envoi ne peut pas être annulé.`;
    if (!window.confirm(question)) return;
    sendingNowRef.current = true;
    setSendingNow(true);
    setNotice(null);
    let sent = 0;
    let failure = "";
    try {
      for (const prospect of recipients) {
        await sendProspectWhatsapp(prospect);
        sent += 1;
        changeStatus(prospect, "CONTACTED");
        setSelected((prev) => new Map(Array.from(prev).filter(([id]) => id !== prospect.id)));
      }
    } catch (e) {
      failure = ` Arrêt sur ${recipients[sent]?.name} : ${e instanceof Error ? e.message : "erreur inconnue."}`;
    } finally {
      sendingNowRef.current = false;
      setSendingNow(false);
    }
    setNotice({ tone: failure ? "error" : "success", text: `WhatsApp : ${sent} envoyé(s) sur ${recipients.length}.${failure}` });
  }

  function restoreFocus() {
    const el = returnFocusRef.current;
    returnFocusRef.current = null;
    window.setTimeout(() => {
      if (el?.isConnected) el.focus();
    }, 0);
  }

  function openDetails(prospect: Prospect, trigger: HTMLElement) {
    returnFocusRef.current = trigger;
    setDetails(prospect);
    setDetailsOpen(true);
  }

  const closeDetails = useCallback(() => {
    setDetailsOpen(false);
    restoreFocus();
  }, []);

  function openCreate(e: { currentTarget: HTMLElement }) {
    returnFocusRef.current = e.currentTarget;
    setCreateOpen(true);
  }

  const closeCreate = useCallback(() => {
    setCreateOpen(false);
    restoreFocus();
  }, []);

  const selectedIds = useMemo(() => new Set(selected.keys()), [selected]);
  const filtering = isFiltering(filters) || searchInput.trim() !== "";
  const items = data?.items ?? [];
  const nothingYet = Boolean(data) && data!.stats.total === 0 && !filtering;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / Math.max(1, data.pageSize || PROSPECT_PAGE_SIZE))) : 1;

  const actions = (
    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:justify-end xl:shrink-0 xl:flex-nowrap">
      <button
        type="button"
        className={btnSecondary}
        onClick={(e) => {
          returnFocusRef.current = e.currentTarget;
          setImportOpen(true);
        }}
      >
        <FileUp className="h-4 w-4 text-[#3B63D6]" aria-hidden />
        Importer
      </button>
      <button type="button" className={btnSecondary} onClick={openCreate}>
        <Plus className="h-4 w-4 text-[#3B63D6]" aria-hidden />
        Ajouter un prospect
      </button>
      <Link href="/prospects/campagnes/" className={cn(btnSecondary, "col-span-2 sm:col-span-1")}>
        <Mail className="h-4 w-4 text-[#3B63D6]" aria-hidden />
        Campagnes e-mail
      </Link>
      <ProspectsDownloadMenu
        filters={filters}
        filtering={filtering}
        disabled={!data?.total}
        className="col-span-2 sm:col-span-1"
        onDownloaded={(filename) => setAnnouncement(`Fichier ${filename} téléchargé.`)}
        onError={(message) => setNotice({ tone: "error", text: `Téléchargement impossible : ${message}` })}
      />
    </div>
  );

  return (
    <>
      <div className="mx-auto max-w-[1400px] space-y-5">
        <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
          <div className="min-w-0 xl:flex-1">
            <h1 className="text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">Prospects</h1>
            <p className="mt-1.5 max-w-xl text-sm text-slate-500">
              Instituts et salons de beauté du Maroc à démarcher, à suivre en liste ou sur la carte.
            </p>
          </div>
          {actions}
        </header>

        <p className="sr-only" role="status" aria-live="polite">
          {announcement}
        </p>

        {/* Bilans des actions (ajout, import) et erreurs d'enregistrement. */}
        <div aria-live="polite" className="empty:hidden">
          {notice ? (
            <div
              role={notice.tone === "error" ? "alert" : "status"}
              className={cn(
                "flex items-start justify-between gap-3 rounded-2xl p-3 text-sm ring-1",
                notice.tone === "error" ? "bg-red-50 text-red-800 ring-red-100" : "bg-emerald-50 text-emerald-800 ring-emerald-100",
              )}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="shrink-0 rounded-md px-2 text-xs font-semibold underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-current"
              >
                Masquer
              </button>
            </div>
          ) : null}
        </div>

        {data && !nothingYet ? (
          <ProspectsStats
            stats={data.stats}
            activeHas={filters.has}
            activeStatus={filters.status}
            onHas={(has) => updateFilters({ has })}
            onStatus={(status) => updateFilters({ status })}
          />
        ) : null}

        {!nothingYet ? (
          <ProspectsFilters
            searchInput={searchInput}
            onSearchInput={setSearchInput}
            filters={filters}
            cities={data?.cities ?? []}
            onChange={updateFilters}
            onReset={resetFilters}
            canReset={filtering}
          />
        ) : null}

        {error ? <ProspectsErrorBanner message={error} onRetry={reload} /> : null}

        <ProspectsSelectionBar
          selected={Array.from(selected.values())}
          sending={sendingNow}
          onSendNow={(template) => void sendNow(template)}
          onSendWhatsapp={() => void sendWhatsapp()}
          onCompose={(trigger) => {
            returnFocusRef.current = trigger;
            setEmailOpen(true);
          }}
          onClear={clearSelection}
        />

        <div ref={listTopRef} className="scroll-mt-24 space-y-3">
          {data && !nothingYet ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm text-slate-600" aria-live="polite">
                <span>
                  <span className="font-bold text-slate-900">{nf.format(data.total)}</span> prospect{data.total > 1 ? "s" : ""}
                  {filtering ? " correspondant aux filtres" : ""}
                  {viewMode === "list" && totalPages > 1 ? ` · page ${page} / ${totalPages}` : ""}
                </span>
                {refreshing ? (
                  <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
                    Mise à jour…
                  </span>
                ) : null}
              </p>
              <ProspectsViewToggle value={viewMode} onChange={setViewMode} />
            </div>
          ) : null}

          {loading && !data ? (
            <ProspectsSkeleton />
          ) : nothingYet ? (
            <ProspectsEmptyState onImport={() => setImportOpen(true)} onCreate={() => setCreateOpen(true)} />
          ) : data && viewMode === "map" ? (
            <ProspectsMap filters={filters} reloadKey={reloadKey} viewportRef={mapViewportRef} onReset={resetFilters} />
          ) : data && items.length === 0 ? (
            <ProspectsNoResults onReset={resetFilters} />
          ) : data ? (
            <div className={cn("space-y-4 transition-opacity", refreshing && "opacity-70")}>
              <ProspectsTable
                items={items}
                savingIds={savingIds}
                onStatusChange={changeStatus}
                onOpenDetails={openDetails}
                sort={filters.sort}
                onSort={(sort) => updateFilters({ sort })}
                selectedIds={selectedIds}
                onToggle={toggleSelected}
                onTogglePage={togglePage}
              />
              <ProspectsCards
                items={items}
                savingIds={savingIds}
                onStatusChange={changeStatus}
                onOpenDetails={openDetails}
                selectedIds={selectedIds}
                onToggle={toggleSelected}
              />
              <ProspectsPagination page={page} pageSize={data.pageSize || PROSPECT_PAGE_SIZE} total={data.total} onPage={goToPage} busy={refreshing} />
            </div>
          ) : null}
        </div>

        <ProspectsLegalNote />
      </div>

      {/* Hors du conteneur space-y : sinon la marge haute décale les overlays fixed (bug visible à 390 px). */}

      <ProspectDetailsPanel
        open={detailsOpen}
        prospect={details}
        onClose={closeDetails}
        onSaved={(_previous, item) => {
          setData((d) => applyItem(d, item));
          setNotice({ tone: "success", text: `Fiche « ${item.name} » enregistrée.` });
          closeDetails();
        }}
      />

      <ProspectCreatePanel
        open={createOpen}
        onClose={closeCreate}
        onCreated={(item) => {
          setNotice({ tone: "success", text: `Prospect « ${item.name} » ajouté.` });
          closeCreate();
          reload();
        }}
      />

      {emailOpen ? (
        <ProspectsEmailDialog
          selected={Array.from(selected.values())}
          onClose={() => {
            setEmailOpen(false);
            restoreFocus();
          }}
          onSent={onEmailSent}
        />
      ) : null}

      {importOpen ? (
        <ProspectsImportDialog
          onClose={() => {
            setImportOpen(false);
            restoreFocus();
          }}
          onImported={(res) => {
            setNotice({
              tone: "success",
              text: `Import : ${nf.format(res.inserted)} insérés, ${nf.format(res.updated)} mis à jour${
                typeof res.unchanged === "number" ? `, ${nf.format(res.unchanged)} inchangés` : ""
              }, ${nf.format(res.skipped)} ignorés${
                res.errors?.length ? `, ${nf.format(res.errors.length)} ligne(s) en erreur` : ""
              }.`,
            });
            reload();
          }}
        />
      ) : null}
    </>
  );
}
