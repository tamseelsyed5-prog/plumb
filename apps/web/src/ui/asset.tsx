import { VENUE_NAMES, type VenueId } from '@plumb/core';
import { clsx } from 'clsx';
import { Star } from 'lucide-react';
import { useState } from 'react';
import { FAVORITES, toggleInList, useDoc } from '../lib/library.ts';
import { toast } from '../lib/toast.ts';
import { IconButton } from './button.tsx';

const broken = new Set<string>();

export function AssetIcon({ base, src, size = 22 }: { base: string; src?: string; size?: number }) {
  const [, retry] = useState(0);
  const box = { width: size, height: size };
  if (src && !broken.has(src))
    return (
      <img
        src={src}
        alt=""
        {...box}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className="shrink-0 rounded-full"
        onError={() => {
          broken.add(src);
          retry((n) => n + 1);
        }}
      />
    );
  const text = base.slice(0, base.length > 3 ? 2 : 3);
  // The letters are a picture. As text they would be read out, found by a search and counted as part of a label.
  return (
    <span
      aria-hidden="true"
      data-letters={text}
      style={{ ...box, fontSize: size * (text.length > 2 ? 0.36 : 0.42) }}
      className="inline-flex shrink-0 select-none items-center justify-center rounded-full bg-s3 font-semibold text-ink-2 leading-none [font-stretch:75%] before:content-[attr(data-letters)]"
    />
  );
}

export function StarButton({ base, className }: { base: string; className?: string }) {
  const on = useDoc('watchlist', FAVORITES)?.data.bases.includes(base) ?? false;
  return (
    <IconButton
      label={on ? `Remove ${base} from watchlist` : `Add ${base} to watchlist`}
      pressed={on}
      className={clsx('size-7', className)}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const added = toggleInList(FAVORITES, base);
        if (!added)
          toast(`${base} removed from your watchlist`, {
            action: { label: 'Undo', run: () => toggleInList(FAVORITES, base) },
          });
      }}
    >
      <Star size={15} fill={on ? 'currentColor' : 'none'} strokeWidth={1.75} />
    </IconButton>
  );
}

export const venueColor = (v: VenueId | 'other'): string => `var(--venue-${v})`;

export function VenueName({ venue }: { venue: VenueId }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="size-2 rounded-[2px]" style={{ background: venueColor(venue) }} aria-hidden="true" />
      {VENUE_NAMES[venue]}
    </span>
  );
}
