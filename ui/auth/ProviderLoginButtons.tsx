"use client"

import { Fingerprint } from "lucide-react"
import { useT } from "@/lib/i18n/react"

/**
 * „Mit … anmelden“ unter dem Anmeldeformular, je Anbieter ein Knopf. Links und keine Knöpfe mit
 * `fetch`: der Weg führt auf die Seite des Anbieters. Gestalt wie `PasskeyLoginButton.tsx`.
 */
export default function ProviderLoginButtons({ providers, hrefOf }: { providers: { id: string; name: string }[]; hrefOf: (id: string) => string }) {
  const { t } = useT()
  if (providers.length === 0) return null
  return (
    <div className="auth-passkey">
      <div className="auth-divider" role="separator">
        <span>{t("oder")}</span>
      </div>
      <div className="auth-providers">
        {providers.map(({ id, name }) => (
          <a key={id} className="btn-secondary auth-passkey__btn" href={hrefOf(id)}>
            <Fingerprint size={15} aria-hidden="true" />
            {t("Mit {name} anmelden", { name })}
          </a>
        ))}
      </div>
    </div>
  )
}
