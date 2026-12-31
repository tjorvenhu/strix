'use client';

import type { ReactNode } from 'react';
import Link from '@/ui/tool/Link';
import { usePathname } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { NAV_PAGES } from './Sidebar';

/**
 * Der Kopf einer Unterseite: wo es einen gibt, der Rückweg, darunter Titel und ein
 * kurzer Satz. Seiten mit eigenem Eintrag in der Leiste brauchen keinen Rückweg.
 * Die Klassen stehen in `ui/css/tool-vocabulary.css` (`page-heading`, `page-back`).
 */
export default function PageHeading({
  title,
  back,
  note,
}: {
  title: ReactNode;
  /** Ein Link oder, wo der Rückweg ein Zustand der Seite ist, ein Klick. */
  back?: { label: string; href: string } | { label: string; onClick: () => void };
  /** Ein kurzer Satz unter dem Titel. Lange Erklärungen gehören nicht hierher. */
  note?: ReactNode;
}) {
  const pathname = usePathname();
  const showBack = back && !('href' in back && NAV_PAGES.some((page) => page.href === pathname));
  return (
    <div className="page-heading">
      {showBack &&
        ('href' in back ? (
          <Link className="page-back" href={back.href}>
            <ArrowLeft size={14} />
            {back.label}
          </Link>
        ) : (
          <button type="button" className="page-back" onClick={back.onClick}>
            <ArrowLeft size={14} />
            {back.label}
          </button>
        ))}
      <h1 className="page-title">{title}</h1>
      {note && <p className="page-subtitle">{note}</p>}
    </div>
  );
}
