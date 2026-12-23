import { clsx } from 'clsx';
import { Check, Info, X } from 'lucide-react';
import { Dialog as D, DropdownMenu as M, Popover as P, Tooltip as T } from 'radix-ui';
import { type ComponentProps, type ReactNode, useState } from 'react';

export const TipProvider = ({ children }: { children: ReactNode }) => (
  <T.Provider delayDuration={450} skipDelayDuration={250}>
    {children}
  </T.Provider>
);

/** Names a control on hover or focus. Never the only place something is said: touch screens do not show it. */
export function Tip({
  label,
  side = 'bottom',
  children,
}: {
  label: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  children: ReactNode;
}) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className="pop z-90 max-w-64 rounded-md bg-s3 px-2 py-1 text-ink text-xs shadow-float"
        >
          {label}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

/** An explanation behind a small "i". Opens on click, so it works on touch and with a keyboard. */
export function Hint({ label, children }: { label: string; children: ReactNode }) {
  return (
    <P.Root>
      <P.Trigger
        className="hit inline-flex size-4 items-center justify-center rounded-full align-[-2px] text-ink-3 hoverable:hover:text-ink"
        aria-label={`About ${label}`}
      >
        <Info size={13} />
      </P.Trigger>
      <PopoverBody className="max-w-72 text-ink-2 text-sm">{children}</PopoverBody>
    </P.Root>
  );
}

export function PopoverBody({
  className,
  children,
  align = 'start',
  ...rest
}: ComponentProps<typeof P.Content>) {
  return (
    <P.Portal>
      <P.Content
        align={align}
        sideOffset={6}
        collisionPadding={12}
        className={clsx('pop z-80 rounded-lg bg-s1 p-3 shadow-float', className)}
        {...rest}
      >
        {children}
      </P.Content>
    </P.Portal>
  );
}
export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverClose = P.Close;

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;
export function MenuBody({ className, align = 'end', ...rest }: ComponentProps<typeof M.Content>) {
  return (
    <M.Portal>
      <M.Content
        align={align}
        sideOffset={6}
        collisionPadding={12}
        className={clsx(
          'pop z-80 max-h-[70vh] min-w-44 overflow-y-auto rounded-lg bg-s1 p-1 shadow-float',
          className,
        )}
        {...rest}
      />
    </M.Portal>
  );
}
const ITEM =
  'flex w-full cursor-pointer select-none items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm outline-none data-highlighted:bg-s2 data-disabled:opacity-45 data-disabled:pointer-events-none coarse:py-2.5 [&_svg]:shrink-0 [&_svg]:text-ink-3';
export function MenuItem({ className, ...rest }: ComponentProps<typeof M.Item>) {
  return <M.Item className={clsx(ITEM, className)} {...rest} />;
}
export function MenuRadio<V extends string>({
  value,
  onChange,
  options,
}: {
  value: V;
  onChange(v: NoInfer<V>): void;
  options: readonly { value: NoInfer<V>; label: ReactNode }[];
}) {
  return (
    <M.RadioGroup value={value} onValueChange={(v) => onChange(v as V)}>
      {options.map((o) => (
        <M.RadioItem
          key={o.value}
          value={o.value}
          className={clsx(ITEM, 'data-[state=checked]:font-semibold')}
        >
          <span className="flex-1">{o.label}</span>
          <M.ItemIndicator className="size-1.5 rounded-full bg-ink" />
        </M.RadioItem>
      ))}
    </M.RadioGroup>
  );
}
/** Switches something on or off and leaves the menu open, so several can be set in one go. */
export function MenuCheck({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange(v: boolean): void;
  children: ReactNode;
}) {
  return (
    <M.CheckboxItem
      checked={checked}
      onCheckedChange={onChange}
      onSelect={(e) => e.preventDefault()}
      className={ITEM}
    >
      {children}
      <span
        className={clsx(
          'flex size-4 shrink-0 items-center justify-center rounded-sm border',
          checked ? 'border-ink bg-ink' : 'border-line-strong',
        )}
      >
        <M.ItemIndicator>
          <Check size={12} strokeWidth={3} className="text-paper!" />
        </M.ItemIndicator>
      </span>
    </M.CheckboxItem>
  );
}
export const MenuLine = () => <M.Separator className="-mx-1 my-1 h-px bg-line" />;
export const MenuLabel = (p: ComponentProps<typeof M.Label>) => (
  <M.Label className="px-2.5 pt-2 pb-1 text-2xs text-ink-3" {...p} />
);

/** A dialog on wide screens and a sheet from the bottom on phones. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  width = 'max-w-md',
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fade fixed inset-0 z-60 bg-scrim" />
        <D.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={clsx(
            'dialog fixed z-70 flex max-h-[min(88dvh,46rem)] flex-col bg-s1 shadow-float outline-none',
            'inset-x-0 bottom-0 rounded-t-xl pb-safe',
            'sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[calc(100%-2rem)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg sm:pb-0',
            width,
            'max-sm:max-w-none',
          )}
        >
          <header className="flex items-start gap-3 px-5 pt-4 pb-3">
            <div className="min-w-0 flex-1">
              <D.Title className="font-semibold text-lg">{title}</D.Title>
              {description && (
                <D.Description className="mt-0.5 text-ink-2 text-sm">{description}</D.Description>
              )}
            </div>
            <D.Close
              className="hit -mr-1.5 inline-flex size-8 items-center justify-center rounded-md text-ink-2 hoverable:hover:bg-s2"
              aria-label="Close"
            >
              <X size={17} />
            </D.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">{children}</div>
          {footer && <footer className="flex justify-end gap-2 border-t px-5 py-3">{footer}</footer>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** Asks before something that cannot be undone. */
export function useConfirm() {
  const [ask, setAsk] = useState<{ title: string; detail: ReactNode; action: string; run(): void } | null>(
    null,
  );
  const element = (
    <Dialog
      open={ask !== null}
      onOpenChange={(o) => !o && setAsk(null)}
      title={ask?.title ?? ''}
      footer={
        <>
          <button
            type="button"
            className="h-8.5 rounded-md px-3.5 font-medium text-sm coarse:h-10"
            onClick={() => setAsk(null)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="h-8.5 rounded-md bg-down px-3.5 font-medium text-paper text-sm coarse:h-10"
            onClick={() => {
              ask?.run();
              setAsk(null);
            }}
          >
            {ask?.action}
          </button>
        </>
      }
    >
      <p className="text-ink-2 text-sm">{ask?.detail}</p>
    </Dialog>
  );
  return { confirm: setAsk, element };
}
