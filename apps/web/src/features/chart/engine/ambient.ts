import { mixHex } from '../../../charts/ramp.ts';
import { token, useSettings } from '../../../lib/settings.ts';
import { slim } from './saved.ts';

/** What surrounds a chart and changes without anyone touching the chart: theme colors, font and time zone. */
export const fontFamily = () => getComputedStyle(document.body).fontFamily;

export function chartColors() {
  const c = (name: string) => token(`--${name}`);
  return {
    background: c('base'),
    text: c('ink-2'),
    grid: mixHex(c('base'), c('line'), 0.55),
    border: c('line'),
    up: c('up'),
    down: c('down'),
  };
}

export const chartZone = (utc = useSettings.getState().utc): string =>
  utc ? 'Etc/UTC' : Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The engine's own save file, reduced to what a person chose. */
export const savedLayout = (full: string): string =>
  slim(full, { theme: [...Object.values(chartColors()), fontFamily()], zone: chartZone() });
