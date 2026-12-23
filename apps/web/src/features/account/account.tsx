import { isRunning, PLANS, type Subscription } from '@plumb/access';
import { DOC_KINDS, formatAgo } from '@plumb/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  changePassword,
  currentSession,
  type DeviceSession,
  deleteAccount,
  deviceName,
  endOtherSessions,
  endSession,
  listSessions,
  listWays,
  rename,
  signOut,
} from '../../lib/account.ts';
import { countWords } from '../../lib/backup.ts';
import { clearLibrary, disownLibrary, listDocs, useLibrary } from '../../lib/library.ts';
import { stopPush } from '../../lib/push.ts';
import { server } from '../../lib/server.ts';
import { refreshSession, type SessionUser, useSession } from '../../lib/session.ts';
import { pendingDocs, syncNow, useSync } from '../../lib/sync.ts';
import { formatTime, useNow } from '../../lib/time.ts';
import { toast } from '../../lib/toast.ts';
import { Button, ButtonLink } from '../../ui/button.tsx';
import { Check, Input } from '../../ui/controls.tsx';
import { Badge, Empty, explain, Loading } from '../../ui/feedback.tsx';
import { Dialog } from '../../ui/overlay.tsx';
import { Page } from '../../ui/page.tsx';
import { Group, Row } from '../../ui/rows.tsx';
import { PasswordField, providerName, SignedOut } from './sign-in.tsx';

export default function Account() {
  const user = useSession((s) => s.user);
  const state = useSession((s) => s.server);
  if (user) return <SignedIn user={user} />;
  if (state === 'checking') return <Loading className="h-[60dvh]" />;
  if (state === 'none')
    return (
      <Empty as="h1" title="Accounts need a server" className="min-h-[60dvh]">
        This copy of the app runs without one. Everything you save stays on this device. You can move it with
        a backup, under Settings.
      </Empty>
    );
  return <SignedOut />;
}

const complain = (what: string) => (e: unknown) => toast(what, { tone: 'error', detail: explain(e) });

function SignedIn({ user }: { user: SessionUser }) {
  const offline = useSession((s) => s.server === 'offline');
  const [leaving, setLeaving] = useState<'sign-out' | 'delete' | null>(null);
  const ways = useQuery({ queryKey: ['ways', user.id], queryFn: listWays, enabled: !offline });
  const hasPassword = ways.data?.some((w) => w.providerId === 'credential');
  return (
    <Page
      title="Account"
      narrow
      lead={
        offline ? 'The server cannot be reached right now. What is on this device still works.' : undefined
      }
      actions={<Button onClick={() => setLeaving('sign-out')}>Sign out</Button>}
    >
      <Group title="Profile">
        <NameRow user={user} />
        <Row label="Email">
          <span className="break-all text-ink-2 text-sm">{user.email}</span>
        </Row>
        {user.role !== 'user' && (
          <Row label="Role">
            <ButtonLink to="/admin">Open administration</ButtonLink>
          </Row>
        )}
      </Group>
      <DataGroup />
      <PlanGroup />
      <Group title="Signing in">
        {hasPassword && <PasswordRow />}
        {ways.data
          ?.filter((w) => w.providerId !== 'credential')
          .map((w) => (
            <Row key={w.providerId} label={providerName(w.providerId)}>
              <span className="text-ink-2 text-sm">Connected</span>
            </Row>
          ))}
        {!offline && <Devices userId={user.id} />}
      </Group>
      <Group title="Leaving">
        <Row
          label="Delete this account"
          detail="Removes your account and everything stored in it from the server. This cannot be undone."
        >
          <Button variant="danger" onClick={() => setLeaving('delete')}>
            Delete
          </Button>
        </Row>
      </Group>
      <LeaveDialog kind={leaving} hasPassword={!!hasPassword} onClose={() => setLeaving(null)} />
    </Page>
  );
}

function NameRow({ user }: { user: SessionUser }) {
  const [name, setName] = useState(user.name);
  const [busy, setBusy] = useState(false);
  const changed = name.trim() !== '' && name.trim() !== user.name;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await rename(name.trim()).then(refreshSession).catch(complain('Your name could not be saved'));
    setBusy(false);
  };
  return (
    <Row label="Name">
      <form onSubmit={save} className="flex gap-2">
        <Input
          aria-label="Name"
          value={name}
          maxLength={80}
          autoComplete="name"
          onChange={(e) => setName(e.target.value)}
        />
        {changed && (
          <Button type="submit" variant="primary" busy={busy} className="h-9 coarse:h-11">
            Save
          </Button>
        )}
      </form>
    </Row>
  );
}

