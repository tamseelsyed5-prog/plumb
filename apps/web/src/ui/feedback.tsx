import { FeedError } from '@plumb/feeds';
import { clsx } from 'clsx';
import { type ReactNode, useEffect, useState } from 'react';
import { Button } from './button.tsx';

/** The mark: a candle whose lower wick has become the point of a plumb bob. */
export function Mark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M12 0v7" stroke="currentColor" strokeWidth="1.75" />
      <path d="M7 7h10v7.5L12 23 7 14.500z" fill="currentColor" />
    </svg>
  );
}

/** A bob settling on its line. Appears after a moment, so quick loads never flash it. */
export function Loading({ label = 'Loading', className }: { label?: string; className?: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShow(true), 180);
    return () => clearTimeout(t);
  }, []);
  return (
    <div
      role="status"
      className={clsx('flex flex-col items-center justify-center gap-3 text-ink-3 text-sm', className)}
    >
      {show && (
        <>
          <svg width="28" height="34" viewBox="0 0 28 34" aria-hidden="true">
            <g className="plumb-swing">
              <path d="M14 0v20" stroke="var(--line-strong)" strokeWidth="1" />
              <path d="M10.500 18h7v6l-3.500 7-3.500-7z" fill="var(--ink-2)" />
            </g>
          </svg>
          <span>{label}</span>
        </>
      )}
      {!show && <span className="sr-only">{label}</span>}
    </div>
  );
}

export const Skeleton = ({ className }: { className?: string }) => (
  <span aria-hidden="true" className={clsx('skeleton block', className)} />
);

/** Stands in for a headline or a sentence, as high as the text will be. `lines` is for phones. */
export const TextSkeleton = ({ lines = 1 }: { lines?: 1 | 2 | 3 }) => (
  <span aria-hidden="true" className="block">
    <span className="skeleton inline-block h-[0.7lh] w-96 max-w-full align-middle" />
    {lines > 2 && <span className="skeleton inline-block h-[0.7lh] w-full align-middle lg:hidden" />}
    {lines > 1 && (
      <span className="skeleton inline-block h-[0.7lh] w-2/3 align-middle in-[h1]:sm:hidden lg:hidden" />
    )}
  </span>
);

/** Nothing here yet, and what to do about it. */
export function Empty({
  title,
  children,
  action,
  className,
  as: Title = 'p',
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** `h1` when this is all there is on the page. */
  as?: 'p' | 'h1';
}) {
  return (
    <div className={clsx('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <Title className="font-medium text-base">{title}</Title>
      {children && <p className="mt-1 max-w-sm text-ink-2 text-sm">{children}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

const REASONS: Record<string, string> = {
  network: 'The data source could not be reached. Check your connection.',
  timeout: 'The data source took too long to answer.',
  'rate-limit': 'The data source is limiting requests. It usually clears within a minute.',
  blocked: 'The data source refuses requests from this network or region.',
  http: 'The data source answered with an error.',
  parse: 'The data source sent something unexpected.',
};
/** A failure in words a person can act on. */
export function explain(e: unknown): string {
  const kind = e instanceof FeedError ? e.kind : (e as { kind?: string } | null)?.kind;
  return (kind && REASONS[kind]) || (e instanceof Error && e.message) || 'Something went wrong.';
}

export function Failed({
  what,
  error,
  retry,
  className,
}: {
  /** Completes "Could not load …". */
  what: string;
  error: unknown;
  retry?: () => void;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={clsx('flex flex-col items-center justify-center px-6 py-10 text-center', className)}
    >
      <p className="font-medium">Could not load {what}</p>
      <p className="mt-1 max-w-sm text-ink-2 text-sm">{explain(error)}</p>
      {retry && (
        <Button className="mt-4" size="sm" onClick={retry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** The three states every query has, so no panel forgets one. Old data stays, dimmed, while new data loads. */
export function Async<T>({
  query,
  what,
  children,
  skeleton,
  empty,
  className,
}: {
  query: { data: T | undefined; error: unknown; isPlaceholderData: boolean; refetch(): unknown };
  what: string;
  skeleton: ReactNode;
  /** Shown when this returns true for the data. */
  empty?: { when(data: T): boolean; title: string; detail?: string };
  className?: string;
  children(data: T): ReactNode;
}) {
  if (query.data === undefined)
    return query.error ? (
      <Failed what={what} error={query.error} retry={() => void query.refetch()} className={className} />
    ) : (
      <div className={className} aria-busy="true">
        {skeleton}
      </div>
    );
  if (empty?.when(query.data))
    return (
      <Empty title={empty.title} className={className}>
        {empty.detail}
      </Empty>
    );
  return (
    <div
      className={clsx(className, 'transition-opacity duration-150', query.isPlaceholderData && 'opacity-50')}
    >
      {children(query.data)}
    </div>
  );
}

export function Badge({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={clsx(
        'narrow inline-flex h-4.5 items-center whitespace-nowrap rounded-sm bg-s3 px-1.5 font-medium text-2xs text-ink-2',
        className,
      )}
    >
      {children}
    </span>
  );
}
