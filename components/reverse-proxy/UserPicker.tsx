'use client';

import { useEffect, useState } from 'react';
import Link from '@/ui/tool/Link';
import { useApp } from '@/components/AppShell';
import { useAllowed } from '@/components/useAllowed';
import { useT } from '@/lib/i18n/react';

interface Props {
  selected: string[];
  onChange: (users: string[]) => void;
}

/** Wer eine Website aufrufen darf: die Konten von Strix, jedes mit einem Schalter. */
export default function UserPicker({ selected, onChange }: Props) {
  const { apiFetch } = useApp();
  const allowed = useAllowed();
  const { t } = useT();
  const [users, setUsers] = useState<{ $id: string; name: string; email: string }[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    apiFetch('/api/haproxy/site-users')
      .then((res) => res.json())
      .then((data) => {
        if (!live) return;
        if (data.success) setUsers(data.data);
        else setFailed(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [apiFetch]);

  function toggle(id: string) {
    onChange(selected.includes(id) ? selected.filter((user) => user !== id) : [...selected, id]);
  }

  if (failed) return <span className="form-hint">{t('Die Benutzer konnten nicht geladen werden.')}</span>;
  return (
    <div className="form-group">
      <div className="user-picker" aria-busy={users === null}>
        {users === null
          ? [0, 1].map((row) => <span key={row} className="skeleton user-picker-wait" />)
          : users.map((user) => (
              <label className="user-picker-row" key={user.$id}>
                <span className="user-picker-mark" aria-hidden="true">
                  {(user.name || user.email).slice(0, 1).toUpperCase()}
                </span>
                <span className="user-picker-text">
                  <span>{user.name}</span>
                  <span className="user-picker-mail">{user.email}</span>
                </span>
                <span className="toggle-switch">
                  <input type="checkbox" checked={selected.includes(user.$id)} onChange={() => toggle(user.$id)} />
                  <span className="toggle-slider" />
                </span>
              </label>
            ))}
      </div>
      <span className="form-hint">
        {t('Apps, die sich nicht im Browser anmelden, kommen nicht durch.')}{' '}
        {allowed('POST /api/users') && <Link href="/users">{t('Benutzer verwalten')}</Link>}
      </span>
    </div>
  );
}
