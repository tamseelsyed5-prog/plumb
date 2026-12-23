import { createTheme } from '@luxalgo/vela';
import { isLight, token } from '../../../lib/settings.ts';
import { chartColors, fontFamily } from './ambient.ts';

/** The app's design tokens in the chart engine's terms, so its menus and dialogs look like the rest of the app. */
export function chartTheme() {
  const c = (name: string) => token(`--${name}`);
  return createTheme({
    base: isLight() ? 'light' : 'dark',
    accent: c('ink'),
    font: fontFamily(),
    colors: chartColors(),
    tokens: {
      'radius-sm': '3px',
      'radius-md': '5px',
      'radius-lg': '8px',
      fg: c('ink'),
      'fg-muted': c('ink-2'),
      'fg-faint': c('ink-3'),
      'fg-bright': c('ink'),
      surface: c('base'),
      'surface-elev': c('s1'),
      'surface-overlay': c('s1'),
      'surface-sunken': c('s2'),
      border: c('line'),
      'border-strong': c('line-strong'),
      'border-soft': c('line'),
      'border-faint': c('line'),
      hover: c('s2'),
      active: c('s3'),
      'hover-strong': c('s3'),
      focus: c('focus'),
      scroll: c('line-strong'),
      'selected-bg': c('ink'),
      'selected-fg': c('base'),
      'fg-on-fill': c('base'),
      highlight: c('warn'),
      danger: c('down'),
      shadow: c('float'),
      'shadow-dialog': c('float'),
      backdrop: c('scrim'),
      'font-size-sm': '11px',
      'font-size-md': '13px',
      'font-size-lg': '14px',
    },
  });
}
