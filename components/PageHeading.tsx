'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { NAV_PAGES } from './Sidebar';

/**
 * Der Kopf einer Unterseite: Titel, darunter ein kurzer Satz und, wo es einen
 * gibt, der Rückweg. Seiten mit eigenem Eintrag in der Leiste brauchen keinen:
 * wo man ist, steht in der Zeile darüber (`PageCrumbs`), und der Weg zurück ist
 * ein Klick in der Leiste. Die Klassen stehen in `ui/css/tool-vocabulary.css`
 * (`page-heading`, `page-crumbs`, `page-back`).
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
      <h1 className="page-title">{title}</h1>
      {(showBack || note) && (
        <div className="page-crumbs">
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
          {note && <span>{note}</span>}
        </div>
      )}
    </div>
  );
}
