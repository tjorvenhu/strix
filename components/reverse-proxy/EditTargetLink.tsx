'use client';

import { Eye, Pencil } from 'lucide-react';
import Link from '@/ui/tool/Link';
import { useAllowed } from '@/components/useAllowed';
import { useT } from '@/lib/i18n/react';

/** Von einer anderen Seite zum Fenster eines Ziels. Wer es nicht ändern darf, sieht es sich dort an. */
export default function EditTargetLink({ href }: { href: string }) {
  const editable = useAllowed()('PATCH /api/haproxy/services/x');
  const { t } = useT();
  return (
    <Link className="btn btn-secondary" href={href}>
      {editable ? <Pencil size={16} /> : <Eye size={16} />}
      {editable ? t('Ziel bearbeiten') : t('Ziel ansehen')}
    </Link>
  );
}
