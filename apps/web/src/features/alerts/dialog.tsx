import {
  ALERT_CONDITIONS,
  ALERT_METRICS,
  type AlertCondition,
  type AlertMetric,
  type AlertRule,
  type AssetProfile,
  DAY,
  describeAlert,
  formatMetric,
  HOUR,
  isAboutFutures,
  MINUTE,
} from '@plumb/core';
import { Lock } from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  hasNoReading,
  metricText,
  parseMetric,
  readMetric,
  refreshMetric,
  saveAlert,
} from '../../lib/alerts.ts';
import { newId, useDocs } from '../../lib/library.ts';
import { useDerivatives, useUniverse } from '../../lib/market.ts';
import { askToNotify, useNotifications } from '../../lib/notify.ts';
import { useFeature, useFlag, useSession } from '../../lib/session.ts';
import { useTick } from '../../lib/ticks.ts';
import { toast } from '../../lib/toast.ts';
import { Button } from '../../ui/button.tsx';
import { Field, Input, Segmented, Select } from '../../ui/controls.tsx';
import { hasRoom } from '../../ui/gate.tsx';
import { Dialog } from '../../ui/overlay.tsx';

const LEVELS = {
  usd: { label: 'Level, US dollars', example: '50M', error: 'Enter a number above zero' },
  percent: { label: 'Level, percent', example: '5', error: 'Enter a number' },
  funding: { label: 'Level, percent', example: '0.05', error: 'Enter a number' },
  index: { label: 'Level, 0 to 100', example: '30', error: 'Enter a number between 0 and 100' },
};
const COOLDOWNS = [
  { value: String(5 * MINUTE), label: '5 minutes' },
  { value: String(HOUR), label: '1 hour' },
  { value: String(4 * HOUR), label: '4 hours' },
  { value: String(DAY), label: '1 day' },
];

export function AlertDialog({
  open,
  onOpenChange,
  base,
  rule,
  price,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Starts on this asset. */
  base?: string;
  /** Edits this alert instead of making a new one. */
  rule?: AlertRule;
  /** Starts at this level, e.g. one picked on the chart. */
  price?: number;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={rule ? 'Edit alert' : 'New alert'}>
      <AlertForm
        key={`${rule?.id}${base}${price}`}
        base={rule?.base ?? base ?? 'BTC'}
        rule={rule}
        price={price}
        done={() => onOpenChange(false)}
      />
    </Dialog>
  );
}

/** More than a thousand, so they are only drawn again when the list has changed. */
const Suggestions = memo(({ assets }: { assets: readonly AssetProfile[] }) => (
  <datalist id="alert-assets">
    {assets.map((a) => (
      <option key={a.base} value={a.base}>
        {a.name}
      </option>
    ))}
  </datalist>
));

const NONE: readonly AssetProfile[] = [];

