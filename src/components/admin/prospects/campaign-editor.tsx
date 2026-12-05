"use client";

import { AlertTriangle, Loader2, Monitor, Rocket, Save, Send, Smartphone } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  campaignAction,
  createCampaignDraft,
  previewAudience,
  saveCampaignDraft,
  sendCampaignTestEmail,
} from "@/lib/admin/prospect-campaigns-client";
import { CATEGORY_LABEL, PROSPECT_CATEGORIES, type ProspectCategory } from "@/lib/admin/prospects-client";
import {
  DEFAULT_PROSPECTION_CONTENT,
  DEFAULT_PROSPECTION_SUBJECT,
  PROSPECTION_LIMITS,
  buildProspectionEmail,
  type ProspectionContent,
} from "@/lib/email/prospection";
import {
  CAMPAIGN_LIMITS,
  type AudiencePreview,
  type CampaignDto,
  type CampaignInput,
} from "@/lib/prospects/campaigns/types";
import { cn } from "@/lib/utils";
import { ProspectDialog } from "./prospect-dialog";
import { btnPrimary, btnSecondary, fieldCls } from "./prospect-styles";

const nf = new Intl.NumberFormat("fr-FR");
const textareaCls =
  "w-full rounded-xl border-0 bg-white p-3 text-sm text-slate-900 shadow-sm outline-none ring-1 ring-slate-200 placeholder:text-slate-400 focus:ring-2 focus:ring-[#3B63D6]/40";

