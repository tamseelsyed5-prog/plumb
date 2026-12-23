import {
  Activity,
  Bell,
  ChartCandlestick,
  Gauge,
  Layers,
  type LucideIcon,
  Settings,
  Table2,
  Wallet,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Other addresses that belong to this section. */
  also?: string;
}

export const NAV: readonly NavItem[] = [
  { to: '/', label: 'Markets', icon: Table2, also: '/asset' },
  { to: '/chart', label: 'Chart', icon: ChartCandlestick },
  { to: '/derivatives', label: 'Derivatives', icon: Layers },
  { to: '/sentiment', label: 'Sentiment', icon: Gauge },
  { to: '/portfolio', label: 'Portfolio', icon: Wallet },
  { to: '/alerts', label: 'Alerts', icon: Bell },
  { to: '/pulse', label: 'Pulse', icon: Activity },
];
export const SETTINGS: NavItem = { to: '/settings', label: 'Settings', icon: Settings };

/** The phone's tab bar has room for four and a way to the rest. */
export const TABS = NAV.filter((n) => ['/', '/chart', '/derivatives', '/portfolio'].includes(n.to));
export const MORE = [...NAV.filter((n) => !TABS.includes(n)), SETTINGS];

export const isActive = (item: NavItem, path: string): boolean =>
  item.to === '/'
    ? path === '/' || path.startsWith(item.also!)
    : path === item.to || path.startsWith(`${item.to}/`);
