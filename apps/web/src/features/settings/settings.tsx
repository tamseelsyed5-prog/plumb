import { DOC_KINDS, VENUE_NAMES } from '@plumb/core';
import { clsx } from 'clsx';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { DEMO, PRODUCT, REPOSITORY_URL, VERSION } from '../../config.ts';
import { applyBackup, type Backup, countWords, readBackup, writeBackup } from '../../lib/backup.ts';
import { downloadText } from '../../lib/csv.ts';
import { useMode } from '../../lib/feed.ts';
import { listDocs, useLibrary } from '../../lib/library.ts';
import { askToNotify, chime, showNotification, useNotifications } from '../../lib/notify.ts';
import { isInstalled, isIos, useInstall } from '../../lib/pwa.ts';
import { server } from '../../lib/server.ts';
import { useHasServer, useSession } from '../../lib/session.ts';
import { type PriceColors, useSettings, useThemeKey } from '../../lib/settings.ts';
import { storage } from '../../lib/storage.ts';
import { formatTime, zoneName } from '../../lib/time.ts';
import { toast } from '../../lib/toast.ts';
import { Button, ButtonLink, buttonClass } from '../../ui/button.tsx';
import { Segmented, Switch } from '../../ui/controls.tsx';
import { useConfirm } from '../../ui/overlay.tsx';
import { Page } from '../../ui/page.tsx';
import { Group, Row } from '../../ui/rows.tsx';

export default function SettingsPage() {
  const s = useSettings();
  return (
    <Page title="Settings" narrow>
      <Group title="Appearance">
        <Row label="Theme">
          <Segmented
            label="Theme"
            value={s.theme}
            onChange={(theme) => s.set({ theme })}
            options={[
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
              { value: 'system', label: 'Same as device' },
            ]}
          />
        </Row>
        <PriceColorsRow />
        <Row>
          <Switch
            label="Tint prices when they change"
            detail="A short flash in the direction of the move."
            checked={s.flash}
            onChange={(flash) => s.set({ flash })}
          />
        </Row>
        <Row>
          <Switch
            label="Show times in UTC"
            detail={`Otherwise times follow this device, ${zoneName(false)}. Daily candles always start at 00:00 UTC.`}
            checked={s.utc}
            onChange={(utc) => s.set({ utc })}
          />
        </Row>
        <InstallRow />
      </Group>

      <Group title="Market data">
        {!DEMO && <SourceRow />}
        <Row
          label="How often figures change"
          detail="Every price is received either way. This is how often the screen follows, so slower saves battery."
        >
          <Segmented
            label="How often figures change"
            value={s.updateSpeed}
            onChange={(updateSpeed) => s.set({ updateSpeed })}
            options={[
              { value: 'fast', label: '20× a second' },
              { value: 'normal', label: '10×' },
              { value: 'saver', label: '2×' },
            ]}
          />
        </Row>
      </Group>

      <Group title="Alerts and practice trading">
        <NotificationsRow />
        <Row>
          <Switch
            label="Play a sound"
            detail="When an alert fires or a practice order fills."
            checked={s.sound}
            onChange={(sound) => {
              s.set({ sound });
              if (sound) chime();
            }}
          />
        </Row>
        <Row>
          <Switch
            label="Ask before placing a practice order"
            checked={s.confirmOrders}
            onChange={(confirmOrders) => s.set({ confirmOrders })}
          />
        </Row>
      </Group>

      <YourData />
      <About />
    </Page>
  );
}

const PRICE_COLORS: { value: PriceColors; label: string; detail: string }[] = [
  { value: 'default', label: 'Green up, red down', detail: 'The most common pair.' },
  { value: 'accessible', label: 'Blue up, orange down', detail: 'Easy to tell apart with color blindness.' },
  { value: 'east-asia', label: 'Red up, green down', detail: 'As in China, Japan and Korea.' },
];