function Field({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1 block text-sm font-semibold text-slate-800">
        {label}
      </label>
      {children}
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

/**
 * Création / modification d'une campagne : ciblage, contenu, aperçu ordinateur et téléphone, e-mail de test, puis
 * lancement (avec confirmation). Un brouillon est enregistré avant le test ou le lancement.
 */
export function CampaignEditor({
  campaign,
  cities,
  onClose,
  onSaved,
  onLaunched,
}: {
  campaign: CampaignDto | null;
  cities: { city: string; count: number }[];
  onClose: () => void;
  onSaved: (item: CampaignDto) => void;
  onLaunched: (item: CampaignDto) => void;
}) {
  const uid = useId();
  const busyRef = useRef(false);
  const draftId = useRef<string | null>(campaign?.id ?? null);
  const [name, setName] = useState(campaign?.name ?? "");
  const [subject, setSubject] = useState(campaign?.subject ?? DEFAULT_PROSPECTION_SUBJECT);
  const [content, setContent] = useState<ProspectionContent>(campaign?.content ?? DEFAULT_PROSPECTION_CONTENT);
  const [selectedCities, setSelectedCities] = useState<string[]>(campaign?.cities ?? []);
  const [categories, setCategories] = useState<string[]>(campaign?.categories ?? []);
  const [perRun, setPerRun] = useState(campaign?.perRun ?? CAMPAIGN_LIMITS.perRunDefault);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [testTo, setTestTo] = useState("");
  const [audience, setAudience] = useState<AudiencePreview | null>(null);
  const [audienceError, setAudienceError] = useState<string | null>(null);
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [when, setWhen] = useState<"now" | "later">("now");
  const [whenValue, setWhenValue] = useState("");
  const [busy, setBusy] = useState<null | "save" | "test" | "launch">(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Aperçu du ciblage : une requête par pause de sélection.
  useEffect(() => {
    const controller = new AbortController();
    const t = window.setTimeout(() => {
      previewAudience({ cities: selectedCities, categories }, controller.signal)
        .then((res) => {
          setAudience(res);
          setAudienceError(null);
        })
        .catch((e: unknown) => {
          if (controller.signal.aborted) return;
          setAudienceError(e instanceof Error ? e.message : "Aperçu du ciblage impossible.");
        });
    }, 350);
    return () => {
      window.clearTimeout(t);
      controller.abort();
    };
  }, [selectedCities, categories]);

  const mail = useMemo(
    () =>
      buildProspectionEmail({
        institut: "Institut Royal",
        unsubscribeUrl: "#",
        subject,
        content,
        origin: typeof window === "undefined" ? undefined : window.location.origin,
      }),
    [subject, content],
  );

  function input(): CampaignInput {
    return { name, subject, content, cities: selectedCities, categories, perRun };
  }

  async function persist(): Promise<CampaignDto> {
    const body = input();
    const { item } = draftId.current ? await saveCampaignDraft(draftId.current, body) : await createCampaignDraft(body);
    draftId.current = item.id;
    return item;
  }

  async function run(kind: "save" | "test" | "launch", task: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    setError(null);
    setInfo(null);
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Opération impossible.");
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  const toggle = (list: string[], setList: (v: string[]) => void, value: string) =>
    setList(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);

  const setField = (field: keyof ProspectionContent) => (e: { target: { value: string } }) =>
    setContent((c) => ({ ...c, [field]: e.target.value }));

  const scheduledIso = when === "later" && whenValue ? new Date(whenValue).toISOString() : undefined;

  function goConfirm() {
    if (!name.trim() || !subject.trim()) return setError("Renseignez le nom de la campagne et l'objet.");
    if (!audience || audience.recipients === 0) return setError("Aucun destinataire pour ce ciblage.");
    setError(null);
    setStep("confirm");
  }

  return (
    <ProspectDialog
      title={campaign ? "Modifier la campagne" : "Nouvelle campagne e-mail"}
      className="max-w-6xl"
      busy={busy !== null}
      onClose={onClose}
      alert={step === "confirm"}
      focusKey={step}
      description={
        step === "confirm"
          ? undefined
          : "Réservé aux établissements qui figurent dans l'annuaire professionnel. Chaque e-mail contient un lien de désinscription."
      }
      footer={
        step === "confirm" ? (
          <>
            <button type="button" className={btnSecondary} onClick={() => setStep("form")} disabled={busy !== null}>
              Retour
            </button>
            <button
              type="button"
              className={btnPrimary}
              data-autofocus
              disabled={busy !== null || (when === "later" && !whenValue)}
              onClick={() =>
                void run("launch", async () => {
                  const saved = await persist();
                  const { item } = await campaignAction(saved.id, { action: "launch", scheduledFor: scheduledIso });
                  onLaunched(item);
                })
              }
            >
              {busy === "launch" ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Rocket className="h-4 w-4" aria-hidden />}
              Confirmer le lancement
            </button>
          </>
        ) : (
          <>
            <button type="button" className={btnSecondary} onClick={onClose} disabled={busy !== null}>
              Fermer
            </button>
            <button
              type="button"
              className={btnSecondary}
              disabled={busy !== null || !name.trim() || !subject.trim()}
              onClick={() =>
                void run("save", async () => {
                  const item = await persist();
                  onSaved(item);
                  setInfo("Brouillon enregistré.");
                })
              }
            >
              {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
              Enregistrer le brouillon
            </button>
            <button type="button" className={btnPrimary} onClick={goConfirm} disabled={busy !== null}>
              <Rocket className="h-4 w-4" aria-hidden />
              Lancer la campagne…
            </button>
          </>
        )
      }
    >
      {step === "confirm" ? (
        <div className="space-y-4 text-sm text-slate-700">
          <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              Les destinataires sont figés au lancement : <strong>{nf.format(audience?.recipients ?? 0)} e-mail{(audience?.recipients ?? 0) > 1 ? "s" : ""}</strong>,
              envoyés par lots de {perRun} à chaque passage. Vous pourrez annuler ce qui n&apos;est pas encore parti.
            </span>
          </p>
          <fieldset className="space-y-2">
            <legend className="font-semibold text-slate-800">Début de l&apos;envoi</legend>
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name={`${uid}-when`} checked={when === "now"} onChange={() => setWhen("now")} />
              Dès le prochain passage (ou tout de suite avec « Envoyer un lot »)
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name={`${uid}-when`} checked={when === "later"} onChange={() => setWhen("later")} />
              Programmer à une date précise
            </label>
            {when === "later" ? (
              <input
                type="datetime-local"
                value={whenValue}
                onChange={(e) => setWhenValue(e.target.value)}
                aria-label="Date et heure de début"
                className={cn(fieldCls, "max-w-xs")}
              />
            ) : null}
          </fieldset>
          <dl className="space-y-2">
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">Objet (exemple)</dt>
              <dd className="font-semibold text-slate-900 [overflow-wrap:anywhere]">{mail.subject}</dd>
            </div>
          </dl>
          {error ? (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800 ring-1 ring-red-100">
              {error}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <Field label="Nom de la campagne (interne)" htmlFor={`${uid}-name`}>
              <input id={`${uid}-name`} className={fieldCls} value={name} maxLength={CAMPAIGN_LIMITS.name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Casablanca — instituts, décembre" data-autofocus />
            </Field>

            <fieldset>
              <legend className="mb-1 text-sm font-semibold text-slate-800">Ciblage</legend>
              <p className="mb-2 text-xs text-slate-500">Sans sélection, toutes les villes et toutes les catégories sont ciblées. Les fiches « Client » et « Refusé » sont exclues.</p>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">Villes</p>
              <div className="mb-3 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
                {cities.length === 0 ? <span className="text-xs text-slate-400">Aucune ville dans la liste.</span> : null}
                {cities.map((c) => (
                  <button
                    key={c.city}
                    type="button"
                    aria-pressed={selectedCities.includes(c.city)}
                    onClick={() => toggle(selectedCities, setSelectedCities, c.city)}
                    className={cn(
                      "min-h-9 rounded-full px-3 text-xs font-semibold ring-1 transition",
                      selectedCities.includes(c.city) ? "bg-[#3B63D6] text-white ring-[#3B63D6]" : "bg-white text-slate-700 ring-slate-200 hover:ring-[#3B63D6]",
                    )}
                  >
                    {c.city} <span className="opacity-70">({nf.format(c.count)})</span>
                  </button>
                ))}
              </div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">Catégories</p>
              <div className="flex flex-wrap gap-1.5">
                {PROSPECT_CATEGORIES.map((c: ProspectCategory) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={categories.includes(c)}
                    onClick={() => toggle(categories, setCategories, c)}
                    className={cn(
                      "min-h-9 rounded-full px-3 text-xs font-semibold ring-1 transition",
                      categories.includes(c) ? "bg-[#3B63D6] text-white ring-[#3B63D6]" : "bg-white text-slate-700 ring-slate-200 hover:ring-[#3B63D6]",
                    )}
                  >
                    {CATEGORY_LABEL[c]}
                  </button>
                ))}
              </div>
              <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-700" aria-live="polite">
                {audienceError ? (
                  <span className="text-red-700">{audienceError}</span>
                ) : audience ? (
                  <>
                    <strong className="text-slate-900">{nf.format(audience.recipients)}</strong> destinataire{audience.recipients > 1 ? "s" : ""} ({nf.format(audience.withEmail)} fiche{audience.withEmail > 1 ? "s" : ""} avec e-mail)
                    <span className="mt-1 block text-xs text-slate-500">
                      Exclus : {nf.format(audience.excluded.invalid)} adresse(s) invalide(s), {nf.format(audience.excluded.duplicate)} doublon(s),{" "}
                      {nf.format(audience.excluded.unsubscribed)} désinscrit(s), {nf.format(audience.excluded.alreadyContacted)} déjà contacté(s).
                    </span>
                  </>
                ) : (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
                    Calcul du ciblage…
                  </span>
                )}
              </div>
            </fieldset>

            <Field label="Objet" htmlFor={`${uid}-subject`} hint="« {nom} » est remplacé par le nom de chaque établissement.">
              <input id={`${uid}-subject`} className={fieldCls} value={subject} maxLength={CAMPAIGN_LIMITS.subject} onChange={(e) => setSubject(e.target.value)} />
            </Field>
            <Field label="Titre" htmlFor={`${uid}-headline`}>
              <input id={`${uid}-headline`} className={fieldCls} value={content.headline} maxLength={PROSPECTION_LIMITS.headline} onChange={setField("headline")} />
            </Field>
            <Field label="Phrase d'accroche" htmlFor={`${uid}-intro`}>
              <input id={`${uid}-intro`} className={fieldCls} value={content.intro} maxLength={PROSPECTION_LIMITS.intro} onChange={setField("intro")} />
            </Field>
            <Field label="Message personnel (facultatif)" htmlFor={`${uid}-message`} hint={`${nf.format(content.message.length)} / ${nf.format(PROSPECTION_LIMITS.message)}`}>
              <textarea id={`${uid}-message`} rows={4} className={textareaCls} value={content.message} maxLength={PROSPECTION_LIMITS.message} onChange={setField("message")} placeholder="Ex. Bonjour {nom}, nous avons pensé à vous…" />
            </Field>
            <Field label="Texte du bouton" htmlFor={`${uid}-cta`}>
              <input id={`${uid}-cta`} className={fieldCls} value={content.ctaLabel} maxLength={PROSPECTION_LIMITS.ctaLabel} onChange={setField("ctaLabel")} />
            </Field>
            <Field label="Cadence : e-mails par passage" htmlFor={`${uid}-perRun`} hint="Le passage automatique a lieu chaque heure en journée (lundi–samedi). 50 par heure est un rythme prudent.">
              <input
                id={`${uid}-perRun`}
                type="number"
                min={CAMPAIGN_LIMITS.perRunMin}
                max={CAMPAIGN_LIMITS.perRunMax}
                className={cn(fieldCls, "max-w-[8rem]")}
                value={perRun}
                onChange={(e) => setPerRun(Math.max(1, Math.min(CAMPAIGN_LIMITS.perRunMax, Math.floor(Number(e.target.value) || 1))))}
              />
            </Field>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-800">Aperçu</h3>
              <div role="group" aria-label="Appareil de l'aperçu" className="inline-flex rounded-lg bg-slate-100 p-1">
                {([["desktop", "Ordinateur", Monitor], ["mobile", "Téléphone", Smartphone]] as const).map(([id, label, Icon]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={device === id}
                    onClick={() => setDevice(id)}
                    className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 text-xs font-semibold", device === id ? "bg-white text-slate-900 shadow-sm" : "text-slate-600")}
                  >
                    <Icon className="h-4 w-4" aria-hidden />
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-xs text-slate-500">
              Objet : <span className="font-semibold text-slate-800">{mail.subject}</span> (exemple avec « Institut Royal »)
            </p>
            <div className="overflow-x-auto rounded-xl bg-slate-100 p-2">
              {/* sandbox sans autorisation : l'aperçu n'exécute aucun script et ne peut rien lire de la page. */}
              <iframe
                title="Aperçu de l'e-mail"
                sandbox=""
                srcDoc={mail.html}
                className={cn("mx-auto block h-[560px] rounded-lg bg-white", device === "mobile" ? "w-[375px]" : "w-full min-w-[620px]")}
              />
            </div>

            <div className="rounded-xl bg-slate-50 p-3">
              <label htmlFor={`${uid}-test`} className="mb-1 block text-sm font-semibold text-slate-800">
                Envoyer un e-mail de test
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input id={`${uid}-test`} type="email" className={fieldCls} value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="votre-adresse@exemple.com" autoComplete="email" />
                <button
                  type="button"
                  className={cn(btnSecondary, "shrink-0")}
                  disabled={busy !== null || !testTo.trim()}
                  onClick={() =>
                    void run("test", async () => {
                      await sendCampaignTestEmail({ to: testTo, subject, content });
                      setInfo(`E-mail de test envoyé à ${testTo.trim()}.`);
                    })
                  }
                >
                  {busy === "test" ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
                  Envoyer le test
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-500">Un seul destinataire, objet préfixé « [TEST] ». Vérifiez le rendu dans Gmail et Outlook avant de lancer.</p>
            </div>
          </div>
        </div>
      )}
      {step === "form" && (error || info) ? (
        <p role={error ? "alert" : "status"} className={cn("mt-4 rounded-xl p-3 text-sm ring-1", error ? "bg-red-50 text-red-800 ring-red-100" : "bg-emerald-50 text-emerald-800 ring-emerald-100")}>
          {error ?? info}
        </p>
      ) : null}
    </ProspectDialog>
  );
}
