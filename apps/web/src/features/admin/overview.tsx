import { formatCompact, formatDuration, VENUE_NAMES } from '@plumb/core';
import type { VenueStatus } from '@plumb/feeds';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { server } from '../../lib/server.ts';
import { formatTime, useNow } from '../../lib/time.ts';
import { Async, Badge, Skeleton } from '../../ui/feedback.tsx';
import { Group, Row } from '../../ui/rows.tsx';
import { AdminPage } from './frame.tsx';

interface Overview {
  users: { total: number; newThisWeek: number; activeThisWeek: number };
  documents: number;
  devices: number;
  alerts: { watched: number; fired: number };
  venues: VenueStatus[];
  liquidations: { buckets: number; last: number | null };
  server: { startedAt: number; memoryMb: number; node: string; database: string; billingMode: string };
  log: LogEntry[];
}
interface LogEntry {
  id: number;
  time: string;
  actor: string;
  action: string;
  target: string;
  detail: Record<string, unknown>;
}

export default function AdminOverview() {
  const query = useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: () => server<Overview>('GET', '/admin/overview'),
    refetchInterval: 15_000,
  });
  return (
    <AdminPage title="Administration" needs="system:read">
      <Async
        query={query}
        what="the overview"
        skeleton={<Skeleton className="mt-6 h-96" />}
        className="mt-1 max-w-4xl"
      >
        {(d) => <Body d={d} />}
      </Async>
    </AdminPage>
  );
}

function Figure({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-ink-2 text-sm">{label}</dt>
      <dd className="num wide mt-0.5 font-semibold text-2xl">{value}</dd>
      {detail && <dd className="mt-0.5 text-ink-3 text-xs">{detail}</dd>}
    </div>
  );
}

function Body({ d }: { d: Overview }) {
  const now = useNow(15_000);
  const [opened] = useState(Date.now);
  return (
    <>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-4">
        <Figure
          label="Accounts"
          value={formatCompact(d.users.total)}
          detail={`${d.users.newThisWeek} new this week`}
        />
        <Figure label="Active this week" value={formatCompact(d.users.activeThisWeek)} />
        <Figure
          label="Alerts watched"
          value={formatCompact(d.alerts.watched)}
          detail={`${d.alerts.fired} fired since the start`}
        />
        <Figure
          label="Devices with notifications"
          value={formatCompact(d.devices)}
          detail={`${formatCompact(d.documents)} saved ${d.documents === 1 ? 'item' : 'items'}`}
        />
      </dl>
      <Group title="Exchange connections">
        {d.venues.map((v) => (
          <Row
            key={v.venue}
            label={VENUE_NAMES[v.venue]}
            detail={
              v.error ??
              (v.state === 'live' ? `${Math.round(v.messagesPerSecond)} messages a second` : undefined)
            }
          >
            <span className={v.state === 'live' ? 'text-sm' : 'text-ink-2 text-sm'}>{STATES[v.state]}</span>
          </Row>
        ))}
        <Row
          label="Liquidation record"
          detail={
            d.liquidations.last
              ? `Newest entry ${formatTime(d.liquidations.last, 'full')}`
              : 'Nothing recorded yet. It fills while the server is connected to the exchanges.'
          }
        >
          <span className="num text-ink-2 text-sm">{formatCompact(d.liquidations.buckets)} entries</span>
        </Row>
      </Group>
      <Group title="Server">
        <Row label="Running for">
          <span className="num text-ink-2 text-sm">
            {formatDuration(Math.max(now, opened) - d.server.startedAt)}
          </span>
        </Row>
        <Row label="Memory">
          <span className="num text-ink-2 text-sm">{d.server.memoryMb} MB</span>
        </Row>
        <Row
          label="Database"
          detail={
            d.server.database === 'PostgreSQL'
              ? undefined
              : 'Good for one server and a few people. Use PostgreSQL for anything public.'
          }
        >
          <span className="text-ink-2 text-sm">{d.server.database}</span>
        </Row>
        <Row label="Plans">
          <span className="text-ink-2 text-sm">
            {d.server.billingMode === 'open' ? 'Not sold. Everyone has everything.' : 'Sold'}
          </span>
        </Row>
        <Row label="Node.js">
          <span className="num text-ink-2 text-sm">{d.server.node}</span>
        </Row>
      </Group>
      <Group title="Changes by staff">
        {d.log.length === 0 && (
          <Row label="Nothing yet" detail="Changes to roles, plans and features show up here." />
        )}
        {d.log.map((l) => (
          <Row
            key={l.id}
            label={sentence(l)}
            detail={`${l.actor}, ${formatTime(Date.parse(l.time), 'full')}`}
          />
        ))}
      </Group>
    </>
  );
}

const STATES: Record<VenueStatus['state'], string> = {
  live: 'Connected',
  connecting: 'Connecting',
  offline: 'Not reachable',
  idle: 'Not in use',
};

function sentence({ action, target, detail }: LogEntry) {
  const what =
    action === 'role'
      ? `changed from ${detail.from} to ${detail.to}`
      : action === 'plan'
        ? detail.plan === 'free'
          ? 'put back on Free'
          : `given ${detail.plan}${detail.days ? ` for ${detail.days} days` : ''}`
        : action === 'sign-out'
          ? `signed out of ${detail.devices} ${detail.devices === 1 ? 'device' : 'devices'}`
          : detail.reset
            ? 'reset'
            : `${detail.enabled ? 'on' : 'off'}${Number(detail.rolloutPct) < 100 ? ` for ${detail.rolloutPct}%` : ''}`;
  return (
    <>
      <span className="break-all font-medium">{target}</span> {action === 'flag' && <Badge>Feature</Badge>}{' '}
      {what}
    </>
  );
}
