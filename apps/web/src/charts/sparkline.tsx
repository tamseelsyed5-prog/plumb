import { memo } from 'react';

/** The shape of the last week. Decorative: the change column beside it carries the number. */
export const Sparkline = memo(function Sparkline({
  values,
  width = 96,
  height = 28,
  color,
}: {
  /** From 0 to 99, as `shapeOf` makes them. */
  values: readonly number[];
  width?: number;
  height?: number;
  color?: string;
}) {
  if (values.length < 2) return <span style={{ width, height }} className="inline-block" />;
  const [dx, dy] = [width / (values.length - 1), (height - 4) / 99];
  const d = values.map((v, i) => `${(i * dx).toFixed(1)} ${(height - 2 - v * dy).toFixed(1)}`).join('L');
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d={`M${d}`}
        fill="none"
        stroke={color ?? (values[values.length - 1]! >= values[0]! ? 'var(--up)' : 'var(--down)')}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </svg>
  );
});
