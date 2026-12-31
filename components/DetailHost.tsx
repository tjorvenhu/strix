'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { subscribeDetails, type Detail } from '@/components/details';

// Erst beim ersten Klick geladen: die Diagramme darin braucht nicht jede Seite.
const AddressSheet = dynamic(() => import('@/components/reverse-proxy/AddressSheet'), { ssr: false });
const AccountSheet = dynamic(() => import('@/components/users/AccountSheet'), { ssr: false });

/** Die geöffneten Fenster, das jüngste oben: aus einem Konto heraus öffnet sich eine Adresse darüber. */
export default function DetailHost() {
  const pathname = usePathname();
  const [state, setState] = useState<{ path: string; open: Detail[] }>({ path: pathname, open: [] });
  // Ein Link in einem Fenster führt auf eine andere Seite: dort steht keines mehr offen.
  if (state.path !== pathname) setState({ path: pathname, open: [] });

  useEffect(() => subscribeDetails((detail) => setState((current) => ({ ...current, open: [...current.open, detail] }))), []);
  const close = () => setState((current) => ({ ...current, open: current.open.slice(0, -1) }));

  return state.open.map(({ kind, value }, index) =>
    kind === 'address' ? <AddressSheet key={index} ip={value} onClose={close} /> : <AccountSheet key={index} email={value} onClose={close} />
  );
}
