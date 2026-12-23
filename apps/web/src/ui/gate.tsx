import { FEATURES, type FeatureKey, LIMITS, type LimitKey, planFor, planForLimit } from '@plumb/access';
import { clsx } from 'clsx';
import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { getAccess, useFeature } from '../lib/session.ts';
import { toast } from '../lib/toast.ts';
import { ButtonLink } from './button.tsx';

/**
 * Shows its children when the plan includes the feature and says what it is when it does not. Screens name
 * features, never plans, so moving a feature to another tier changes one table in `@plumb/access`.
 */
export function Gate({
  feature,
  children,
  className,
}: {
  feature: FeatureKey;
  children: ReactNode;
  className?: string;
}) {
  return useFeature(feature) ? children : <Locked feature={feature} className={className} />;
}

export function Locked({ feature, className }: { feature: FeatureKey; className?: string }) {
  const f = FEATURES[feature];
  return (
    <div className={clsx('flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <Lock size={18} className="text-ink-3" />
      <p className="mt-3 font-medium">{f.label}</p>
      <p className="mt-1 max-w-sm text-ink-2 text-sm">
        {f.help} Included in {planFor(feature).name}.
      </p>
      <ButtonLink to="/plans" size="sm" className="mt-4">
        Compare plans
      </ButtonLink>
    </div>
  );
}

/** Checks room for one more item and explains the limit when there is none. */
export function hasRoom(limit: LimitKey, count: number, navigate: (to: string) => void): boolean {
  const max = getAccess().limits[limit];
  if (max === null || count < max) return true;
  toast(`${LIMITS[limit].label}: your plan includes ${max}`, {
    detail: `${planForLimit(limit, count + 1).name} includes more.`,
    action: { label: 'Compare plans', run: () => navigate('/plans') },
  });
  return false;
}
