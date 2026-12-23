import { clsx } from 'clsx';
import { Ellipsis, Layers, LogIn, Search, ShieldCheck, UserRound } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useNavigation } from 'react-router';
import { PRODUCT } from '../config.ts';
import { useUnseenFirings } from '../lib/alerts.ts';
import { useSideways } from '../lib/hooks.ts';
import { useCan, useSession } from '../lib/session.ts';
import { IconButton } from '../ui/button.tsx';
import { Mark } from '../ui/feedback.tsx';
import { Dialog } from '../ui/overlay.tsx';
import { CommandPalette, openSearch } from './command.tsx';
import { GlobalStrip } from './global-strip.tsx';
import { isActive, MORE, NAV, type NavItem, SETTINGS, TABS } from './nav.ts';
import { DataStatus } from './status.tsx';

/** Where the person is, or is on the way to. So the navigation answers a tap at once, before the page has loaded. */
function usePlace(): string {
  const { pathname } = useLocation();
  return useNavigation().location?.pathname ?? pathname;
}

/** The rail's edge is the string: it runs down from the mark and the bob comes to rest at the current section. */
function Rail() {
  const pathname = usePlace();
  const nav = useRef<HTMLElement>(null);
  const [drop, setDrop] = useState<number | null>(null);
  useLayoutEffect(() => {
    void pathname;
    const measure = () => {
      const el = nav.current?.querySelector<HTMLElement>('[data-active="true"]');
      // While the rail is hidden everything in it measures zero.
      if (el?.offsetHeight === 0) return;
      setDrop(el ? el.offsetTop + el.offsetHeight / 2 : null);
    };
    measure();
    // The items take their size from fonts and styles that can arrive after the first render.
    const ro = new ResizeObserver(measure);
    for (const el of nav.current?.children ?? []) ro.observe(el);
    return () => ro.disconnect();
  }, [pathname]);
  const signedIn = useSession((s) => s.user !== null);
  const server = useMayHaveServer();
  const admin = useCan('system:read');
  const unseen = useUnseenFirings();
  return (
    <nav
      ref={nav}
      aria-label="Sections"
      className="fixed inset-y-0 left-0 z-40 hidden w-(--rail) flex-col items-stretch border-r bg-paper pt-[env(safe-area-inset-top)] lg:flex"
    >
      <Link to="/" aria-label={`${PRODUCT} home`} className="flex h-15 items-center justify-center">
        <Mark size={26} />
      </Link>
      {NAV.map((n) => (
        <RailItem
          key={n.to}
          item={n}
          active={isActive(n, pathname)}
          count={n.to === '/alerts' ? unseen : 0}
        />
      ))}
      <span className="flex-1" />
      {admin && (
        <RailItem
          item={{ to: '/admin', label: 'Admin', icon: ShieldCheck }}
          active={pathname.startsWith('/admin')}
        />
      )}
      <RailItem item={SETTINGS} active={isActive(SETTINGS, pathname)} />
      {server && (
        <RailItem
          item={{
            to: '/account',
            label: signedIn ? 'Account' : 'Sign in',
            icon: signedIn ? UserRound : LogIn,
          }}
          active={pathname.startsWith('/account')}
        />
      )}
      <span className="h-2" />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 -right-1.25 w-2.5 transition-[height,opacity] duration-350 ease-settle"
        style={{ height: drop ?? 0, opacity: drop === null ? 0 : 1 }}
      >
        <span className="absolute inset-y-0 right-1 w-px bg-ink" />
        <svg
          aria-hidden="true"
          width="10"
          height="17"
          viewBox="0 0 10 17"
          className="absolute -bottom-2.25 right-0"
        >
          <path d="M.5 0h9v8.500L5 16.500.5 8.500z" fill="var(--ink)" />
        </svg>
      </span>
    </nav>
  );
}

/** How many alerts fired since the person last looked. */
function Count({ n, className }: { n: number; className?: string }) {
  if (!n) return null;
  return (
    <span
      className={clsx(
        'num flex h-4 min-w-4 items-center justify-center rounded-full bg-ink px-1 font-semibold text-2xs text-paper leading-none',
        className,
      )}
    >
      {n > 9 ? '9+' : n}
      <span className="sr-only"> new</span>
    </span>
  );
}

function RailItem({ item, active, count = 0 }: { item: NavItem; active: boolean; count?: number }) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      data-active={active}
      aria-current={active ? 'page' : undefined}
      className={clsx(
        'relative flex h-14 flex-col items-center justify-center gap-1 transition-colors duration-100',
        active ? 'text-ink' : 'text-ink-3 hoverable:hover:text-ink',
      )}
    >
      <Icon size={19} strokeWidth={active ? 2 : 1.6} />
      <span className={clsx('narrow text-2xs leading-none', active && 'font-semibold')}>{item.label}</span>
      <Count n={count} className="absolute top-1.5 left-1/2 ml-1.5" />
    </Link>
  );
}

