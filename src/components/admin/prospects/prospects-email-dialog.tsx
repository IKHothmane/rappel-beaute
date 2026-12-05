"use client";

import { AlertTriangle, CheckCircle2, Loader2, Send } from "lucide-react";
import { useId, useRef, useState } from "react";
import { sendProspectsEmail, type ProspectEmailResult, type Prospect } from "@/lib/admin/prospects-client";
import { ProspectDialog } from "./prospect-dialog";
import { btnPrimary, btnSecondary, fieldCls } from "./prospect-styles";
import { emailRecipients } from "./prospects-selection-bar";

const SUBJECT_MAX = 150;
const MESSAGE_MAX = 5000;
const nf = new Intl.NumberFormat("fr-FR");

const SKIP_LABEL: Record<ProspectEmailResult["skipped"][number]["reason"], string> = {
  no_email: "pas d'e-mail",
  invalid_email: "e-mail invalide",
  duplicate_email: "même adresse qu'une autre fiche",
  not_found: "fiche supprimée",
  unsubscribed: "désinscrit",
};

/**
 * Envoi d'un e-mail aux prospects cochés : un message par fiche, `{nom}` remplacé. L'envoi demande une seconde
 * confirmation qui rappelle le nombre de destinataires, car il part réellement et ne peut pas être annulé.
 */
