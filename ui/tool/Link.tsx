"use client"

import NextLink from "next/link"
import type { ComponentProps, ReactElement } from "react"

/**
 * Der Link in der Oberfläche. Ohne das Vorladen von Next: das fragte je sichtbarem Link zweimal an
 * und bekam nichts, denn jede Seite ist dynamisch. Vorab holt `ToolShell`, wenn jemand darauf zeigt.
 */
export default function Link(props: Omit<ComponentProps<typeof NextLink>, "prefetch">): ReactElement {
  return <NextLink {...props} prefetch={false} />
}
