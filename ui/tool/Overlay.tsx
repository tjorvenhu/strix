"use client"

import type { ComponentPropsWithoutRef } from "react"
import { createPortal } from "react-dom"

/**
 * Die Fläche hinter einem Fenster. Jedes Fenster steht darin und damit am Ende von `body`, egal wo
 * es im Code aufgeht. Im Baum der Seite wäre es an jedes Element gebunden, das sich gerade bewegt
 * (`transform` ist der Bezugsrahmen für `position: fixed`): öffnet sich ein Fenster, während die Seite
 * einblendet, stünde es erst am falschen Ort und spränge dann in die Mitte.
 */
export function Overlay({ className, ...rest }: ComponentPropsWithoutRef<"div">) {
  return createPortal(<div {...rest} className={className ? `modal-overlay ${className}` : "modal-overlay"} />, document.body)
}
