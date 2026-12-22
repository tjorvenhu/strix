/**
 * Eine tote Kopie eines Elements, das gerade aus dem Baum gefallen ist: sie blendet an seiner
 * Stelle aus. Nimmt keine Klicks und keinen Fokus an und ist für Vorleser nicht da.
 */
export function ghostOf<T extends HTMLElement>(node: T, className: string): T {
  const ghost = node.cloneNode(true) as T
  ghost.classList.add(className)
  ghost.setAttribute("aria-hidden", "true")
  ghost.inert = true
  ghost.removeAttribute("id")
  for (const element of ghost.querySelectorAll("[id]")) element.removeAttribute("id")

  // `cloneNode` nimmt Getipptes nicht mit. Und mit seinem `name` schaltete ein kopierter Radioknopf
  // den echten aus, mit `required` hielte ein leeres Feld das Absenden auf.
  const fields = "input, textarea"
  const originals = node.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(fields)
  ghost.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(fields).forEach((field, index) => {
    field.removeAttribute("name")
    field.required = false
    const original = originals[index]
    if (field instanceof HTMLInputElement && original instanceof HTMLInputElement) {
      field.checked = original.checked
      if (field.type === "file") return
    }
    field.value = original.value
  })
  return ghost
}
