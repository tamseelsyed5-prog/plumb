import { fearGreedLabel, formatPercent, formatUsd } from '@plumb/core';
import { useFearGreed, useGlobal } from '../lib/market.ts';
import { Signed } from '../ui/figure.tsx';

/** The state of the whole market in one line, on every page. */
export function GlobalStrip() {
  const g = useGlobal().data?.data;
  const fg = useFearGreed().data?.data.at(-1)?.value;
  if (!g) return null;
  return (
    <dl className="num hidden min-w-0 gap-5 overflow-hidden whitespace-nowrap pr-1 text-xs lg:flex">
      <Item label="Market cap">
        {formatUsd(g.marketCap)} <Signed value={g.marketCapChange24h} />
      </Item>
      <Item label="Volume">{formatUsd(g.volume24h)}</Item>
      <Item label="BTC share">{formatPercent(g.btcDominance, { sign: false, digits: 1 })}</Item>
      {fg !== undefined && (
        <Item label="Fear & greed" className="max-xl:hidden">
          {Math.round(fg)} {fearGreedLabel(fg)}
        </Item>
      )}
    </dl>
  );
}

const Item = ({
  label,
  children,
  className = '',
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) => (
  <div className={`flex gap-1.5 ${className}`}>
    <dt className="text-ink-3">{label}</dt>
    <dd>{children}</dd>
  </div>
);
