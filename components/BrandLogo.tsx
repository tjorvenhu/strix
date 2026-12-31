import Image from 'next/image';

/**
 * Das Zeichen von HAProxy, das Strix mitbringt. Die Datei liegt unter
 * `public/brands/` (die Bildmarke des Projekts, 64 px),
 * gezeigt klein neben dem Namen. `unoptimized`: sie ist schon klein.
 */
export type Brand = 'haproxy';

export default function BrandLogo({ brand, size = 16 }: { brand: Brand; size?: number }) {
  return (
    <Image src={`/brands/${brand}.png`} alt="" width={size} height={size} className="strix-brand-logo" unoptimized />
  );
}
