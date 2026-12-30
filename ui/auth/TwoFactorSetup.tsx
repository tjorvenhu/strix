"use client"

import { useEffect, useState, useRef, type FormEvent } from "react"
import { useT } from "@/lib/i18n/react"
import { ShieldCheck, Copy, Check, Download, Loader2, ArrowLeft, ArrowRight, X } from "lucide-react"
import { RecoveryCodeGrid, useRecoveryCodeActions } from "./RecoveryCodes"
import { Overlay } from "../tool/Overlay"
import { useToast } from "../tool/Toast"
import { useCopy } from "../tool/useCopy"
import { errorText } from "../tool/errorText"

export interface TwoFactorSetupProps {
  /**
   * Beginnt die Einrichtung beim Server und liefert den QR-Code (als Daten-Adresse) und das
   * Geheimnis zum Abtippen. Wirft mit einer Meldung für den Nutzer, wenn es nicht geht.
   */
  start: () => Promise<{ qrCodeDataUrl: string; manualCode: string }>
  /**
   * Prüft den ersten Code und schaltet den zweiten Faktor scharf. Liefert der Server
   * Wiederherstellungscodes, zeigt der Baustein sie einmal an. Wirft mit einer Meldung
   * für den Nutzer, wenn der Code nicht stimmt.
   */
  verify: (code: string) => Promise<{ recoveryCodes?: string[] } | void>
  onComplete: () => void
  onCancel?: () => void
  /** Pflicht oder freiwillig: ändert nur den ersten Satz. In Strix ist der zweite Faktor freiwillig. */
  required?: boolean
}

type Step = "intro" | "loading" | "scan" | "verify" | "recovery" | "done"

/**
 * Die Einrichtung des zweiten Faktors (TOTP) in vier Schritten: Erklärung, QR-Code,
 * Code prüfen, auf Wunsch Wiederherstellungscodes. Ein Fenster wie jedes andere.
 *
 * Die Anbindung gibt die Seite herein (`start`, `verify`): mal ein Abruf mit
 * CSRF-Kopfzeile, mal ohne. Form und Ablauf stehen hier, die Regeln dazu
 * (`.two-factor-*`) in `css/tool-vocabulary.css`. Was scheitert, erscheint als
 * Meldung: die Fläche braucht den `ToastProvider` des Rahmens.
 */
