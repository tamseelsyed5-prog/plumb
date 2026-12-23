import { clsx } from 'clsx';
import { ChevronDown } from 'lucide-react';
import { Slider as SL, Switch as SW, ToggleGroup as TG } from 'radix-ui';
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { NavLink, useLocation } from 'react-router';

export interface Option<V extends string> {
  value: V;
  label: ReactNode;
  /** Accessible name when the label is an icon or an abbreviation. */
  title?: string;
}

/** One choice out of a few, all visible. */
export function Segmented<V extends string>({
  value,
  onChange,
  options,
  label,
  size = 'md',
  className,
}: {
  value: V;
  onChange(v: NoInfer<V>): void;
  options: readonly Option<NoInfer<V>>[];
  label: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <TG.Root
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v as V)}
      aria-label={label}
      className={clsx('inline-flex shrink-0 rounded-md bg-s2 p-0.5', className)}
    >
      {options.map((o) => (
        <TG.Item
          key={o.value}
          value={o.value}
          aria-label={o.title}
          className={clsx(
            'flex min-w-0 flex-auto items-center justify-center whitespace-nowrap rounded-[4px] font-medium text-ink-2 transition-colors duration-100 hoverable:hover:text-ink data-[state=on]:bg-paper data-[state=on]:text-ink data-[state=on]:shadow-[0_0_0_1px_var(--line)]',
            size === 'sm' ? 'h-6 px-2 text-xs coarse:h-8 coarse:px-3' : 'h-7.5 px-3 text-sm coarse:h-9',
          )}
        >
          {o.label}
        </TG.Item>
      ))}
    </TG.Root>
  );
}

/** Sections of a page. Each has its own address. */
export function TabLinks({
  label,
  links,
}: {
  label: string;
  links: readonly { to: string; label: string; end?: boolean }[];
}) {
  const nav = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  // On a phone the current tab can be beyond the edge.
  useLayoutEffect(() => {
    void pathname;
    const el = nav.current;
    const current = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (el && current) el.scrollLeft = current.offsetLeft - (el.clientWidth - current.offsetWidth) / 2;
  }, [pathname]);
  return (
    <nav
      ref={nav}
      aria-label={label}
      className="scroll-hidden relative -mx-(--gutter) flex gap-5 overflow-x-auto border-b px-(--gutter)"
    >
      {links.map((l) => (
        <NavLink
          key={l.to}
          to={l.to}
          end={l.end}
          className={({ isActive }) =>
            clsx(
              '-mb-px shrink-0 whitespace-nowrap border-b-2 py-2.5 font-medium text-sm transition-colors duration-100',
              isActive ? 'border-ink text-ink' : 'border-transparent text-ink-2 hoverable:hover:text-ink',
            )
          }
        >
          {l.label}
        </NavLink>
      ))}
    </nav>
  );
}

const FIELD =
  'w-full rounded-md border border-line-strong bg-paper px-2.5 text-sm outline-none transition-colors placeholder:text-ink-3 focus-visible:border-focus focus-visible:outline-2 focus-visible:outline-focus/40 focus-visible:outline-offset-0 disabled:opacity-50 aria-invalid:border-down';

export function Input({ className, ...rest }: ComponentProps<'input'>) {
  return <input className={clsx(FIELD, 'h-9 coarse:h-11', className)} {...rest} />;
}

/** The platform's own picker: best on touch, and it needs no code. */
export function Select({
  className,
  children,
  compact,
  ...rest
}: ComponentProps<'select'> & { compact?: boolean }) {
  return (
    <span className={clsx('relative inline-flex', className)}>
      <select
        className={clsx(
          FIELD,
          'appearance-none truncate pr-7',
          compact ? 'field-sizing-content h-7.5 font-medium text-sm coarse:h-10' : 'h-9 coarse:h-11',
        )}
        {...rest}
      >
        {children}
      </select>
      <ChevronDown
        size={14}
        className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-ink-3"
      />
    </span>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  className?: string;
  children(props: {
    id: string;
    'aria-describedby': string | undefined;
    'aria-invalid': true | undefined;
  }): ReactNode;
}) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className={clsx('min-w-0', className)}>
      <label htmlFor={id} className="mb-1 block text-ink-2 text-xs">
        {label}
      </label>
      {children({
        id,
        'aria-describedby': note ? `${id}n` : undefined,
        'aria-invalid': error ? true : undefined,
      })}
      {note && (
        <p id={`${id}n`} className={clsx('mt-1 text-xs', error ? 'text-down' : 'text-ink-3')}>
          {note}
        </p>
      )}
    </div>
  );
}