/** Whether everything made here has reached the account. */
function DataGroup() {
  const { status, at, held } = useSync();
  useLibrary((s) => s.docs);
  const now = useNow(10_000);
  const kinds = DOC_KINDS.flatMap((k) => listDocs(k).map((d) => d.kind));
  const waiting = pendingDocs().length;
  const kept = Object.values(held);
  const label =
    status === 'offline'
      ? 'Waiting for a connection'
      : status === 'failed'
        ? 'Saving to your account did not work'
        : waiting || status === 'syncing'
          ? 'Saving to your account'
          : 'Everything is saved to your account';
  const stuck = status === 'offline' || status === 'failed';
  const detail = [
    stuck && waiting && `${waiting} ${waiting === 1 ? 'change waits' : 'changes wait'} on this device`,
    stuck ? 'The app keeps trying' : (countWords(kinds) ?? 'Nothing yet'),
    at && (now - at < 10_000 ? 'Checked just now' : `Checked ${formatAgo(at, now)}`),
  ]
    .filter(Boolean)
    .join('. ');
  return (
    <Group title="Your data">
      <Row label={label} detail={detail}>
        <Button disabled={status === 'syncing'} onClick={() => void syncNow()}>
          Check now
        </Button>
      </Row>
      {kept.length > 0 && (
        <Row
          label={`${countWords(kept.map((h) => h.kind))} on this device only`}
          detail={
            kept.some((h) => h.reason === 'limit')
              ? 'Your plan has no room for more. They keep working here.'
              : 'The server did not take them. They keep working here.'
          }
        >
          {kept.some((h) => h.reason === 'limit') && <ButtonLink to="/plans">Compare plans</ButtonLink>}
        </Row>
      )}
    </Group>
  );
}

export interface Billing {
  mode: 'open' | 'subscription';
  canPay: boolean;
  subscription: (Subscription & { gift: boolean }) | null;
}
export const useBilling = () => {
  const user = useSession((s) => s.user);
  const sold = useSession((s) => s.access.billingMode === 'subscription');
  return useQuery({
    queryKey: ['billing', user?.id],
    queryFn: () => server<Billing>('GET', '/billing'),
    enabled: !!user && sold,
  });
};

function PlanGroup() {
  const access = useSession((s) => s.access);
  const billing = useBilling();
  if (access.billingMode === 'open') return null;
  const s = billing.data?.subscription;
  const detail = standing(s, access.plan) ?? PLANS[access.plan].summary;
  return (
    <Group title="Plan">
      <Row label={PLANS[access.plan].name} detail={detail}>
        {s && !s.gift && billing.data?.canPay && <ManageButton />}
        <ButtonLink to="/plans">Compare plans</ButtonLink>
      </Row>
    </Group>
  );
}

/** Where someone's subscription stands, in a sentence or two. Null when there is nothing to say about it. */
export function standing(s: Subscription | null | undefined, plan: Subscription['plan']): string | null {
  if (!s) return null;
  if (plan === 'free')
    return isRunning(s)
      ? `Your ${PLANS[s.plan].name} plan is on hold because a payment did not go through. Update your payment details to use it again.`
      : null;
  if (s.status === 'past_due')
    return 'The last payment did not go through. Update your payment details to keep the plan.';
  if (!s.currentPeriodEnd) return 'It has no end date.';
  const date = formatTime(s.currentPeriodEnd, 'date');
  return s.cancelAtPeriodEnd || s.status === 'canceled' ? `It ends on ${date}.` : `It renews on ${date}.`;
}

/** Opens the payment company's own page for cards, invoices and canceling. */
export function ManageButton() {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      busy={busy}
      onClick={() => {
        setBusy(true);
        server<{ url: string }>('POST', '/billing/portal')
          .then((r) => location.assign(r.url))
          .catch((e: unknown) => {
            setBusy(false);
            complain('Could not open your subscription')(e);
          });
      }}
    >
      Payment and invoices
    </Button>
  );
}

