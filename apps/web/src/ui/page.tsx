import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { PRODUCT } from '../config.ts';
import { useTitle } from '../lib/hooks.ts';

/** The frame every scrolling page shares. */
export function Page({
  title,
  heading,
  lead,
  actions,
  nav,
  children,
  narrow,
}: {
  /** For the browser tab. */
  title: string;
  /** Visible headline, when it says more than the title. */
  heading?: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  /** Links to the section's other pages, above everything else. */
  nav?: ReactNode;
  children: ReactNode;
  narrow?: boolean;
}) {
  useTitle(`${title} · ${PRODUCT}`);
  // A headline of its own is made from live figures, so it may be one line long or two. What is below stays put.
  const live = heading !== undefined;
  return (
    <div className={clsx('px-(--gutter) pb-16', !nav && 'pt-5 lg:pt-7', narrow && 'mx-auto max-w-3xl')}>
      {nav}
      <header className={clsx('flex flex-wrap items-start justify-between gap-x-6 gap-y-3', nav && 'mt-5')}>
        <div className="min-w-0">
          <h1 className={clsx('wide text-2xl lg:text-3xl', live && 'max-sm:min-h-[2lh]')}>
            {heading ?? title}
          </h1>
          {lead && (
            <div className={clsx('mt-1 max-w-[92ch] text-ink-2', live && 'max-lg:min-h-[2lh]')}>{lead}</div>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

/** Splits a page with a rule across its full width. */
export function Section({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('-mx-(--gutter) mt-7 border-t px-(--gutter) pt-5', className)}>{children}</div>;
}
