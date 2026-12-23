import { PLAN_IDS, PLANS, type PlanId, ROLES, type Role } from '@plumb/access';
import { formatAgo } from '@plumb/core';
import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Ellipsis } from 'lucide-react';
import { type FormEvent, useDeferredValue, useState } from 'react';
import { server } from '../../lib/server.ts';
import { useCan, useSession } from '../../lib/session.ts';
import { formatTime, useNow } from '../../lib/time.ts';
import { toast } from '../../lib/toast.ts';
import { Button, IconButton } from '../../ui/button.tsx';
import { Field, Input, Select } from '../../ui/controls.tsx';
import { Entries } from '../../ui/entries.tsx';
import { Badge, Empty, explain, Failed, Skeleton } from '../../ui/feedback.tsx';
import { Dialog, Menu, MenuBody, MenuItem, MenuTrigger, useConfirm } from '../../ui/overlay.tsx';
import { AdminPage } from './frame.tsx';

interface Person {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  role: Role;
  createdAt: string;
  plan: PlanId | null;
  planStatus: string | null;
  planEnds: string | null;
  planBy: string | null;
  lastSeen: string | null;
}
const ROLE_NAMES: Record<Role, string> = { user: 'None', support: 'Support', admin: 'Administrator' };

export default function People() {
  return (
    <AdminPage
      title="People"
      needs="users:read"
      lead="Support can look at everything here. Administrators can also change it. Every change is recorded."
    >
      <List />
    </AdminPage>
  );
}

function List() {
  const [typed, setTyped] = useState('');
  const find = useDeferredValue(typed.trim());
  const query = useInfiniteQuery({
    queryKey: ['admin', 'users', find],
    queryFn: ({ pageParam }) =>
      server<{ users: Person[]; more: boolean }>(
        'GET',
        `/admin/users?${new URLSearchParams({ ...(find && { find }), ...(pageParam && { before: pageParam }) })}`,
      ),
    initialPageParam: '',
    getNextPageParam: (last) => {
      const oldest = last.users.at(-1);
      return last.more && oldest ? String(Date.parse(oldest.createdAt)) : undefined;
    },
    placeholderData: keepPreviousData,
  });
  const now = useNow(60_000);
  const people = query.data?.pages.flatMap((p) => p.users);
  return (
    <div className="mt-5">
      <Input
        type="search"
        aria-label="Find by name or email"
        placeholder="Find by name or email"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        className="max-w-sm"
      />
      <div className="mt-4">
        {query.error && !people ? (
          <Failed what="the accounts" error={query.error} retry={() => void query.refetch()} />
        ) : !people ? (
          <Skeleton className="h-72" />
        ) : people.length === 0 ? (
          <Empty title={find ? `Nobody matches “${find}”` : 'No accounts yet'} />
        ) : (
          <Entries
            label="Accounts"
            first="Person"
            rows={people}
            rowKey={(p) => p.id}
            title={(p) => (
              <span className="block min-w-0">
                <span className="block truncate font-medium">{p.name}</span>
                <span className="block truncate text-ink-2 text-xs">{p.email}</span>
              </span>
            )}
            columns={[
              {
                head: 'Staff role',
                left: true,
                cell: (p) =>
                  p.role === 'user' ? <span className="text-ink-3">None</span> : ROLE_NAMES[p.role],
              },
              { head: 'Plan', left: true, cell: planOf },
              { head: 'Joined', cell: (p) => formatTime(Date.parse(p.createdAt), 'date') },
              {
                head: 'Last seen',
                cell: (p) => (p.lastSeen ? formatAgo(Date.parse(p.lastSeen), now) : 'Signed out'),
              },
            ]}
            action={(p) => <Actions person={p} />}
          />
        )}
      </div>
      {query.hasNextPage && (
        <Button className="mt-4" busy={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          Show more
        </Button>
      )}
    </div>
  );
}

function planOf(p: Person) {
  if (!p.plan) return <span className="text-ink-3">Free</span>;
  const ended = p.planEnds !== null && p.planStatus === 'canceled' && Date.parse(p.planEnds) < Date.now();
  if (ended) return <span className="text-ink-3">Free</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      {PLANS[p.plan].name}
      {p.planBy === 'manual' && <Badge>Given</Badge>}
      {p.planEnds && <span className="text-ink-3">until {formatTime(Date.parse(p.planEnds), 'date')}</span>}
    </span>
  );
}

function Actions({ person }: { person: Person }) {
  const me = useSession((s) => s.user?.id);
  const canWrite = useCan('users:write');
  const canBill = useCan('billing:write');
  const client = useQueryClient();
  const { confirm, element } = useConfirm();
  const [editing, setEditing] = useState<'role' | 'plan' | null>(null);
  const [busy, setBusy] = useState(false);
  if (!canWrite && !canBill) return null;

  const run = async (what: string, job: Promise<unknown>) => {
    setBusy(true);
    try {
      await job;
      toast(what, { detail: person.email });
      setEditing(null);
      await client.invalidateQueries({ queryKey: ['admin'] });
    } catch (e) {
      toast('That change was not made', { tone: 'error', detail: explain(e) });
    }
    setBusy(false);
  };
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = new FormData(e.currentTarget);
    if (editing === 'role')
      void run('Role changed', server('PATCH', `/admin/users/${person.id}/role`, { role: v.get('role') }));
    else {
      const days = Number(v.get('days'));
      void run(
        'Plan changed',
        server('PUT', `/admin/users/${person.id}/plan`, { plan: v.get('plan'), days: days || null }),
      );
    }
  };

  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <IconButton label={`Actions for ${person.email}`}>
            <Ellipsis size={16} />
          </IconButton>
        </MenuTrigger>
        <MenuBody>
          {canWrite && (
            <MenuItem disabled={person.id === me} onSelect={() => setEditing('role')}>
              Change the staff role
            </MenuItem>
          )}
          {canBill && <MenuItem onSelect={() => setEditing('plan')}>Give a plan</MenuItem>}
          {canWrite && (
            <MenuItem
              onSelect={() =>
                confirm({
                  title: 'Sign this person out everywhere?',
                  detail: `${person.email} has to sign in again on every device. Nothing is removed.`,
                  action: 'Sign out',
                  run: () =>
                    void run('Signed out everywhere', server('POST', `/admin/users/${person.id}/sign-out`)),
                })
              }
            >
              Sign out everywhere
            </MenuItem>
          )}
        </MenuBody>
      </Menu>
      <Dialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing === 'role' ? 'Staff role' : 'Give a plan'}
        description={person.email}
      >
        <form onSubmit={save} className="grid gap-4">
          {editing === 'role' ? (
            <Field label="Role" hint="Support can read everything here. Administrators can also change it.">
              {(p) => (
                <Select {...p} name="role" defaultValue={person.role} className="w-full">
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_NAMES[r]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : (
            <>
              <Field label="Plan" hint="Free takes back a plan that was given.">
                {(p) => (
                  <Select {...p} name="plan" defaultValue={person.plan ?? 'pro'} className="w-full">
                    {PLAN_IDS.map((id) => (
                      <option key={id} value={id}>
                        {PLANS[id].name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="For how many days" hint="Leave it empty for no end.">
                {(p) => <Input {...p} name="days" type="number" min={1} max={3650} inputMode="numeric" />}
              </Field>
            </>
          )}
          <Button type="submit" variant="primary" busy={busy}>
            Save
          </Button>
        </form>
      </Dialog>
      {element}
    </>
  );
}