function PriceColorsRow() {
  const { priceColors, set } = useSettings();
  const theme = useThemeKey().split('/')[0];
  return (
    <fieldset className="border-b py-3">
      <legend className="float-left mb-2.5 w-full text-sm">Colors of gains and losses</legend>
      <div className="clear-both grid gap-2 sm:grid-cols-3">
        {PRICE_COLORS.map((c) => (
          <label
            key={c.value}
            className="flex cursor-pointer items-center gap-3 rounded-md border border-line-strong p-3 transition-colors has-checked:border-ink has-focus-visible:outline-2 has-focus-visible:outline-focus hoverable:hover:bg-s2"
          >
            <input
              type="radio"
              name="price-colors"
              className="sr-only"
              checked={priceColors === c.value}
              onChange={() => set({ priceColors: c.value })}
            />
            {/* Two candles in the colors they would have. */}
            <svg
              viewBox="0 0 26 30"
              className="h-8 shrink-0"
              data-theme={theme}
              data-price={c.value}
              aria-hidden="true"
            >
              <path d="M7 3v24" stroke="var(--down)" />
              <rect x="3" y="7" width="8" height="13" rx="1" fill="var(--down)" />
              <path d="M19 1v25" stroke="var(--up)" />
              <rect x="15" y="5" width="8" height="15" rx="1" fill="var(--up)" />
            </svg>
            <span className="min-w-0">
              <span className={clsx('block text-sm', priceColors === c.value && 'font-semibold')}>
                {c.label}
              </span>
              <span className="block text-ink-3 text-xs">{c.detail}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function SourceRow() {
  const { dataMode, set } = useSettings();
  const { mode, reason } = useMode();
  return (
    <Row
      label="Where prices come from"
      detail={
        mode === 'demo'
          ? `Showing simulated prices. ${dataMode === 'demo' ? 'They start from real closes and then move at random.' : (reason ?? '')}`
          : mode === 'live'
            ? 'Showing live prices, straight from the exchanges.'
            : 'Connecting to the exchanges.'
      }
    >
      <Segmented
        label="Where prices come from"
        value={dataMode}
        onChange={(v) => set({ dataMode: v })}
        options={[
          { value: 'auto', label: 'Automatic' },
          { value: 'live', label: 'Live only' },
          { value: 'demo', label: 'Simulated' },
        ]}
      />
    </Row>
  );
}

function NotificationsRow() {
  const { permission, push } = useNotifications();
  const { notifications, set } = useSettings();
  const signedIn = useSession((s) => s.user !== null);
  if (DEMO) return null;
  const on = permission === 'granted' && notifications;
  const detail =
    permission === 'unsupported'
      ? 'This browser cannot show them. On an iPhone, add the app to the Home Screen first.'
      : permission === 'denied'
        ? 'Blocked in this browser. Allow them in the site settings, next to the address.'
        : !on
          ? 'For alerts, when you are looking at something else.'
          : push
            ? 'On, also while the app is closed.'
            : signedIn
              ? 'On while the app is open in a tab.'
              : 'On while the app is open in a tab. Signed in, they also arrive when it is closed.';
  const test = async () => {
    try {
      // With push on, the test takes the same way as a real alert.
      if (!push)
        return await showNotification('Notifications work', 'Alerts will look like this.', '/alerts');
      const { sent } = await server<{ sent: number }>('POST', '/alerts/devices/test');
      if (!sent) throw new Error('The push service did not take it. Turn notifications off and on again.');
    } catch (e) {
      toast('The notification could not be shown', {
        tone: 'error',
        detail:
          e instanceof Error && e.message
            ? e.message
            : 'Check that this device allows notifications from your browser.',
      });
    }
  };
  return (
    <Row label="Notifications on this device" detail={detail}>
      {(permission === 'default' || permission === 'granted') &&
        (on ? (
          <>
            <Button onClick={() => void test()}>Send a test</Button>
            <Button onClick={() => set({ notifications: false })}>Turn off</Button>
          </>
        ) : (
          <Button onClick={() => void askToNotify()}>Turn on</Button>
        ))}
    </Row>
  );
}

/** Installed, the app has its own window and icon, opens without a connection and can show notifications on iOS. */
function InstallRow() {
  const ask = useInstall((s) => s.ask);
  if (DEMO || isInstalled() || (!ask && !isIos())) return null;
  return (
    <Row
      label="Install the app"
      detail={
        ask
          ? 'Its own window and icon. It also opens without a connection.'
          : 'In Safari, tap Share, then Add to Home Screen. Alerts can then arrive while it is closed.'
      }
    >
      {ask && <Button onClick={ask}>Install</Button>}
    </Row>
  );
}

function YourData() {
  const docs = useLibrary((s) => s.docs);
  const user = useSession((s) => s.user);
  const hasServer = useHasServer();
  const { confirm, element } = useConfirm();
  const [found, setFound] = useState<Backup | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const kinds = DOC_KINDS.flatMap((k) => listDocs(k).map((d) => d.kind));
  const words = countWords(kinds);
  void docs;

  const pick = async (file: File | undefined) => {
    setFound(null);
    setProblem(null);
    if (!file) return;
    try {
      if (file.size > 50_000_000) throw new Error('That file is too large to be a backup.');
      setFound(readBackup(await file.text()));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'That file could not be read.');
    }
  };

  return (
    <Group title="Your data">
      <Row
        label={words ? `${words[0]!.toUpperCase()}${words.slice(1)}` : 'Nothing saved yet'}
        detail={
          user
            ? `Kept in step with your account, ${user.email}.`
            : hasServer
              ? 'Stored on this device only. Sign in to have it everywhere.'
              : 'Stored on this device only. Clearing the browser’s data removes it, so keep a backup.'
        }
      >
        {hasServer && <ButtonLink to="/account">{user ? 'Account' : 'Sign in'}</ButtonLink>}
      </Row>
      {!DEMO && (
        <>
          <Row label="Backup" detail="One file with your lists, portfolios, alerts, layouts and settings.">
            <Button
              onClick={() =>
                downloadText(
                  `${PRODUCT.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`,
                  writeBackup(),
                  'application/json',
                )
              }
            >
              Save a backup
            </Button>
            <label className={buttonClass('secondary', 'md', 'cursor-pointer has-focus-visible:outline-2')}>
              Restore
              <input
                type="file"
                accept=".json,application/json"
                className="sr-only"
                onChange={(e) => {
                  void pick(e.target.files?.[0]);
                  // Lets the same file be chosen again.
                  e.target.value = '';
                }}
              />
            </label>
            {problem && (
              <p role="alert" className="w-full text-down text-sm">
                {problem}
              </p>
            )}
          </Row>
          {found && (
            <Row
              label={`This backup holds ${countWords(found.documents.map((d) => d.kind)) ?? 'only settings'}`}
              detail={
                <>
                  {found.exportedAt && `Saved ${formatTime(found.exportedAt, 'date')}. `}
                  It is added to what you have. Where both have an item, the one changed last stays.
                  {found.skipped > 0 && ` ${found.skipped} damaged entries will be left out.`}
                </>
              }
            >
              <Button variant="ghost" onClick={() => setFound(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  const n = applyBackup(found);
                  setFound(null);
                  toast('Backup restored', {
                    detail: n
                      ? `${n} ${n === 1 ? 'item' : 'items'} added or updated.`
                      : 'Everything in it was already here.',
                  });
                }}
              >
                Add it
              </Button>
            </Row>
          )}
          <Row
            label="Remove everything from this device"
            detail={user ? 'What is in your account stays there.' : 'This cannot be undone.'}
          >
            <Button
              variant="danger"
              onClick={() =>
                confirm({
                  title: 'Remove everything from this device?',
                  detail: words
                    ? `This deletes ${words} and your settings. ${user ? 'The copy in your account stays.' : 'There is no other copy unless you saved a backup.'}`
                    : 'This puts every setting back to how it was.',
                  action: 'Remove everything',
                  run: () => {
                    storage.clear('plumb.');
                    location.reload();
                  },
                })
              }
            >
              Remove
            </Button>
          </Row>
        </>
      )}
      {element}
    </Group>
  );
}

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="underline decoration-line-strong underline-offset-3 hoverable:hover:decoration-ink"
    >
      {children}
    </a>
  );
}

function About() {
  return (
    <Group title={`About ${PRODUCT}`}>
      <div className="grid gap-3 py-3 text-ink-2 text-sm">
        <p>
          Version {VERSION}.{' '}
          {REPOSITORY_URL ? (
            <>
              Free software under the AGPL. <Out href={REPOSITORY_URL}>Read the source code</Out>.
            </>
          ) : (
            'Free software under the AGPL.'
          )}
        </p>
        <p>
          Prices, order books and derivatives come from{' '}
          {new Intl.ListFormat('en-US').format(Object.values(VENUE_NAMES))}. Options come from Deribit,
          rankings and supply from <Out href="https://www.coingecko.com">CoinGecko</Out>, and the Fear and
          Greed index from{' '}
          <Out href="https://alternative.me/crypto/fear-and-greed-index/">alternative.me</Out>.
        </p>
        <p>
          Charts are drawn by <Out href="https://github.com/LuxAlgo/vela">Vela</Out> from LuxAlgo, under the
          Apache License 2.0. Text is set in <Out href="https://github.com/Omnibus-Type/Archivo">Archivo</Out>
          , under the SIL Open Font License.
          {import.meta.env.PROD && (
            <>
              {' '}
              <Out href={`${import.meta.env.BASE_URL}licenses.txt`}>All licenses</Out>
            </>
          )}
        </p>
        <p>
          Nothing here is financial advice. Figures can be late, incomplete or wrong. Check with your exchange
          before you act on them, and use{' '}
          <Link to="/portfolio/practice" className="underline decoration-line-strong underline-offset-3">
            practice trading
          </Link>{' '}
          to try an idea first.
        </p>
      </div>
    </Group>
  );
}
