import { clsx } from 'clsx';
import type { ReactNode } from 'react';

/**
 * A scrolling area for content that cannot be focused, such as a list of trades. It takes the focus itself, or
 * the keyboard could not scroll it.
 */
export function Scroller({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      // biome-ignore lint/a11y/noNoninteractiveTabindex: this is what makes it scroll with the arrow keys.
      tabIndex={0}
      aria-label={label}
      className={clsx('overflow-auto overscroll-contain outline-offset-[-2px]', className)}
    >
      {children}
    </section>
  );
}
