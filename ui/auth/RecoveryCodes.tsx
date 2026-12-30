"use client"

import { useT } from "@/lib/i18n/react"
import { useCopy } from "../tool/useCopy"

/**
 * Wiederherstellungscodes zum einmaligen Ansehen: die Liste und was man mit ihr
 * tut (kopieren, als Textdatei laden). Die Knöpfe setzt jede Stelle selbst.
 */
export function RecoveryCodeGrid({ codes }: { codes: string[] }) {
  return (
    <div className="recovery-codes">
      {codes.map((rc) => (
        <code key={rc}>{rc}</code>
      ))}
    </div>
  )
}

/**
 * Kopieren scheitert ohne HTTPS: die Zwischenablage gibt es nur in einem
 * sicheren Kontext, und Strix läuft in der Einrichtung unter IP und Port. Dann
 * sagt die Meldung von `copy`, wie es weitergeht, und das Herunterladen geht
 * trotzdem. Braucht den `ToastProvider` des Rahmens.
 */
export function useRecoveryCodeActions(codes: string[]) {
  const { t } = useT()
  const copyText = useCopy()

  const copy = () =>
    copyText(codes.join("\n"), t("Kopieren nicht möglich. Bitte laden Sie die Codes herunter oder markieren Sie sie von Hand."))

  function download() {
    const text = [t("Wiederherstellungscodes für Strix ({host})", { host: window.location.host }), "", ...codes, ""].join("\n")
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }))
    const link = document.createElement("a")
    link.href = url
    link.download = "strix-recovery-codes.txt"
    link.click()
    URL.revokeObjectURL(url)
  }

  return { copy, download }
}
