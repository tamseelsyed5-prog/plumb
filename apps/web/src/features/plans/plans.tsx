import {
  FEATURE_KEYS,
  FEATURES,
  isRunning,
  LIMIT_KEYS,
  LIMITS,
  PLAN_IDS,
  PLANS,
  type Plan,
  type PlanId,
} from '@plumb/access';
import { useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { Check, Minus } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { DEMO, PRODUCT } from '../../config.ts';
import { server } from '../../lib/server.ts';
import { previewPlan, refreshSession, useSession } from '../../lib/session.ts';
import { toast } from '../../lib/toast.ts';
import { Button } from '../../ui/button.tsx';
import { Segmented } from '../../ui/controls.tsx';
import { Badge, explain } from '../../ui/feedback.tsx';
import { Page } from '../../ui/page.tsx';
import { ManageButton, standing, useBilling } from '../account/account.tsx';

type Interval = 'month' | 'year';

/**
 * Reads the same tables the gates use, so it cannot promise something the app does not do. On a server that
 * sells nothing it says so, and serves as a preview of the split.
 */
export default function Plans() {
  const { billingMode, plan } = useSession((s) => s.access);
  const open = billingMode === 'open';
  const billing = useBilling();
  const [interval, setInterval] = useState<Interval>('year');
  const paid = PLAN_IDS.map((id) => PLANS[id]).filter((p) => p.id !== 'free');
  const priced = paid.some((p) => p.price);
  const subscription = billing.data?.subscription;
  const saving = Math.max(...paid.map((p) => (p.price ? 1 - p.price.year / (p.price.month * 12) : 0)));
  useReturn();

  return (
    <Page
      title="Plans"
      heading={open ? 'Everything is included' : `You are on ${PLANS[plan].name}`}
      lead={
        open
          ? `This copy of ${PRODUCT} sells nothing, so everyone has every feature without limits. The table shows how the plans would divide them if it did.`
          : (standing(subscription, plan) ??
            'Every plan has live data for every market and the full chart. Paid plans add more room and more tools.')
      }
      actions={subscription && !subscription.gift && billing.data?.canPay ? <ManageButton /> : undefined}
    >
      {!open && priced && (
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Segmented
            label="Pay"
            value={interval}
            onChange={setInterval}
            options={[
              { value: 'month', label: 'Monthly' },
              { value: 'year', label: 'Yearly' },
            ]}
          />
          {saving > 0.01 && (
            <span className="text-ink-2 text-sm">Paying yearly saves up to {Math.round(saving * 100)}%.</span>
          )}
        </div>
      )}
      <div className="-mx-(--gutter) mt-6 overflow-x-auto border-t">
        <table className="w-full min-w-88 table-fixed text-sm">
          <caption className="sr-only">What each plan includes</caption>
          <colgroup>
            <col className="w-[37%] sm:w-[34%]" />
            {PLAN_IDS.map((id) => (
              <col key={id} />
            ))}
          </colgroup>
          <thead>
            <tr className="border-b align-top">
              <td />
              {PLAN_IDS.map((id) => (
                <th key={id} scope="col" className="px-2 py-4 text-left font-normal sm:px-4">
                  <PlanHead
                    plan={PLANS[id]}
                    interval={interval}
                    current={!open && plan === id}
                    open={open}
                    canPay={!!billing.data?.canPay}
                    subscribed={!!subscription && !subscription.gift && isRunning(subscription)}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {LIMIT_KEYS.map((k) => (
              <Line key={k} label={LIMITS[k].label}>
                {(p) => <span className="num">{p.limits[k] ?? 'No limit'}</span>}
              </Line>
            ))}
            {FEATURE_KEYS.map((k) => (
              <Line key={k} label={FEATURES[k].label} help={FEATURES[k].help}>
                {(p) =>
                  p.features.includes(k) ? (
                    <Check size={16} aria-label="Included" role="img" />
                  ) : (
                    <Minus size={16} className="text-ink-3" aria-label="Not included" role="img" />
                  )
                }
              </Line>
            ))}
            <Line
              label="Everything else"
              help="Markets, charts, derivatives, options, sentiment and practice trading."
            >
              {() => <Check size={16} aria-label="Included" role="img" />}
            </Line>
          </tbody>
        </table>
      </div>
      <Preview />
    </Page>
  );
}

function Line({ label, help, children }: { label: string; help?: string; children(p: Plan): ReactNode }) {
  return (
    <tr className="border-b align-top">
      <th scope="row" className="py-2.5 pr-2 pl-(--gutter) text-left font-normal">
        {label}
        {help && <span className="block text-ink-3 text-xs max-sm:hidden">{help}</span>}
      </th>
      {PLAN_IDS.map((id) => (
        <td key={id} className="px-2 py-2.5 sm:px-4">
          {children(PLANS[id])}
        </td>
      ))}
    </tr>
  );
}

function PlanHead({
  plan,
  interval,
  current,
  open,
  canPay,
  subscribed,
}: {
  plan: Plan;
  interval: Interval;
  current: boolean;
  open: boolean;
  canPay: boolean;
  subscribed: boolean;
}) {
  const price = plan.price && (interval === 'year' ? plan.price.year / 12 : plan.price.month);
  return (
    <div className="flex flex-col items-start gap-1">
      <span className="flex flex-wrap items-center gap-2 font-semibold text-lg">
        {plan.name}
        {current && <Badge>Your plan</Badge>}
      </span>
      <span className="text-ink-2 max-sm:hidden">{plan.summary}</span>
      {!open && (
        <span className="mt-1.5 min-h-10">
          {plan.id === 'free' ? (
            <span className="wide font-semibold text-xl">$0</span>
          ) : price === null ? (
            <span className="text-ink-3">Price to be announced</span>
          ) : (
            <>
              <span className="wide num font-semibold text-xl">
                ${Number.isInteger(price) ? price : price.toFixed(2)}
              </span>
              <span className="text-ink-3"> a month{interval === 'year' && ', paid yearly'}</span>
            </>
          )}
        </span>
      )}
      {/* Changes to a running plan happen on the payment company's page, which works out what is owed. */}
      {!open && !current && !subscribed && plan.id !== 'free' && canPay && plan.price && (
        <ChooseButton plan={plan} interval={interval} />
      )}
    </div>
  );
}

function ChooseButton({ plan, interval }: { plan: Plan; interval: Interval }) {
  const [busy, setBusy] = useState(false);
  const user = useSession((s) => s.user);
  const navigate = useNavigate();
  const choose = async () => {
    if (!user) return navigate('/account/new?next=/plans');
    setBusy(true);
    try {
      const { url } = await server<{ url: string }>('POST', '/billing/checkout', { plan: plan.id, interval });
      location.assign(url);
    } catch (e) {
      setBusy(false);
      toast('Could not start the payment', { tone: 'error', detail: explain(e) });
    }
  };
  return (
    <Button variant="primary" busy={busy} onClick={() => void choose()} className="mt-1">
      Choose {plan.name}
    </Button>
  );
}

const TRIES = 8;
/** Back from paying, the payment company's message can arrive a moment after the person does. */
function useReturn() {
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const done = params.get('checkout') === 'done';
  useEffect(() => {
    if (!done) return;
    let left = TRIES;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      await refreshSession();
      const { plan } = useSession.getState().access;
      if (plan === 'free' && --left > 0) {
        timer = setTimeout(() => void look(), 1_500);
        return;
      }
      void client.invalidateQueries({ queryKey: ['billing'] });
      setParams({}, { replace: true });
      if (plan === 'free')
        toast('Your payment is being processed', { detail: 'Your plan changes as soon as it is confirmed.' });
      else toast(`Welcome to ${PLANS[plan].name}`);
    };
    void look();
    return () => clearTimeout(timer);
  }, [done, client, setParams]);
}

/** Shows the app with a plan's limits, for anyone deciding how to split the features. */
function Preview() {
  const preview = useSession((s) => s.preview);
  const open = useSession((s) => s.access.billingMode === 'open');
  const staff = useSession((s) => s.access.permissions.length > 0);
  if (!open && !staff) return null;
  return (
    <section className="mt-9 max-w-2xl">
      <h2 className="text-lg">Try the split</h2>
      <p className="mt-1 mb-3 text-ink-2 text-sm">
        See the app the way someone on a plan would. This changes what this tab shows until you reload it
        {DEMO ? '.' : ', and nothing on the server.'}
      </p>
      <Segmented
        label="Show the app with"
        value={preview ?? 'all'}
        onChange={(v) => previewPlan(v === 'all' ? null : (v as PlanId))}
        options={[
          { value: 'all', label: open ? 'Everything' : 'Your own plan' },
          ...PLAN_IDS.map((id) => ({ value: id, label: PLANS[id].name })),
        ]}
        className={clsx(preview && 'outline outline-1 outline-ink')}
      />
    </section>
  );
}