function PasswordRow() {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = new FormData(e.currentTarget);
    setBusy(true);
    setProblem(null);
    try {
      await changePassword(String(v.get('current')), String(v.get('password')));
      setOpen(false);
      toast('Your new password is saved', { detail: 'Other devices have to sign in again.' });
      void client.invalidateQueries({ queryKey: ['sessions'] });
    } catch (err) {
      setProblem(explain(err));
    }
    setBusy(false);
  };
  return (
    <Row label="Password">
      <Button onClick={() => setOpen(true)}>Change</Button>
      <Dialog open={open} onOpenChange={setOpen} title="Change your password">
        <form onSubmit={submit} className="grid gap-4">
          <PasswordField label="Current password" name="current" />
          <PasswordField label="New password" isNew />
          {problem && (
            <p role="alert" className="text-down text-sm">
              {problem}
            </p>
          )}
          <Button type="submit" variant="primary" busy={busy}>
            Save
          </Button>
        </form>
      </Dialog>
    </Row>
  );
}

function Devices({ userId }: { userId: string }) {
  const now = useNow(60_000);
  const query = useQuery({
    queryKey: ['sessions', userId],
    queryFn: async () => {
      const [all, current] = await Promise.all([listSessions(), currentSession()]);
      const here = current?.session.token;
      // This device first, then whichever was used last.
      const used = (s: DeviceSession) =>
        s.token === here ? Number.POSITIVE_INFINITY : Date.parse(s.updatedAt);
      return { here, all: all.sort((a, b) => used(b) - used(a)) };
    },
  });
  const end = (run: Promise<unknown>) =>
    run.then(() => query.refetch()).catch(complain('That device could not be signed out'));
  if (query.error) return <Row label="Devices" detail={explain(query.error)} />;
  if (!query.data) return null;
  const { all, here } = query.data;
  return (
    <>
      {all.map((s) => (
        <Row
          key={s.id}
          label={
            <span className="flex items-center gap-2">
              {deviceName(s.userAgent)}
              {s.token === here && <Badge>This device</Badge>}
            </span>
          }
          detail={`Signed in ${formatTime(Date.parse(s.createdAt), 'date')}${s.token === here ? '' : `, last used ${formatAgo(Date.parse(s.updatedAt), now)}`}`}
        >
          {s.token !== here && <Button onClick={() => void end(endSession(s.token))}>Sign out</Button>}
        </Row>
      ))}
      {all.length > 2 && (
        <Row label="All other devices">
          <Button onClick={() => void end(endOtherSessions())}>Sign out everywhere else</Button>
        </Row>
      )}
    </>
  );
}

/** Signing out and deleting ask the same question: what happens to the copy on this device. */
function LeaveDialog({
  kind,
  hasPassword,
  onClose,
}: {
  kind: 'sign-out' | 'delete' | null;
  hasPassword: boolean;
  onClose(): void;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const deleting = kind === 'delete';
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const password = new FormData(e.currentTarget).get('password');
    setBusy(true);
    setProblem(null);
    try {
      if (!deleting) {
        await syncNow();
        const left = pendingDocs().length;
        // The only copy of these is here.
        if (remove && left)
          throw new Error(
            `${left} ${left === 1 ? 'change has' : 'changes have'} not reached your account yet. Keep them on this device, or try again with a connection.`,
          );
      }
      if (deleting) {
        // This can be refused, and then nothing on this device may have changed.
        await deleteAccount(password ? String(password) : undefined);
        await stopPush();
      } else {
        await stopPush();
        await signOut();
      }
      if (remove) clearLibrary();
      // Without this, the next person to sign in here would push them out.
      else if (deleting) disownLibrary();
      client.removeQueries({ queryKey: ['sessions'] });
      await refreshSession();
      toast(deleting ? 'Your account is deleted' : 'Signed out');
      navigate(deleting ? '/' : '/account');
      onClose();
    } catch (err) {
      setProblem(explain(err));
    }
    setBusy(false);
  };
  return (
    <Dialog
      open={kind !== null}
      onOpenChange={(o) => {
        if (o) return;
        setProblem(null);
        onClose();
      }}
      title={deleting ? 'Delete your account?' : 'Sign out of this device?'}
      description={
        deleting
          ? 'Everything stored in it is removed from the server at once, and its alerts stop. Save a backup under Settings first if you may want it again.'
          : 'Your account keeps everything. Alerts still go to your other devices.'
      }
    >
      <form onSubmit={submit} className="grid gap-4">
        {deleting && hasPassword && <PasswordField label="Your password, to be sure" />}
        <Check checked={remove} onChange={setRemove}>
          Also remove my lists, portfolios and alerts from this device
        </Check>
        {problem && (
          <p role="alert" className="text-down text-sm">
            {problem}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant={deleting ? 'danger' : 'primary'} busy={busy}>
            {deleting ? 'Delete my account' : 'Sign out'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
