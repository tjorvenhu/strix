'use client';

import { useState } from 'react';
import { Pencil, Plus, Save, Trash2, UsersRound } from 'lucide-react';
import EntryList from '@/components/EntryList';
import FormDialog from '@/components/FormDialog';
import OwnPasswordField from '@/components/OwnPasswordField';
import Select from '@/components/Select';
import UserPicker from '@/components/reverse-proxy/UserPicker';
import { useApp } from '@/components/AppShell';
import { useConfirm } from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { errorText } from '@/components/errorText';
import { useAllowed } from '@/components/useAllowed';
import { InfoHint } from '@/ui/primitives/InfoHint';
import { ACCESS_LEVELS, ROLE_LABELS, type AccessLevel } from '@/lib/access';
import { GROUP_NAME_MAX, widensToAll, type UserGroupData } from '@/lib/auth/oidc/rules';
import type { GroupView } from '@/lib/auth/group-actions';
import type { ProviderView } from '@/lib/auth/oidc/providers';
import { msgid } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';

interface Props {
  groups: GroupView[];
  providers: ProviderView[];
  creating: boolean;
  onCloseCreate: () => void;
  reload: () => Promise<void>;
}

/** Benutzergruppen: wer dazugehört und was die Mitglieder dürfen. */
export default function GroupsPanel({ groups, providers, creating, onCloseCreate, reload }: Props) {
  const { apiFetch } = useApp();
  const manage = useAllowed()('POST /api/user-groups');
  const confirm = useConfirm();
  const { notify } = useToast();
  const { t } = useT();
  const [editing, setEditing] = useState<GroupView | null>(null);

  async function remove(group: GroupView) {
    await confirm({
      title: t('Benutzergruppe entfernen?'),
      message: t('„{name}“ verschwindet auch aus der Freigabe von Websites. Ihre Mitglieder kommen dort nur noch hinein, wenn sie selbst freigegeben sind.', { name: group.name }),
      confirmLabel: t('Entfernen'),
      variant: 'danger',
      failedTitle: t('Entfernen fehlgeschlagen'),
      onConfirm: async () => {
        const res = await apiFetch(`/api/user-groups/${group.id}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        await reload();
        notify({ variant: 'success', message: t('„{name}“ ist entfernt.', { name: group.name }) });
      },
    });
  }

  return (
    <>
      {groups.length === 0 ? (
        <div className="empty-state">
          <UsersRound size={40} />
          <h3>{t('Noch keine Benutzergruppe')}</h3>
          <p>{t('Geben Sie Websites für eine ganze Gruppe frei, statt für jedes Konto einzeln.')}</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table table-cards">
            <thead>
              <tr>
                <th>{t('Name')}</th>
                <th>{t('Mitglieder')}</th>
                <th>{t('Gruppe beim Anbieter')}</th>
                <th>{t('Zugriff auf Strix')}</th>
                <th aria-label={t('Aktionen')} />
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => (
                <tr key={group.id}>
                  <td data-label="primary">
                    {manage ? (
                      <button type="button" className="address-link" onClick={() => setEditing(group)}>{group.name}</button>
                    ) : (
                      group.name
                    )}
                  </td>
                  <td data-label={t('Mitglieder')}>{group.allMembers.length}</td>
                  <td data-label={t('Gruppe beim Anbieter')}>{group.claims.map((claim) => claim.value).join(', ') || '–'}</td>
                  <td data-label={t('Zugriff auf Strix')}>{group.role ? t(ROLE_LABELS[group.role]) : t('Keiner')}</td>
                  <td data-label="actions">
                    {manage && (
                      <div className="actions strix-actions-end">
                        <button className="btn btn-ghost btn-icon btn-sm" data-tooltip={t('Bearbeiten')} data-tooltip-pos="left" aria-label={t('{name} bearbeiten', { name: group.name })} onClick={() => setEditing(group)}>
                          <Pencil size={16} />
                        </button>
                        <button className="btn btn-ghost btn-icon btn-sm" data-tooltip={t('Entfernen')} data-tooltip-pos="left" aria-label={t('{name} entfernen', { name: group.name })} onClick={() => remove(group)}>
                          <Trash2 size={16} />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(creating || editing) && (
        <GroupDialog
          group={editing}
          providers={providers}
          onSaved={reload}
          onClose={() => {
            setEditing(null);
            onCloseCreate();
          }}
        />
      )}
    </>
  );
}

const ROLE_OPTIONS = [{ value: '', label: msgid('Keiner') }, ...ACCESS_LEVELS.map((level) => ({ value: level as string, label: ROLE_LABELS[level] }))];

function GroupDialog({ group, providers, onSaved, onClose }: { group: GroupView | null; providers: ProviderView[]; onSaved: () => Promise<void>; onClose: () => void }) {
  const { apiFetch } = useApp();
  const { notify } = useToast();
  const { t } = useT();
  const [name, setName] = useState(group?.name ?? '');
  const [role, setRole] = useState<string>(group?.role ?? '');
  const [members, setMembers] = useState<string[]>(group?.members ?? []);
  const [claims, setClaims] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(providers.map((provider) => [provider.id, group?.claims.filter((claim) => claim.provider === provider.id).map((claim) => claim.value) ?? []]))
  );
  const [ownPassword, setOwnPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const next: UserGroupData = {
    name,
    role: (role || null) as AccessLevel | null,
    members,
    claims: Object.entries(claims).flatMap(([provider, values]) => values.map((value) => value.trim()).filter(Boolean).map((value) => ({ provider, value }))),
  };
  const needsOwnPassword = widensToAll(group ?? { name: '', role: null, members: [], claims: [] }, next);
  const withGroups = providers.filter((provider) => provider.groupsClaim);

  async function submit() {
    setSaving(true);
    try {
      const res = await apiFetch(group ? `/api/user-groups/${group.id}` : '/api/user-groups', {
        method: group ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...next, ...(needsOwnPassword ? { ownPassword } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      await onSaved();
      onClose();
      notify({ variant: 'success', message: t('„{name}“ ist gespeichert.', { name: name.trim() }) });
    } catch (err: unknown) {
      notify({ variant: 'error', title: t('Speichern fehlgeschlagen'), message: errorText(err, t('Die Benutzergruppe ließ sich nicht speichern.')) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormDialog
      title={t(group ? 'Benutzergruppe bearbeiten' : 'Benutzergruppe anlegen')}
      subject={group?.name}
      icon={group ? Save : Plus}
      submitLabel={t(group ? 'Speichern' : 'Anlegen')}
      busy={saving}
      onSubmit={submit}
      onClose={onClose}
    >
      <div className="form-row">
        <div className="form-group">
          <label className="form-label" htmlFor="groupName">{t('Name')}</label>
          <input id="groupName" className="form-input" required maxLength={GROUP_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('Technik')} autoComplete="off" autoFocus />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="groupRole">
            {t('Zugriff auf Strix')}
            <InfoHint text={t('Was die Mitglieder in dieser Oberfläche dürfen. Eine eigene, höhere Rolle am Konto bleibt. Für die Freigabe von Websites braucht es keinen.')} />
          </label>
          <Select id="groupRole" value={role} onChange={setRole} options={ROLE_OPTIONS.map((option) => ({ ...option, label: t(option.label) }))} />
        </div>
      </div>

      {withGroups.map((provider) => (
        <div className="form-group" key={provider.id}>
          <span className="form-label">
            {t('Gruppen bei {provider}', { provider: provider.name })}
            <InfoHint
              text={t(
                provider.kind === 'entra'
                  ? 'Wer dort in einer dieser Gruppen ist, gehört dazu. Entra schickt keine Namen: tragen Sie die Objekt-ID der Gruppe ein.'
                  : 'Wer dort in einer dieser Gruppen ist, gehört dazu. Tragen Sie den Namen genau so ein, wie der Anbieter ihn schickt.'
              )}
            />
          </span>
          <EntryList
            values={claims[provider.id] ?? []}
            onChange={(values) => setClaims({ ...claims, [provider.id]: values })}
            placeholder={provider.kind === 'entra' ? '00000000-0000-0000-0000-000000000000' : 'technik'}
            label={(index) => t('Gruppe {index}', { index })}
            add={t('Gruppe hinzufügen')}
            disabled={saving}
            keepOne={false}
          />
        </div>
      ))}

      <div className="form-group">
        <span className="form-label">{t(withGroups.length > 0 ? 'Außerdem einzelne Benutzer' : 'Mitglieder')}</span>
        <UserPicker selected={members} onChange={setMembers} />
      </div>

      {needsOwnPassword && (
        <OwnPasswordField id="groupOwnPassword" value={ownPassword} onChange={setOwnPassword} hint={t('Zur Sicherheit: Die Mitglieder dürfen danach alles.')} disabled={saving} />
      )}
    </FormDialog>
  );
}