function AlertForm({
  base: initial,
  rule,
  price,
  done,
}: {
  base: string;
  rule?: AlertRule;
  price?: number;
  done(): void;
}) {
  const [base, setBase] = useState(initial);
  const [metric, setMetric] = useState<AlertMetric>(rule?.metric ?? 'price');
  const [condition, setCondition] = useState<AlertCondition>(rule?.condition ?? 'crosses');
  const [text, setText] = useState(
    rule ? metricText(rule.metric, rule.value) : price ? metricText('price', price) : '',
  );
  const [repeat, setRepeat] = useState(rule?.repeat ?? 'once');
  const [cooldown, setCooldown] = useState(String(rule?.cooldownMs ?? HOUR));
  const [note, setNote] = useState(rule?.note ?? '');
  const [webhook, setWebhook] = useState(rule?.webhookUrl ?? '');
  const universe = useUniverse().data?.data ?? NONE;
  const existing = useDocs('alert');
  const navigate = useNavigate();
  const derivedAllowed = useFeature('alerts.derivatives');
  const webhookAllowed = useFeature('alerts.webhook');
  const webhooksOn = useFlag('webhooks');
  const signedIn = useSession((s) => s.user !== null);
  const permission = useNotifications((s) => s.permission);

  // Keeps the current reading fresh while the form is open.
  useTick(base);
  useDerivatives();
  const [, reread] = useState(0);
  useEffect(() => {
    void refreshMetric(base, metric).then(() => reread((n) => n + 1));
  }, [metric, base]);
  const now = readMetric(base, metric);
  const known = useMemo(() => new Set(universe.map((a) => a.base)), [universe]);

  const value = parseMetric(metric, text);
  const { unit, hint } = ALERT_METRICS[metric];
  const level = LEVELS[unit];
  const unknown = known.size > 0 && !known.has(base);
  const unread = !unknown && hasNoReading(base, metric);
  const webhookError =
    webhook && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(webhook)
      ? 'Use a full address that starts with https://'
      : null;
  const usable = value !== null && !unknown && !unread && !webhookError;

  const submit = () => {
    if (!usable) return;
    if (!rule && !hasRoom('alerts', existing.filter((d) => d.data.enabled).length, navigate)) return;
    const at = Date.now();
    const next: AlertRule = {
      id: rule?.id ?? newId(),
      base,
      metric,
      condition,
      value,
      repeat,
      cooldownMs: Number(cooldown),
      enabled: true,
      note: note.trim() || undefined,
      webhookUrl: webhook.trim() || undefined,
      createdAt: rule?.createdAt ?? at,
      expiresAt: null,
      updatedAt: at,
    };
    saveAlert(next);
    done();
    toast(rule ? 'Alert saved' : `Alert set: ${describeAlert(next)}`, {
      detail: signedIn ? undefined : 'It is checked while the app is open.',
      ...(permission === 'default'
        ? { action: { label: 'Allow notifications', run: () => void askToNotify() } }
        : {}),
    });
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="grid grid-cols-[7rem_1fr] gap-3">
        <Field label="Asset" error={unknown ? 'Not listed' : null}>
          {(p) => (
            <>
              <Input
                {...p}
                list="alert-assets"
                value={base}
                autoComplete="off"
                autoCapitalize="characters"
                onChange={(e) => setBase(e.target.value.toUpperCase().trim())}
              />
              <Suggestions assets={universe} />
            </>
          )}
        </Field>
        <Field
          label="Figure"
          hint={hint}
          error={unread ? `No reading for ${base}, so this alert would never fire` : null}
        >
          {(p) => (
            <Select
              {...p}
              className="w-full"
              value={metric}
              onChange={(e) => {
                setMetric(e.target.value as AlertMetric);
                setText('');
              }}
            >
              {(Object.keys(ALERT_METRICS) as AlertMetric[]).map((m) => {
                const locked = isAboutFutures(m) && !derivedAllowed;
                return (
                  <option key={m} value={m} disabled={locked}>
                    {ALERT_METRICS[m].label}
                    {locked ? ' (not in your plan)' : ''}
                  </option>
                );
              })}
            </Select>
          )}
        </Field>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3">
        <Field label="When it">
          {(p) => (
            <Select
              {...p}
              className="w-full"
              value={condition}
              onChange={(e) => setCondition(e.target.value as AlertCondition)}
            >
              {(Object.keys(ALERT_CONDITIONS) as AlertCondition[]).map((c) => (
                <option key={c} value={c}>
                  {ALERT_CONDITIONS[c]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          label={level.label}
          error={text && value === null ? level.error : null}
          hint={
            now !== null && (
              <button
                type="button"
                className="num underline-offset-2 hoverable:hover:underline"
                onClick={() => setText(metricText(metric, now))}
              >
                Now {formatMetric(metric, now)}
              </button>
            )
          }
        >
          {(p) => (
            <Input
              {...p}
              className="num"
              inputMode="text"
              autoComplete="off"
              placeholder={metric === 'price' ? '45,000' : level.example}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          )}
        </Field>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Segmented
          label="How often"
          value={repeat}
          onChange={setRepeat}
          options={[
            { value: 'once', label: 'Once' },
            { value: 'every', label: 'Every time' },
          ]}
        />
        {repeat === 'every' && (
          <span className="flex items-center gap-2 text-ink-2 text-sm">
            at most every
            <Select
              compact
              aria-label="At most every"
              value={cooldown}
              onChange={(e) => setCooldown(e.target.value)}
            >
              {COOLDOWNS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          </span>
        )}
      </div>
      <Field label="Note (optional)">
        {(p) => (
          <Input
            {...p}
            maxLength={120}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Why this level matters"
          />
        )}
      </Field>
      {signedIn &&
        webhooksOn &&
        (webhookAllowed ? (
          <Field
            label="Webhook (optional)"
            error={webhookError}
            hint="Receives a JSON POST when the alert fires."
          >
            {(p) => (
              <Input
                {...p}
                type="url"
                inputMode="url"
                value={webhook}
                onChange={(e) => setWebhook(e.target.value)}
                placeholder="https://"
              />
            )}
          </Field>
        ) : (
          <p className="flex items-center gap-2 text-ink-3 text-sm">
            <Lock size={14} />
            Webhooks are not in your plan.
          </p>
        ))}
      <Button type="submit" variant="primary" size="lg" disabled={!usable}>
        {rule ? 'Save changes' : 'Set alert'}
      </Button>
    </form>
  );
}
