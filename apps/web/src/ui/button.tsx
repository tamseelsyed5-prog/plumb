import { clsx } from 'clsx';
import type { ComponentProps, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router';
import { Tip } from './overlay.tsx';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'buy' | 'sell';
export type ButtonSize = 'sm' | 'md' | 'lg';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-ink text-paper hoverable:hover:bg-ink/85',
  secondary: 'border border-line-strong hoverable:hover:bg-s2',
  ghost: 'text-ink-2 hoverable:hover:bg-s2 hoverable:hover:text-ink',
  danger: 'border border-line-strong text-down hoverable:hover:bg-down-wash',
  buy: 'bg-up-wash text-up hoverable:hover:bg-up hoverable:hover:text-paper',
  sell: 'bg-down-wash text-down hoverable:hover:bg-down hoverable:hover:text-paper',
};
const SIZES: Record<ButtonSize, string> = {
  sm: 'h-7 gap-1.5 px-2.5 text-xs coarse:h-9',
  md: 'h-8.5 gap-2 px-3.5 text-sm coarse:h-10',
  lg: 'h-11 gap-2 px-5 text-base',
};

export const buttonClass = (
  variant: ButtonVariant = 'secondary',
  size: ButtonSize = 'md',
  className?: string,
) =>
  clsx(
    'inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-md font-medium transition-colors duration-100 disabled:opacity-45 disabled:pointer-events-none [&_svg]:shrink-0',
    VARIANTS[variant],
    SIZES[size],
    className,
  );

interface Look {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({
  variant,
  size,
  className,
  busy,
  children,
  disabled,
  ...rest
}: ComponentProps<'button'> & Look & { busy?: boolean }) {
  return (
    <button
      type="button"
      className={buttonClass(variant, size, className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? 'One moment…' : children}
    </button>
  );
}

export function ButtonLink({ variant, size, className, ...rest }: LinkProps & Look) {
  return <Link className={buttonClass(variant, size, className as string)} {...rest} />;
}

/** An icon on its own. The label is required: it becomes the tooltip and the accessible name. */
export function IconButton({
  label,
  children,
  className,
  pressed,
  side,
  ...rest
}: Omit<ComponentProps<'button'>, 'aria-label'> & {
  label: string;
  pressed?: boolean;
  side?: 'top' | 'bottom' | 'left' | 'right';
  children: ReactNode;
}) {
  return (
    <Tip label={label} side={side}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        className={clsx(
          'hit inline-flex size-8 shrink-0 items-center justify-center rounded-md text-ink-2 transition-colors duration-100 hoverable:hover:bg-s2 hoverable:hover:text-ink disabled:opacity-40',
          pressed && 'text-ink',
          className,
        )}
        {...rest}
      >
        {children}
      </button>
    </Tip>
  );
}