const parse = (s: string): number | null => {
  const v = Number(s.replaceAll(/[,\s]/g, ''));
  return s.trim() && Number.isFinite(v) ? v : null;
};

/** A number typed as text, so half-finished input such as "0." is never rewritten under the cursor. */
export function NumberInput({
  value,
  onChange,
  unit,
  className,
  ...rest
}: Omit<ComponentProps<'input'>, 'value' | 'onChange'> & {
  value: number | null;
  onChange(v: number | null): void;
  unit?: ReactNode;
}) {
  const [text, setText] = useState(value === null ? '' : String(value));
  useEffect(() => {
    setText((t) => (parse(t) === value ? t : value === null ? '' : String(value)));
  }, [value]);
  return (
    <span className={clsx('relative flex', className)}>
      <input
        inputMode="decimal"
        autoComplete="off"
        className={clsx(FIELD, 'num h-9 coarse:h-11', unit != null && 'pr-12')}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parse(e.target.value));
        }}
        {...rest}
      />
      {unit != null && (
        <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-ink-3 text-xs">
          {unit}
        </span>
      )}
    </span>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  detail,
  disabled,
}: {
  checked: boolean;
  onChange(v: boolean): void;
  label: ReactNode;
  detail?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-4">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <span className="block text-sm">{label}</span>
        {detail && <span className="block text-ink-3 text-xs">{detail}</span>}
      </label>
      <SW.Root
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className="hit h-5 w-9 shrink-0 rounded-full bg-line-strong transition-colors data-[state=checked]:bg-ink disabled:opacity-45"
      >
        <SW.Thumb className="block size-4 translate-x-0.5 rounded-full bg-paper transition-transform data-[state=checked]:translate-x-4.5" />
      </SW.Root>
    </div>
  );
}

/** A small yes or no inside a dense form, where a switch would shout. */
export function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange(v: boolean): void;
  children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-1.5 text-ink-2 text-xs has-checked:text-ink coarse:min-h-9 hoverable:hover:text-ink">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-3.5 shrink-0 cursor-pointer accent-ink coarse:size-4.5"
      />
      {children}
    </label>
  );
}

export function Slider({
  value,
  onChange,
  min,
  max,
  step = 1,
  label,
  format = String,
  className,
}: {
  value: number;
  onChange(v: number): void;
  min: number;
  max: number;
  step?: number;
  label: string;
  format?(v: number): string;
  className?: string;
}) {
  return (
    <SL.Root
      value={[value]}
      min={min}
      max={max}
      step={step}
      onValueChange={([v]) => v !== undefined && onChange(v)}
      className={clsx('relative flex h-6 w-full touch-none select-none items-center coarse:h-10', className)}
    >
      <SL.Track className="relative h-0.5 grow rounded-full bg-line-strong">
        <SL.Range className="absolute h-full rounded-full bg-ink" />
      </SL.Track>
      <SL.Thumb
        aria-label={label}
        aria-valuetext={format(value)}
        className="block size-4 rounded-full border-2 border-ink bg-paper"
      />
    </SL.Root>
  );
}

/** A filter that is either on or off. */
export function Chip({ active, className, ...rest }: ComponentProps<'button'> & { active?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={clsx(
        'inline-flex h-7.5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 font-medium text-sm transition-colors duration-100 coarse:h-10 [&_svg]:shrink-0',
        active ? 'border-ink bg-ink text-paper' : 'border-line-strong text-ink-2 hoverable:hover:text-ink',
        className,
      )}
      {...rest}
    />
  );
}
