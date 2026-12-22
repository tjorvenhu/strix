'use client';

import {
  AlertTriangle, BadgeCheck, Cog, FileSearch, Globe, Rocket, ScanSearch, Sparkles, type LucideIcon,
} from 'lucide-react';
import { ringShare, type StageIcon } from './progress';

const ICONS: Record<StageIcon, LucideIcon> = {
  read: FileSearch,
  dns: Globe,
  certificate: BadgeCheck,
  check: ScanSearch,
  live: Rocket,
  clean: Sparkles,
  work: Cog,
};

export type VisualTone = 'running' | 'success' | 'warning' | 'error';

const RADIUS = 20;
const LENGTH = 2 * Math.PI * RADIUS;

/**
 * Der Ring: füllt sich mit jedem Schritt, in der Mitte das Zeichen des Schritts. Am
 * Ende schließt er sich, und das Häkchen zeichnet sich hinein. Schmuck: den Zustand
 * sagt der Text daneben.
 */
export function RunRing({
  index, count, icon, tone, large = false,
}: {
  index: number;
  count: number;
  icon: StageIcon;
  tone: VisualTone;
  large?: boolean;
}) {
  const Icon = tone === 'error' || tone === 'warning' ? AlertTriangle : ICONS[icon];
  const share = tone === 'running' ? ringShare(index, count) : 1;
  return (
    <span className={['run-ring', `run-ring--${tone}`, large ? 'run-ring--large' : ''].join(' ')} aria-hidden="true">
      <svg viewBox="0 0 48 48" className="run-ring__svg">
        <circle className="run-ring__disc" cx="24" cy="24" r="15" />
        <circle className="run-ring__track" cx="24" cy="24" r={RADIUS} />
        <circle
          className="run-ring__bar"
          cx="24"
          cy="24"
          r={RADIUS}
          strokeDasharray={LENGTH}
          strokeDashoffset={LENGTH * (1 - share)}
        />
        {tone === 'success' && <path className="run-ring__check" d="M16.5 24.5l5 5 10-11" pathLength={1} />}
      </svg>
      {tone !== 'success' && (
        <span className="run-ring__icon" key={tone === 'running' ? icon : tone}>
          <Icon size={large ? 26 : 17} strokeWidth={1.75} />
        </span>
      )}
    </span>
  );
}

/** Ein Text, der beim Wechsel nach oben hinausgleitet, während der neue von unten kommt. */
export function SwapText({ text, className }: { text: string; className?: string }) {
  return (
    <span className={className ? `swap-text ${className}` : 'swap-text'}>
      <span key={text} className="swap-text__in">
        {text}
      </span>
    </span>
  );
}

/** Ein Balken je Schritt. Über den laufenden wandert ein Licht. */
export function RunBars({ index, count, tone }: { index: number; count: number; tone: VisualTone }) {
  return (
    <span className={['run-bars', `run-bars--${tone}`].join(' ')} aria-hidden="true">
      {Array.from({ length: Math.max(count, 1) }, (_, i) => (
        <span key={i} className={`run-bar${i < index ? ' is-done' : i === index && tone === 'running' ? ' is-active' : ''}`} />
      ))}
    </span>
  );
}
