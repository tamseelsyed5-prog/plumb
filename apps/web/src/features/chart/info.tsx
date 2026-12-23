import {
  buildRow,
  type DerivativesQuote,
  formatFunding,
  formatPercent,
  formatUsd,
  formatUsdPrice,
  fundingPer8h,
  type Instrument,
} from '@plumb/core';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useAssetTechnicals, useDerivatives, useUniverse } from '../../lib/market.ts';
import { VenueName } from '../../ui/asset.tsx';
import { ButtonLink } from '../../ui/button.tsx';
import { Skeleton } from '../../ui/feedback.tsx';
import { Signed } from '../../ui/figure.tsx';

const Row = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-3 border-b py-1.5 last:border-0">
    <dt className="text-ink-2">{label}</dt>
    <dd className="text-right font-medium">{children}</dd>
  </div>
);
const Head = ({ children }: { children: ReactNode }) => (
  <h3 className="mt-5 mb-1 text-sm first:mt-0">{children}</h3>
);
const rsiNote = (v: number) => (v >= 70 ? 'overbought' : v <= 30 ? 'oversold' : 'neutral');

/** What a trader wants to know about the asset without leaving the chart. */
export function InfoPanel({ market }: { market: Instrument }) {
  const { base } = market;
  const universe = useUniverse().data?.data;
  const profile = universe?.find((a) => a.base === base);
  const technicals = useAssetTechnicals(base);
  const d = useDerivatives().byBase.get(base);
  const row = profile && buildRow(profile, d, technicals);
  return (
    <div className="num h-full overflow-y-auto overscroll-contain px-3 py-3 text-sm">
      {d && (
        <>
          <Head>Perpetual futures</Head>
          <dl>
            <Row label="Open interest">{formatUsd(d.openInterest)}</Row>
            <Row label="24-hour volume">{formatUsd(d.volume24h)}</Row>
            <Row label="Average funding, 8 h">
              <Signed value={d.funding8h} format={formatFunding} />
            </Row>
          </dl>
          <Head>Funding by exchange</Head>
          <dl>
            {d.quotes
              .toSorted((a, b) => (b.openInterest || 0) - (a.openInterest || 0))
              .map((q) => (
                <Row key={q.venue} label={<VenueName venue={q.venue} />}>
                  <Funding q={q} />
                </Row>
              ))}
          </dl>
        </>
      )}
      <Head>Asset</Head>
      {!universe ? (
        <Skeleton className="h-24 w-full" />
      ) : profile && row ? (
        <dl>
          <Row label="Name">{profile.name}</Row>
          {profile.rank !== null && <Row label="Rank">#{profile.rank}</Row>}
          {profile.marketCap !== null && <Row label="Market cap">{formatUsd(profile.marketCap)}</Row>}
          {profile.fullyDilutedValue !== null && (
            <Row label="Fully diluted">{formatUsd(profile.fullyDilutedValue)}</Row>
          )}
          <Row label="7 days">
            <Signed value={row.change7d} />
          </Row>
          <Row label="30 days">
            <Signed value={row.change30d} />
          </Row>
          {profile.allTimeHigh !== null && (
            <Row label="All-time high">{formatUsdPrice(profile.allTimeHigh)}</Row>
          )}
        </dl>
      ) : (
        <p className="py-2 text-ink-2">Only its exchange price is known.</p>
      )}
      {technicals && (
        <>
          <Head>Momentum</Head>
          <dl>
            {(
              [
                ['RSI, 1 hour', technicals.rsi1h],
                ['RSI, 4 hours', technicals.rsi4h],
                ['RSI, 1 day', technicals.rsi1d],
              ] as const
            ).map(
              ([label, v]) =>
                v !== null && (
                  <Row key={label} label={label}>
                    {Math.round(v)} <span className="font-normal text-ink-3">{rsiNote(v)}</span>
                  </Row>
                ),
            )}
            {technicals.volatility30d !== null && (
              <Row label="Volatility, 30 days">
                {formatPercent(technicals.volatility30d, { sign: false, digits: 0 })}
              </Row>
            )}
          </dl>
        </>
      )}
      <div className="mt-4 flex gap-2">
        <ButtonLink size="sm" to={`/asset/${base}`}>
          Asset page
        </ButtonLink>
        {d && (
          <ButtonLink size="sm" to={`/derivatives/open-interest?asset=${base}`}>
            Derivatives
          </ButtonLink>
        )}
      </div>
    </div>
  );
}

const Funding = ({ q }: { q: DerivativesQuote }) => (
  <Link to="/derivatives/funding" className="hoverable:hover:underline">
    <Signed value={fundingPer8h(q.fundingRate, q.fundingIntervalHours)} format={formatFunding} />
  </Link>
);
