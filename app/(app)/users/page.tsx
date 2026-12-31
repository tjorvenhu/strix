'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { lastKept, useKeep } from '@/ui/tool/useKept';
import { Fingerprint, Plus, UserRound, UsersRound } from 'lucide-react';
import AreaTabs, { useArea, type Area } from '@/components/AreaTabs';
import ErrorNote from '@/components/ErrorNote';
import { SkeletonTable } from '@/components/Skeleton';
import { useApp } from '@/components/AppShell';
import { useAllowed } from '@/components/useAllowed';
import { usePolling } from '@/components/usePolling';
import AccountsPanel from '@/components/users/AccountsPanel';
import GroupsPanel from '@/components/users/GroupsPanel';
import ProvidersPanel, { type ProviderData } from '@/components/users/ProvidersPanel';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
// Nur Typen: die Dateien dahinter erreichen `lib/db`.
import type { PublicUser } from '@/lib/auth/users';
import type { GroupView } from '@/lib/auth/group-actions';

/**
 * Benutzer: Konten, Benutzergruppen und die Anbieter, über die man sich anmeldet. Die Anbieter gehören
 * zu den Enterprise-Funktionen, ausgeschaltet fehlt ihr Reiter.
 */

type UsersArea = 'konten' | 'gruppen' | 'anbieter';

const AREAS: Area<UsersArea>[] = [
  { key: 'konten', label: msgid('Konten'), icon: UserRound },
  { key: 'gruppen', label: msgid('Benutzergruppen'), icon: UsersRound },
  { key: 'anbieter', label: msgid('Anbieter'), icon: Fingerprint },
];

const CREATE: Record<UsersArea, string> = {
  konten: msgid('Benutzer anlegen'),
  gruppen: msgid('Benutzergruppe anlegen'),
  anbieter: msgid('Anbieter anlegen'),
};

interface Loaded {
  users: PublicUser[];
  groups: GroupView[];
  sources: ProviderData;
}

const NO_SOURCES: ProviderData = { providers: [], returnUrl: null, returnHost: null, publicUrl: null };

export default function UsersPage() {
  return (
    <Suspense fallback={<SkeletonTable columns={6} rows={4} />}>
      <UsersView />
    </Suspense>
  );
}

function UsersView() {
  const { apiFetch, session } = useApp();
  const manage = useAllowed()('POST /api/users');
  const { t } = useT();
  const extended = session.features?.oidc === true;
  const areas = extended ? AREAS : AREAS.filter((entry) => entry.key !== 'anbieter');
  const [area, selectArea] = useArea(areas, '/users');
  const [data, setData] = useState<Loaded | null>(() => lastKept('users') ?? null);
  useKeep('users', data);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    const get = async (path: string) => {
      const res = await apiFetch(path);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      return body.data;
    };
    try {
      const [users, groups, sources] = await Promise.all([
        get('/api/users'),
        get('/api/user-groups'),
        extended ? get('/api/identity-providers') : NO_SOURCES,
      ]);
      setData({ users, groups, sources });
      setError('');
    } catch {
      setError(t('Die Benutzer konnten nicht geladen werden.'));
    }
  }, [apiFetch, extended, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Konten können in einem anderen Fenster entstehen oder verschwinden.
  usePolling(load, 30_000);

  const dialog = { creating, onCloseCreate: () => setCreating(false), reload: load };
  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('Benutzer')}</h1>
          <p className="page-subtitle">{t('Wer Strix verwaltet und wer auf geschützte Websites darf.')}</p>
        </div>
        <div className="page-actions">
          {manage && (
            <button className="btn btn-primary" onClick={() => setCreating(true)} disabled={!data || (area === 'anbieter' && !data.sources.returnUrl)}>
              <Plus size={16} />
              {t(CREATE[area])}
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-danger sys-block"><ErrorNote text={error} /></div>}
      {<AreaTabs areas={areas} value={area} onChange={selectArea} />}

      {!data ? (
        !error && <SkeletonTable columns={6} rows={4} />
      ) : area === 'konten' ? (
        <AccountsPanel users={data.users} {...dialog} />
      ) : area === 'gruppen' ? (
        <GroupsPanel groups={data.groups} providers={data.sources.providers} {...dialog} />
      ) : (
        <ProvidersPanel data={data.sources} {...dialog} />
      )}
    </>
  );
}
