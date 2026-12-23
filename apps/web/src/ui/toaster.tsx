import { clsx } from 'clsx';
import { X } from 'lucide-react';
import { Toast as T } from 'radix-ui';
import { dismissToast, useToasts } from '../lib/toast.ts';

const EDGE = { neutral: 'bg-ink-3', up: 'bg-up', down: 'bg-down', error: 'bg-down' } as const;

export function Toaster() {
  const items = useToasts((s) => s.items);
  return (
    <T.Provider swipeDirection="right" label="Notification">
      {items.map((t) => (
        <T.Root
          key={t.id}
          duration={t.duration ?? Number.POSITIVE_INFINITY}
          type={t.tone === 'error' ? 'foreground' : 'background'}
          onOpenChange={(open) => !open && dismissToast(t.id)}
          className="pop relative flex items-start gap-3 overflow-hidden rounded-lg bg-s2 py-3 pr-2 pl-4 shadow-float data-[swipe=move]:translate-x-(--radix-toast-swipe-move-x)"
        >
          <span className={clsx('absolute inset-y-0 left-0 w-0.75', EDGE[t.tone])} />
          <div className="min-w-0 flex-1">
            <T.Title className="font-medium text-sm">{t.title}</T.Title>
            {t.detail && <T.Description className="mt-0.5 text-ink-2 text-xs">{t.detail}</T.Description>}
          </div>
          {t.action && (
            <T.Action
              altText={t.action.label}
              onClick={t.action.run}
              className="hit shrink-0 rounded-md px-2 py-1 font-medium text-sm underline underline-offset-2"
            >
              {t.action.label}
            </T.Action>
          )}
          <T.Close
            aria-label="Dismiss"
            className="hit shrink-0 rounded-md p-1 text-ink-3 hoverable:hover:text-ink"
          >
            <X size={15} />
          </T.Close>
        </T.Root>
      ))}
      {/* Buy and sell buttons sit at the bottom right, or at the bottom of a phone. Messages stay clear of both. */}
      <T.Viewport className="fixed top-[env(safe-area-inset-top)] right-0 z-95 flex w-full flex-col gap-2 p-3 outline-none sm:max-w-96 lg:top-auto lg:right-auto lg:bottom-0 lg:left-(--rail)" />
    </T.Provider>
  );
}