export default function TwoFactorSetup({ start, verify, onComplete, onCancel, required = false }: TwoFactorSetupProps) {
  const { t, rich } = useT()
  const { notify } = useToast()
  const copyText = useCopy()
  const [step, setStep] = useState<Step>("intro")
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState("")
  const [manualCode, setManualCode] = useState("")
  const [code, setCode] = useState("")
  const [verifying, setVerifying] = useState(false)
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const recovery = useRecoveryCodeActions(recoveryCodes)
  const codeInputRef = useRef<HTMLInputElement>(null)

  // Abbrechen geht bis zur Bestätigung des Codes. Danach ist der zweite Faktor
  // aktiv, und „Abbrechen“ wäre eine Behauptung, die nicht stimmt.
  const cancellable = !!onCancel && (step === "intro" || step === "loading" || step === "scan" || step === "verify")

  useEffect(() => {
    if (!cancellable) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel?.()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [cancellable, onCancel])

  async function startSetup() {
    setStep("loading")
    try {
      const data = await start()
      setQrCodeDataUrl(data.qrCodeDataUrl)
      setManualCode(data.manualCode)
      setStep("scan")
    } catch (err: unknown) {
      notify({
        variant: "error",
        title: t("Einrichtung fehlgeschlagen"),
        message: errorText(err, t("Die Einrichtung ließ sich nicht starten.")),
      })
      setStep("intro")
    }
  }

  async function verifyCode(e: FormEvent) {
    e.preventDefault()
    setVerifying(true)
    try {
      const data = await verify(code)
      if (data && Array.isArray(data.recoveryCodes) && data.recoveryCodes.length > 0) {
        setRecoveryCodes(data.recoveryCodes)
        setStep("recovery")
      } else {
        setStep("done")
        setTimeout(onComplete, 1500)
      }
    } catch (err: unknown) {
      notify({
        variant: "error",
        title: t("Verifizierung fehlgeschlagen"),
        message: errorText(err, t("Der Code ließ sich nicht prüfen.")),
      })
      setCode("")
    } finally {
      setVerifying(false)
    }
  }

  const abort = onCancel && (
    <button type="button" className="btn btn-secondary" onClick={onCancel}>
      {t("Abbrechen")}
    </button>
  )

  return (
    <Overlay>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="two-factor-title">
        <div className="modal-header">
          <h2 className="modal-title" id="two-factor-title">
            {step === "recovery" ? t("Wiederherstellungscodes speichern") : t("Zwei-Faktor-Authentifizierung einrichten")}
          </h2>
          {cancellable && (
            <button type="button" className="modal-close" onClick={onCancel} aria-label={t("Dialog schließen")}>
              <X size={18} />
            </button>
          )}
        </div>

        {step === "intro" && (
          <>
            <div className="modal-body">
              <p className="security-prompt-lead">
                {required
                  ? t("Zur Sicherheit Ihres Kontos ist die Zwei-Faktor-Authentifizierung (2FA) erforderlich.")
                  : t("Mit der Zwei-Faktor-Authentifizierung (2FA) braucht die Anmeldung zusätzlich einen Code von Ihrem Handy.")}{" "}
                {t("Sie benötigen eine Authenticator-App wie:")}
              </p>
              <ul className="two-factor-apps">
                <li>Google Authenticator</li>
                <li>Microsoft Authenticator</li>
                <li>Authy</li>
                <li>1Password</li>
              </ul>
            </div>
            <div className="modal-footer">
              {abort}
              <button type="button" className="btn btn-primary" onClick={startSetup}>
                {t("Einrichtung starten")}
              </button>
            </div>
          </>
        )}

        {step === "loading" && (
          <div className="modal-body">
            <div className="two-factor-state">
              <Loader2 size={32} className="spin" />
              <span>{t("QR-Code wird generiert…")}</span>
            </div>
          </div>
        )}

        {step === "scan" && (
          <>
            <div className="modal-body">
              <p className="form-hint">{t("Scannen Sie den QR-Code mit der App oder tippen Sie den Code ab.")}</p>
              {/* Ein Daten-Bild vom eigenen Server: next/image brächte hier nichts. */}
              <img src={qrCodeDataUrl} alt={t("2FA QR-Code")} width={200} height={200} className="two-factor-qr" />
              <div className="two-factor-secret">
                <code>{manualCode}</code>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void copyText(manualCode)}
                  aria-label={t("Code kopieren")}
                >
                  <Copy size={14} />
                  {t("Kopieren")}
                </button>
              </div>
            </div>
            <div className="modal-footer">
              {abort}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => { setStep("verify"); setTimeout(() => codeInputRef.current?.focus(), 100) }}
              >
                {t("Weiter")}
                <ArrowRight size={16} />
              </button>
            </div>
          </>
        )}

        {step === "verify" && (
          <form onSubmit={verifyCode}>
            <div className="modal-body">
              <div className="form-group">
                <label className="form-label" htmlFor="two-factor-code">
                  {t("Geben Sie den 6-stelligen Code aus Ihrer Authenticator-App ein.")}
                </label>
                <input
                  id="two-factor-code"
                  ref={codeInputRef}
                  className="form-input two-factor-code"
                  type="text"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="000000"
                  autoComplete="one-time-code"
                />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setStep("scan")} disabled={verifying}>
                <ArrowLeft size={16} />
                {t("Zurück")}
              </button>
              <button type="submit" className="btn btn-primary" disabled={verifying || code.length !== 6}>
                {verifying ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />}
                {verifying ? t("Prüfen…") : t("Aktivieren")}
              </button>
            </div>
          </form>
        )}

        {step === "recovery" && (
          <>
            <div className="modal-body">
              <p className="form-hint">
                {rich(
                  "Mit diesen Codes können Sie sich anmelden, falls Sie den Zugriff auf Ihre Authenticator-App verlieren. Jeder Code ist einmal verwendbar und wird {onlyNow} angezeigt.",
                  { onlyNow: <strong>{t("nur jetzt")}</strong> }
                )}{" "}
                {t("Legen Sie sie getrennt von diesem Gerät ab, etwa im Passwortmanager.")}
              </p>
              <RecoveryCodeGrid codes={recoveryCodes} />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={recovery.copy}>
                <Copy size={16} />
                {t("Kopieren")}
              </button>
              <button type="button" className="btn btn-secondary" onClick={recovery.download}>
                <Download size={16} />
                {t("Herunterladen")}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => { setStep("done"); setTimeout(onComplete, 1500) }}
              >
                <Check size={16} />
                {t("Codes gespeichert")}
              </button>
            </div>
          </>
        )}

        {step === "done" && (
          <div className="modal-body">
            <div className="two-factor-state">
              <span className="two-factor-success-icon">
                <Check size={32} strokeWidth={3} />
              </span>
              <strong>{t("2FA erfolgreich aktiviert")}</strong>
            </div>
          </div>
        )}
      </div>
    </Overlay>
  )
}