export function ProspectsEmailDialog({
  selected,
  onClose,
  onSent,
}: {
  selected: Prospect[];
  onClose: () => void;
  /** Identifiants réellement envoyés, pour les décocher. */
  onSent: (result: ProspectEmailResult) => void;
}) {
  const uid = useId();
  const busyRef = useRef(false);
  // Instantané à l'ouverture : la sélection de la page change après l'envoi sans modifier ce récapitulatif.
  const [snapshot] = useState(selected);
  const recipients = emailRecipients(snapshot);
  const ignored = snapshot.length - recipients.length;
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ProspectEmailResult | null>(null);

  const ready = subject.trim().length > 0 && message.trim().length > 0;

  function review() {
    if (!ready) {
      setError("Renseignez l'objet et le message.");
      return;
    }
    setError(null);
    setConfirming(true);
  }

  async function send() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await sendProspectsEmail({ ids: recipients.map((p) => p.id), subject, message });
      setResult(res);
      onSent(res);
    } catch (e) {
      setConfirming(false);
      setError(e instanceof Error ? e.message : "Envoi impossible.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const count = nf.format(recipients.length);
  const plural = recipients.length > 1 ? "s" : "";

  return (
    <ProspectDialog
      title="Envoyer un e-mail"
      busy={busy}
      onClose={onClose}
      alert={confirming && !result}
      focusKey={result ? "done" : confirming ? "confirm" : "form"}
      description={
        result
          ? undefined
          : `${count} destinataire${plural} avec e-mail${ignored > 0 ? ` · ${nf.format(ignored)} fiche${ignored > 1 ? "s" : ""} sans e-mail valide ignorée${ignored > 1 ? "s" : ""}` : ""}.`
      }
      footer={
        result ? (
          <button type="button" className={btnPrimary} onClick={onClose} data-autofocus>
            Fermer
          </button>
        ) : confirming ? (
          <>
            <button type="button" className={btnSecondary} onClick={() => setConfirming(false)} disabled={busy}>
              Retour
            </button>
            <button type="button" className={btnPrimary} onClick={() => void send()} disabled={busy} data-autofocus>
              {busy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
              {busy ? "Envoi en cours…" : `Confirmer l'envoi à ${count} prospect${plural}`}
            </button>
          </>
        ) : (
          <>
            <button type="button" className={btnSecondary} onClick={onClose}>
              Annuler
            </button>
            <button type="button" className={btnPrimary} onClick={review} disabled={recipients.length === 0}>
              <Send className="h-4 w-4" aria-hidden />
              Continuer
            </button>
          </>
        )
      }
    >
      {result ? (
        <div role="status" className="space-y-3 text-sm text-slate-700">
          <p className="flex items-center gap-2 font-semibold text-emerald-800">
            <CheckCircle2 className="h-5 w-5" aria-hidden />
            {nf.format(result.sent)} e-mail{result.sent > 1 ? "s" : ""} envoyé{result.sent > 1 ? "s" : ""} sur {nf.format(result.requested)}
          </p>
          {result.stopped ? (
            <p className="rounded-xl bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200">{result.stopped}</p>
          ) : null}
          {result.failed.length + result.notAttempted > 0 ? (
            <div className="rounded-xl bg-red-50 p-3 text-xs text-red-900 ring-1 ring-red-100">
              <p className="font-semibold">
                {nf.format(result.failed.length + result.notAttempted)} non envoyé{result.failed.length + result.notAttempted > 1 ? "s" : ""} (ils restent cochés pour réessayer)
              </p>
              {result.failed.length > 0 ? <p className="mt-1">Échec : {result.failed.map((f) => f.name).join(", ")}</p> : null}
              {result.notAttempted > 0 ? <p className="mt-1">{nf.format(result.notAttempted)} non tenté(s).</p> : null}
            </div>
          ) : null}
          {result.skipped.length > 0 ? (
            <p className="text-xs text-slate-600">
              Ignorés : {result.skipped.map((s) => `${s.name} (${SKIP_LABEL[s.reason]})`).join(", ")}
            </p>
          ) : null}
        </div>
      ) : confirming ? (
        <div className="space-y-3 text-sm text-slate-700">
          <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              {count} e-mail{plural} vont réellement partir. L&apos;envoi ne peut pas être annulé.
            </span>
          </p>
          <dl className="space-y-2">
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">Objet</dt>
              <dd className="font-semibold text-slate-900 [overflow-wrap:anywhere]">{subject}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500">Message</dt>
              <dd className="max-h-48 overflow-y-auto whitespace-pre-line rounded-xl bg-slate-50 p-3 text-slate-800 [overflow-wrap:anywhere]">
                {message}
              </dd>
            </div>
          </dl>
          {busy ? (
            <p role="status" className="flex items-center gap-2 text-slate-700">
              <Loader2 className="h-4 w-4 animate-spin text-[#3B63D6] motion-reduce:animate-none" aria-hidden />
              Envoi en cours, ne fermez pas cette fenêtre (environ une seconde par destinataire)…
            </p>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4">
          <div>
            <label htmlFor={`${uid}-subject`} className="mb-1 block text-sm font-semibold text-slate-800">
              Objet
            </label>
            <input
              id={`${uid}-subject`}
              type="text"
              value={subject}
              maxLength={SUBJECT_MAX}
              onChange={(e) => {
                setSubject(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Ex. Simplifiez les rendez-vous de {nom}"
              className={fieldCls}
              data-autofocus
            />
          </div>
          <div>
            <label htmlFor={`${uid}-message`} className="mb-1 block text-sm font-semibold text-slate-800">
              Message
            </label>
            <textarea
              id={`${uid}-message`}
              value={message}
              maxLength={MESSAGE_MAX}
              rows={9}
              onChange={(e) => {
                setMessage(e.target.value);
                if (error) setError(null);
              }}
              placeholder={"Bonjour,\n\nNous aimerions présenter Rappel Beauty à {nom}…"}
              className="w-full rounded-xl border-0 bg-white p-3 text-sm text-slate-900 shadow-sm outline-none ring-1 ring-slate-200 placeholder:text-slate-400 focus:ring-2 focus:ring-[#3B63D6]/40"
            />
            <p className="mt-1 text-xs text-slate-500">
              Écrivez <code className="rounded bg-slate-100 px-1">{"{nom}"}</code> pour insérer le nom de chaque prospect. Un message de
              désinscription (« répondez STOP ») est ajouté automatiquement. {nf.format(message.length)} / {nf.format(MESSAGE_MAX)}
            </p>
          </div>
        </div>
      )}
      {error ? (
        <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-100">
          {error}
        </p>
      ) : null}
    </ProspectDialog>
  );
}