function TabBar() {
  const pathname = usePlace();
  const [more, setMore] = useState(false);
  useEffect(() => {
    void pathname;
    setMore(false);
  }, [pathname]);
  const inMore = !TABS.some((t) => isActive(t, pathname));
  const server = useMayHaveServer();
  const unseen = useUnseenFirings();
  const user = useSession((s) => s.user);
  const admin = useCan('system:read');
  const cls = (active: boolean) =>
    clsx(
      'relative flex flex-1 flex-col items-center justify-center gap-1',
      active ? 'text-ink' : 'text-ink-3',
    );
  // Here the bob hangs from the bar's top edge.
  const bob = (
    <svg width="9" height="11" viewBox="0 0 9 11" className="absolute -top-px" aria-hidden="true">
      <path d="M1 0h7v5L4.500 10.500 1 5z" fill="var(--ink)" />
    </svg>
  );
  const extra: NavItem[] = [
    ...(server
      ? [{ to: '/account', label: user ? 'Account' : 'Sign in', icon: user ? UserRound : LogIn }]
      : []),
    ...(admin ? [{ to: '/admin', label: 'Admin', icon: ShieldCheck }] : []),
  ];
  return (
    <>
      <nav
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-40 border-t bg-paper pb-safe lg:hidden"
      >
        <div className="flex h-(--dock)">
          {TABS.map((t) => {
            const active = isActive(t, pathname);
            return (
              <NavLink key={t.to} to={t.to} end={t.to === '/'} className={cls(active)}>
                {active && bob}
                <t.icon size={20} strokeWidth={active ? 2 : 1.6} className="mt-1" />
                <span className={clsx('narrow text-2xs leading-none', active && 'font-semibold')}>
                  {t.label}
                </span>
              </NavLink>
            );
          })}
          <button type="button" className={cls(inMore)} onClick={() => setMore(true)} aria-haspopup="dialog">
            {inMore && bob}
            <Ellipsis size={20} strokeWidth={1.8} className="mt-1" />
            <span className={clsx('narrow text-2xs leading-none', inMore && 'font-semibold')}>More</span>
            <Count n={unseen} className="absolute top-1.5 left-1/2 ml-1.5" />
          </button>
        </div>
      </nav>
      <Dialog open={more} onOpenChange={setMore} title="More">
        <ul className="-mx-5 border-t">
          {[...MORE, ...extra].map((m) => (
            <li key={m.to} className="border-b">
              <Link to={m.to} className="flex h-12 items-center gap-3 px-5" onClick={() => setMore(false)}>
                <m.icon size={18} className="text-ink-2" strokeWidth={1.7} />
                {m.label}
                {m.to === '/alerts' && <Count n={unseen} className="ml-auto" />}
              </Link>
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}

function TopBar() {
  const { pathname } = useLocation();
  const here = [...NAV, SETTINGS, ...OTHER].find((n) => isActive(n, pathname));
  return (
    <header className="sticky top-0 z-30 flex h-(--bar) items-center gap-3 border-b bg-paper px-(--gutter) pt-[env(safe-area-inset-top)] lg:gap-5">
      <Link to="/" aria-label={`${PRODUCT} home`} className="lg:hidden">
        <Mark size={22} />
      </Link>
      <span className="font-semibold lg:hidden">{here?.label ?? PRODUCT}</span>
      <button
        type="button"
        onClick={openSearch}
        className="hidden h-7.5 w-56 items-center gap-2 rounded-md bg-s2 px-2.5 text-ink-3 text-sm transition-colors hoverable:hover:text-ink lg:flex"
      >
        <Search size={14} />
        Search markets
        <kbd className="ml-auto font-sans text-2xs">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      <GlobalStrip />
      <span className="ml-auto" />
      <DataStatus />
      <IconButton label="Search" className="-mr-2 lg:hidden" onClick={openSearch}>
        <Search size={18} />
      </IconButton>
    </header>
  );
}
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
/** Pages without a place of their own in the navigation. */
const OTHER: NavItem[] = [
  { to: '/account', label: 'Account', icon: UserRound },
  { to: '/admin', label: 'Admin', icon: ShieldCheck },
  { to: '/plans', label: 'Plans', icon: Layers },
];

/** Nearly every copy of the app has a server. Assuming so until it is known keeps the navigation from jumping. */
const useMayHaveServer = () => useSession((s) => s.server !== 'none');

export function Shell({ children }: { children?: ReactNode }) {
  // People turn a phone to see more of the chart. The app's bars would leave it a strip, so they wait.
  const sideways = useSideways();
  const whole = useLocation().pathname.startsWith('/chart') && sideways;
  return (
    <>
      <a
        href="#main"
        className="sr-only z-100 rounded-md bg-ink px-3 py-2 text-paper focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>
      <Rail />
      <div
        className={clsx(
          'lg:pl-(--rail)',
          whole && 'pt-(--bar) [--bar:env(safe-area-inset-top,0px)] [--dock:0px]',
        )}
      >
        {!whole && <TopBar />}
        <main
          id="main"
          className="min-h-[calc(100dvh-var(--bar))] pb-[calc(var(--dock)+env(safe-area-inset-bottom))]"
        >
          {children ?? <Outlet />}
        </main>
      </div>
      {!whole && <TabBar />}
      <CommandPalette />
      <ScrollRestoration />
    </>
  );
}
