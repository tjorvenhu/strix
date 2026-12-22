'use client';

import { usePathname } from 'next/navigation';
import { useT } from '@/lib/i18n/react';
import { activeArea, areaSection } from './Sidebar';

/**
 * Die Zeile über dem Titel: „Sicherheit / Zertifikate". Bereich und Name kommen
 * aus der Navigation, keine Seite schreibt sie selbst. Sie bildet mit dem
 * Seitenkopf darunter eine Fläche (`.page-crumb-bar`, `.page-header`).
 */
export default function PageCrumbs() {
  const pathname = usePathname();
  const { t } = useT();
  const page = activeArea(pathname);
  const section = areaSection(pathname);
  if (!page) return null;
  return (
    <p className="page-crumb-bar">
      {section ? t(section) : 'Strix'}
      <span aria-hidden="true">/</span>
      <span className="page-crumb-bar__page">{t(page)}</span>
    </p>
  );
}
