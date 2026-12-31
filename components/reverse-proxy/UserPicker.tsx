'use client';

import { useEffect, useState } from 'react';
import { UsersRound } from 'lucide-react';
import Link from '@/ui/tool/Link';
import SearchField from '@/ui/tool/SearchField';
import { useApp } from '@/components/AppShell';
import { useAllowed } from '@/components/useAllowed';
import { useT } from '@/lib/i18n/react';

interface Props {
  selected: string[];
  onChange: (users: string[]) => void;
  /** Mit Benutzergruppen: die gewählten. Fehlt es, stehen nur einzelne Konten zur Wahl. */
  groups?: string[];
  onGroups?: (groups: string[]) => void;
  /** Was unter der Auswahl steht. Ohne Angabe der Satz zur Anmeldung vor einer Website, `null`: nichts. */
  note?: string | null;
}

interface Choices {
  users: { $id: string; name: string; email: string }[];
  groups: { id: string; name: string }[];
}

/** Ab so vielen Zeilen lohnt sich das Suchfeld. */
const SEARCH_FROM = 9;

const toggled = (list: string[], id: string) => (list.includes(id) ? list.filter((entry) => entry !== id) : [...list, id]);

/** Wer eine Website aufrufen darf oder zu einer Benutzergruppe gehört, jeder Eintrag mit einem Schalter. */
export default function UserPicker({ selected, onChange, groups, onGroups, note }: Props) {
  const { apiFetch } = useApp();
  const allowed = useAllowed();
  const { t } = useT();
  const [choices, setChoices] = useState<Choices | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  /** Wer beim Öffnen schon gewählt war, steht oben. Danach springt keine Zeile mehr. */
  const [chosen] = useState(() => new Set([...selected, ...(groups ?? [])]));

  useEffect(() => {
    let live = true;
    apiFetch('/api/haproxy/site-users')
      .then((res) => res.json())
      .then((data) => {
        if (!live) return;
        if (data.success) setChoices(data.data);
        else setFailed(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [apiFetch]);

  if (failed) return <span className="form-hint">{t('Die Benutzer konnten nicht geladen werden.')}</span>;

  const rows = choices && [
    ...(onGroups ? choices.groups : []).map(({ id, name }) => ({
      id,
      name,
      detail: t('Benutzergruppe'),
      group: true,
      checked: groups?.includes(id) === true,
      toggle: () => onGroups?.(toggled(groups ?? [], id)),
    })),
    ...choices.users.map(({ $id, name, email }) => ({
      id: $id,
      name,
      detail: email,
      group: false,
      checked: selected.includes($id),
      toggle: () => onChange(toggled(selected, $id)),
    })),
  ];
  rows?.sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id)));
  const needle = query.trim().toLowerCase();
  const shown = rows?.filter((row) => !needle || `${row.name} ${row.detail}`.toLowerCase().includes(needle));

  return (
    <div className="form-group">
      {rows && rows.length >= SEARCH_FROM && (
        <SearchField value={query} onChange={setQuery} placeholder={t('Benutzer suchen')} />
      )}
      <div className="user-picker" aria-busy={rows === null}>
        {!shown
          ? [0, 1].map((row) => <span key={row} className="skeleton user-picker-wait" />)
          : shown.map((row) => (
              <label className="user-picker-row" key={row.id}>
                <span className="user-picker-mark" aria-hidden="true">
                  {row.group ? <UsersRound size={16} /> : (row.name || row.detail).slice(0, 1).toUpperCase()}
                </span>
                <span className="user-picker-text">
                  <span>{row.name}</span>
                  <span className="user-picker-mail">{row.detail}</span>
                </span>
                <span className="toggle-switch">
                  <input type="checkbox" checked={row.checked} onChange={row.toggle} />
                  <span className="toggle-slider" />
                </span>
              </label>
            ))}
        {shown?.length === 0 && <span className="user-picker-empty">{t('Kein Benutzer passt dazu.')}</span>}
      </div>
      {onGroups && (
        <span className="form-hint">
          {note === undefined ? t('Apps, die sich nicht im Browser anmelden, kommen nicht durch.') : note}{' '}
          {allowed('POST /api/users') && <Link href="/users">{t('Benutzer verwalten')}</Link>}
        </span>
      )}
    </div>
  );
}
