import type { AssetDerivatives } from '@plumb/core';
import { type ReactNode, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useDerivatives } from '../../lib/market.ts';
import { AssetPicker } from '../../ui/asset-picker.tsx';
import { Segmented, TabLinks } from '../../ui/controls.tsx';
import { Page } from '../../ui/page.tsx';
import { RANGES, type Range } from './figures.ts';

const TABS = [
  { to: '/derivatives', label: 'Overview', end: true },
  { to: '/derivatives/funding', label: 'Funding' },
  { to: '/derivatives/open-interest', label: 'Open interest' },
  { to: '/derivatives/liquidations', label: 'Liquidations' },
  { to: '/derivatives/long-short', label: 'Long/short' },
  { to: '/derivatives/options', label: 'Options' },
];

/** The asset under study. It lives in the address and stays the same from one tab to the next. */
export function useAsset(): {
  base: string;
  d: AssetDerivatives | undefined;
  /** No exchange has sent its figures yet. */
  waiting: boolean;
  setBase(base: string): void;
} {
  const [params, setParams] = useSearchParams();
  const base = params.get('asset')?.toUpperCase() || 'BTC';
  const { byBase } = useDerivatives();
  const setBase = useCallback(
    (next: string) =>
      setParams(
        (p) => {
          if (next === 'BTC') p.delete('asset');
          else p.set('asset', next);
          return p;
        },
        { replace: true, preventScrollReset: true },
      ),
    [setParams],
  );
  return { base, d: byBase.get(base), waiting: byBase.size === 0, setBase };
}

/** Assets that trade as perpetuals, largest open interest first. */
export function FuturesAssetPicker({ value, onChange }: { value: string; onChange(base: string): void }) {
  const { rows } = useDerivatives();
  // The order only matters when the list opens, so it need not follow every update.
  const count = rows.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above.
  const allow = useMemo(() => rows.map((r) => r.base), [count]);
  return <AssetPicker value={value} onChange={onChange} allow={allow} />;
}

export function DerivativesPage({
  title,
  heading,
  lead,
  actions,
  children,
}: {
  title: string;
  heading?: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const [params] = useSearchParams();
  const asset = params.get('asset');
  const links = useMemo(
    () => TABS.map((t) => (asset ? { ...t, to: `${t.to}?asset=${encodeURIComponent(asset)}` } : t)),
    [asset],
  );
  return (
    <Page
      title={title}
      heading={heading}
      lead={lead}
      actions={actions}
      nav={<TabLinks label="Derivatives" links={links} />}
    >
      {children}
    </Page>
  );
}

export function RangePicker({ value, onChange }: { value: Range; onChange(r: Range): void }) {
  return (
    <Segmented
      size="sm"
      label="Range"
      value={value}
      onChange={onChange}
      options={(Object.keys(RANGES) as Range[]).map((r) => ({
        value: r,
        label: RANGES[r].label,
        title: RANGES[r].words,
      }))}
    />
  );
}
