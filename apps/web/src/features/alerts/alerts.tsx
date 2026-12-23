import {
  ALERT_CONDITIONS,
  ALERT_METRICS,
  type AlertRule,
  formatAgo,
  formatMetric,
  metricName,
} from '@plumb/core';
import { clsx } from 'clsx';
import { Bell, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  markFiringsSeen,
  POLL_MS,
  readMetric,
  refreshFor,
  setAlertEnabled,
  useFirings,
} from '../../lib/alerts.ts';
import { removeDoc, restoreDoc, useDocs } from '../../lib/library.ts';
import { derivatives, useKeepAlive } from '../../lib/market.ts';
import { askToNotify, useNotifications } from '../../lib/notify.ts';
import { useHasServer, useSession } from '../../lib/session.ts';
import { useTickBeat } from '../../lib/ticks.ts';
import { formatTime, useNow } from '../../lib/time.ts';
import { toast } from '../../lib/toast.ts';
import { AssetIcon } from '../../ui/asset.tsx';
import { Button, IconButton } from '../../ui/button.tsx';
import { Badge, Empty } from '../../ui/feedback.tsx';
import { hasRoom } from '../../ui/gate.tsx';
import { Page, Section } from '../../ui/page.tsx';
import { AlertDialog } from './dialog.tsx';

export default function Alerts() {
  const docs = useDocs('alert');
  const [editing, setEditing] = useState<AlertRule | 'new' | null>(null);
  const signedIn = useSession((s) => s.user !== null);
  const server = useHasServer();
  const { permission, push } = useNotifications();
  const active = docs.filter((d) => d.data.enabled).length;
  useKeepAlive(derivatives);
  // Firings count as read once this page has shown them.
  useEffect(() => {
    markFiringsSeen();
    return markFiringsSeen;
  }, []);
  return (
    <Page
      title="Alerts"
      lead={
        signedIn
          ? 'Checked by the server around the clock, and on screen while the app is open.'
          : `Checked while the app is open on this device.${server ? ' Sign in to have the server watch them too.' : ''}`
      }
      actions={
        <Button variant="primary" onClick={() => setEditing('new')}>
          <Plus size={15} />
          New alert
        </Button>
      }
    >
      {permission === 'default' && docs.length > 0 && (
        <div className="mt-5 flex flex-wrap items-center gap-3 rounded-md bg-s2 px-4 py-3 text-sm">
          <Bell size={16} className="text-ink-3" />
          <span className="mr-auto">Get a notification when the app is in the background.</span>
          <Button size="sm" onClick={() => void askToNotify()}>
            Allow notifications
          </Button>
        </div>
      )}
      {permission === 'denied' && !push && docs.length > 0 && (
        <p className="mt-5 text-ink-2 text-sm">
          Notifications are blocked for this site. You can allow them in your browser's site settings. Alerts
          still show inside the app.
        </p>
      )}
      <Section className="pt-0">
        {docs.length === 0 ? (
          <Empty
            title="No alerts yet"
            className="py-20"
            action={
              <Button variant="primary" onClick={() => setEditing('new')}>
                Set your first alert
              </Button>
            }
          >
            Watch a price, a daily change, volume, RSI, funding, open interest or liquidations.
          </Empty>
        ) : (
          <AlertList docs={docs} onEdit={setEditing} active={active} />
        )}
      </Section>
      <History />
      <AlertDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        rule={editing && editing !== 'new' ? editing : undefined}
        base={editing === 'new' ? 'BTC' : undefined}
      />
    </Page>
  );
}

function AlertList({
  docs,
  onEdit,
  active,
}: {
  docs: ReturnType<typeof useDocs<'alert'>>;
  onEdit(r: AlertRule): void;
  active: number;
}) {
  useTickBeat(1_000);
  const navigate = useNavigate();
  // The tab that watches the alerts can be another one, so this list reads its own figures.
  useEffect(() => {
    const read = () => void refreshFor(docs.map((d) => d.data));
    read();
    const t = setInterval(read, POLL_MS);
    return () => clearInterval(t);
  }, [docs]);
  return (
    <ul className="-mx-(--gutter)">
      {docs.toReversed().map((d) => {
        const r = d.data;
        const now = readMetric(r.base, r.metric);
        // How much of the way is left, for figures where a distance means something.
        const away =
          now !== null && now !== 0 && ALERT_METRICS[r.metric].unit === 'usd' ? r.value / now - 1 : null;
        return (
          <li
            key={d.id}
            className={clsx(
              'flex items-center gap-3 border-b px-(--gutter) py-3',
              !r.enabled && 'text-ink-3',
            )}
          >
            <Link to={`/chart/${r.base}`} className="shrink-0" aria-label={`${r.base} chart`}>
              <AssetIcon base={r.base} size={30} />
            </Link>
            <div className="min-w-0 flex-1">
              <p>
                <span className="font-semibold">{r.base}</span>{' '}
                <span className={r.enabled ? 'text-ink-2' : ''}>
                  {metricName(r.metric)} {ALERT_CONDITIONS[r.condition]}
                </span>{' '}
                <span className="num font-semibold">{formatMetric(r.metric, r.value)}</span>
              </p>
              <p className="num line-clamp-3 text-ink-3 text-sm wrap-anywhere">
                {now !== null && `Now ${formatMetric(r.metric, now)}`}
                {away !== null && r.enabled && `, ${(Math.abs(away) * 100).toFixed(1)}% away`}
                {r.repeat === 'every' && ', repeats'}
                {r.note && `. ${r.note}`}
              </p>
            </div>
            {!r.enabled && <Badge>Off</Badge>}
            <Button
              size="sm"
              onClick={() => {
                if (r.enabled || hasRoom('alerts', active, navigate)) setAlertEnabled(r.id, !r.enabled);
              }}
            >
              {r.enabled ? 'Pause' : 'Turn on'}
            </Button>
            <IconButton label="Edit" onClick={() => onEdit(r)}>
              <Pencil size={15} />
            </IconButton>
            <IconButton
              label="Delete"
              onClick={() => {
                removeDoc('alert', d.id);
                toast('Alert deleted', { action: { label: 'Undo', run: () => restoreDoc(d) } });
              }}
            >
              <Trash2 size={15} />
            </IconButton>
          </li>
        );
      })}
    </ul>
  );
}

function History() {
  const items = useFirings((s) => s.items);
  const now = useNow(30_000);
  if (!items.length) return null;
  return (
    <section className="mt-8" aria-label="Fired">
      <header className="mb-2 flex items-center justify-between">
        <h2 className="text-lg">Fired</h2>
        <Button variant="ghost" size="sm" onClick={() => useFirings.setState({ items: [] })}>
          Clear
        </Button>
      </header>
      <ul className="border-t">
        {items.map((f) => (
          <li key={f.id} className="flex items-center gap-3 border-b py-2.5 text-sm">
            <span className="min-w-0 flex-1">
              {f.text}
              {f.webhook && f.webhook !== 'ok' && (
                <span className="block text-down">The webhook failed: {f.webhook}</span>
              )}
            </span>
            {f.mode === 'demo' && <Badge>Simulated</Badge>}
            <time
              className="num shrink-0 text-ink-3"
              dateTime={new Date(f.time).toISOString()}
              title={formatTime(f.time, 'full')}
            >
              {formatAgo(f.time, now)}
            </time>
          </li>
        ))}
      </ul>
    </section>
  );
}
