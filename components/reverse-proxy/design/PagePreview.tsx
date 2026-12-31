'use client';

import { useDeferredValue, useEffect, useRef, useState, type ReactNode } from 'react';
import { Monitor, Moon, Smartphone, Sun } from 'lucide-react';
import { useT } from '@/lib/i18n/react';
import Segmented from '@/ui/tool/Segmented';

/**
 * Eine fertige Seite, verkleinert im Rahmen: für die Fehlerseiten und das Captive Portal.
 *
 * ── Warum `iframe` mit `sandbox` ──
 *
 * Die Seite bringt ihr eigenes `<style>` mit und würde sonst die Oberfläche
 * umfärben. Das leere `sandbox` nimmt ihr außerdem alles, was sie hier nicht
 * braucht: Skripte (sie blenden „Zurück" ein), das Abschicken des Formulars,
 * den Zugriff auf die Sitzung. `srcDoc` und kein Verweis auf eine Route: der
 * Entwurf ist noch nirgends gespeichert, und die CSP der Oberfläche
 * (`next.config.ts`) erlaubt ein solches Dokument samt eingebettetem Logo
 * (`img-src data:`), ohne dass sie sich dafür ändern müsste.
 *
 * `inert`: ein Klick auf „Zur Startseite" lüde sonst Strix in den Rahmen.
 *
 * Die Seite im Rahmen spricht die Sprache des Designs (`design.locale`), alles
 * drumherum die der Oberfläche.
 *
 * ── Hell und dunkel ──
 *
 * Die Seite von Strix folgt `prefers-color-scheme` des Besuchers, eine eigene
 * Vorlage kann es auch. Im Rahmen gilt dafür das `color-scheme` des `iframe`
 * selbst, nicht das des Rechners, an dem jemand Strix bedient: so zeigt der
 * Umschalter beide Fassungen, ohne das Dokument anzufassen.
 *
 * ── Warum verkleinert ──
 *
 * Die Fehlerseite hat unter 640 px eine eigene Anordnung. In einer Spalte von
 * 500 px sähe man immer nur die, also nie, was ein Besucher am Bildschirm
 * sieht. Der Rahmen bekommt deshalb die Maße eines Bildschirms und wird als
 * Ganzes auf die Breite der Spalte verkleinert.
 */

const VIEWPORTS = {
  wide: { width: 1280, height: 800 },
  narrow: { width: 390, height: 760 },
} as const;

type Viewport = keyof typeof VIEWPORTS;

type Scheme = 'light' | 'dark';

export default function PagePreview({
  html: given,
  title,
  pick,
  children,
}: {
  html: string;
  title: string;
  /** Die Auswahl der Seite, links in der Leiste. */
  pick: ReactNode;
  /** Was unter der Seite steht. */
  children?: ReactNode;
}) {
  const { t } = useT();
  const html = useDeferredValue(given);
  const [viewport, setViewport] = useState<Viewport>('wide');
  const [scheme, setScheme] = useState<Scheme>('light');
  const [available, setAvailable] = useState(0);
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setAvailable(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Ein dunkler Hintergrund oder eine eigene Datei ohne die Regel sieht immer gleich aus: dort gibt es nichts umzuschalten.
  const adaptive = html.includes('prefers-color-scheme');
  const { width, height } = VIEWPORTS[viewport];
  const scale = Math.min(1, available / width);
  return (
    <div className="card strix-design-preview">
      <div className="strix-design-bar">
        {pick}
        <Segmented
          label={t('Breite der Vorschau')}
          value={viewport}
          options={[
            { value: 'wide', label: t('Bildschirm'), icon: <Monitor size={15} /> },
            { value: 'narrow', label: t('Handy'), icon: <Smartphone size={15} /> },
          ]}
          onChange={setViewport}
        />
        {adaptive && (
          <Segmented
            label={t('Farbschema des Besuchers')}
            value={scheme}
            options={[
              { value: 'light', label: t('Hell'), icon: <Sun size={15} />, iconOnly: true },
              { value: 'dark', label: t('Dunkel'), icon: <Moon size={15} />, iconOnly: true },
            ]}
            onChange={setScheme}
          />
        )}
      </div>

      <div className="strix-design-stage" ref={stage} style={{ height: height * scale }}>
        <iframe
          className="strix-design-frame"
          title={title}
          sandbox=""
          inert
          srcDoc={html}
          style={{
            width,
            height,
            colorScheme: scheme,
            transform: `scale(${scale})`,
            marginLeft: Math.max(0, (available - width * scale) / 2),
          }}
        />
      </div>

      {children}
    </div>
  );
}
