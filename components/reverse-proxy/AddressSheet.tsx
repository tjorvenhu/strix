'use client';

import TrafficSheet, { type TrafficOpening } from '@/components/reverse-proxy/TrafficSheet';
import { useTargetNames } from '@/components/reverse-proxy/useTargetNames';

/** Alles über eine Adresse, von überall aus: was sie aufrief, warum sie abgewiesen wurde, sperren. Geöffnet mit `AddressButton`. */
export default function AddressSheet({ ip, onClose }: { ip: string; onClose: () => void }) {
  const nameOf = useTargetNames();
  const opening: TrafficOpening = { tab: 'ip', pin: { dim: 'ip', value: ip }, pinTab: 'requests' };
  return <TrafficSheet nameOf={nameOf} scope="" opening={opening} onClose={onClose} />;
}
