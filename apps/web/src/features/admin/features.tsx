import { type FlagKey, type FlagRule, PLAN_IDS, PLANS, ROLES } from '@plumb/access';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { server } from '../../lib/server.ts';
import { refreshSession, useCan } from '../../lib/session.ts';
import { toast } from '../../lib/toast.ts';
import { Button } from '../../ui/button.tsx';
import { Check, Slider, Switch } from '../../ui/controls.tsx';
import { Async, explain, Skeleton } from '../../ui/feedback.tsx';
import { Dialog } from '../../ui/overlay.tsx';
import { AdminPage } from './frame.tsx';

interface Flag {
  key: FlagKey;
  label: string;
  help: string;
  default: boolean;
  rule: Omit<FlagRule, 'key'> | null;
}
type Rule = Omit<FlagRule, 'key'>;
const ruleOf = (f: Flag): Rule =>
  f.rule ?? { enabled: f.default, rolloutPct: 100, roles: [], plans: [], userIds: [] };

export default function Features() {
  const query = useQuery({
    queryKey: ['admin', 'flags'],
    queryFn: () => server<{ flags: Flag[] }>('GET', '/admin/flags'),
  });
  return (
    <AdminPage
      title="Features"
      needs="flags:read"
      lead="Switch a part of the app off when its source is down, or on for some people first. This works at once, without a release. What each plan includes is decided in the code."
    >
      <Async
        query={query}
        what="the features"
        skeleton={<Skeleton className="h-96" />}
        className="mt-6 max-w-3xl border-t"
      >
        {(d) => (
          <>
            {d.flags.map((f) => (
              <FlagRow key={f.key} flag={f} />
            ))}
          </>
        )}
      </Async>
    </AdminPage>
  );
}

/** Who gets a feature, in words. */
function audience({ enabled, rolloutPct, roles, plans, userIds }: Rule): string {
  if (!enabled) return 'Off for everyone.';
  const groups = [
    ...plans.map((p) => `people on ${PLANS[p].name}`),
    ...roles.map((r) =>
      r === 'user' ? 'people without a staff role' : r === 'admin' ? 'administrators' : 'support',
    ),
    ...(userIds.length ? [`${userIds.length} named ${userIds.length === 1 ? 'person' : 'people'}`] : []),
  ];
  const who = groups.length ? new Intl.ListFormat('en-US').format(groups) : 'everyone';
  return rolloutPct < 100 ? `On for ${rolloutPct}% of ${who}, if they are signed in.` : `On for ${who}.`;
}

function FlagRow({ flag }: { flag: Flag }) {
  const canWrite = useCan('flags:write');
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const rule = ruleOf(flag);
  const save = async (next: Rule | null) => {
    try {
      if (next) await server('PUT', `/admin/flags/${flag.key}`, next);
      else await server('DELETE', `/admin/flags/${flag.key}`);
      await Promise.all([client.invalidateQueries({ queryKey: ['admin'] }), refreshSession()]);
      setEditing(false);
    } catch (e) {
      toast('That change was not made', { tone: 'error', detail: explain(e) });
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b py-3">
      <div className="min-w-60 flex-1">
        <Switch
          label={flag.label}
          detail={`${flag.help} ${audience(rule)}`}
          checked={rule.enabled}
          disabled={!canWrite}
          onChange={(enabled) => void save({ ...rule, enabled })}
        />
      </div>
      {canWrite && (
        <Button size="sm" onClick={() => setEditing(true)}>
          Who gets it
        </Button>
      )}
      <Dialog
        open={editing}
        onOpenChange={setEditing}
        title={flag.label}
        description="With nothing ticked, the share applies to everyone."
      >
        {editing && <Audience rule={rule} onSave={save} canReset={flag.rule !== null} />}
      </Dialog>
    </div>
  );
}

function Audience({
  rule,
  onSave,
  canReset,
}: {
  rule: Rule;
  onSave(r: Rule | null): Promise<void>;
  canReset: boolean;
}) {
  const [draft, setDraft] = useState({ ...rule, enabled: true });
  const [busy, setBusy] = useState(false);
  const flip = <T,>(list: readonly T[], v: T, on: boolean): T[] =>
    on ? [...list, v] : list.filter((x) => x !== v);
  const save = async (r: Rule | null) => {
    setBusy(true);
    await onSave(r);
    setBusy(false);
  };
  return (
    <div className="grid gap-5">
      <div>
        <p className="mb-1 flex justify-between text-sm">
          Share of people <span className="num">{draft.rolloutPct}%</span>
        </p>
        <Slider
          label="Share of people"
          min={0}
          max={100}
          step={5}
          value={draft.rolloutPct}
          onChange={(rolloutPct) => setDraft({ ...draft, rolloutPct })}
          format={(v) => `${v}%`}
        />
        <p className="mt-1 text-ink-3 text-xs">
          The same people stay in when you raise it. Below 100%, visitors who are not signed in are left out.
        </p>
      </div>
      <fieldset>
        <legend className="mb-2 text-sm">Only for these plans</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {PLAN_IDS.map((p) => (
            <Check
              key={p}
              checked={draft.plans.includes(p)}
              onChange={(on) => setDraft({ ...draft, plans: flip(draft.plans, p, on) })}
            >
              {PLANS[p].name}
            </Check>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 text-sm">Only for these staff roles</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {ROLES.filter((r) => r !== 'user').map((r) => (
            <Check
              key={r}
              checked={draft.roles.includes(r)}
              onChange={(on) => setDraft({ ...draft, roles: flip(draft.roles, r, on) })}
            >
              {r === 'admin' ? 'Administrators' : 'Support'}
            </Check>
          ))}
        </div>
      </fieldset>
      <p className="text-ink-2 text-sm">{audience(draft)}</p>
      <div className="flex justify-end gap-2">
        {canReset && (
          <Button variant="ghost" disabled={busy} onClick={() => void save(null)}>
            Back to the default
          </Button>
        )}
        <Button variant="primary" busy={busy} onClick={() => void save(draft)}>
          Save
        </Button>
      </div>
    </div>
  );
}
