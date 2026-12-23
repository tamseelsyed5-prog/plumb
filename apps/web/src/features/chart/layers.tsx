import type { FeatureKey, FlagKey } from '@plumb/access';
import { ChartNoAxesCombined, ChevronDown, Lock } from 'lucide-react';
import { type RefObject, useState } from 'react';
import { useNavigate } from 'react-router';
import { useAccess } from '../../lib/session.ts';
import { Button, IconButton } from '../../ui/button.tsx';
import { Menu, MenuBody, MenuCheck, MenuItem, MenuLabel, MenuLine, MenuTrigger } from '../../ui/overlay.tsx';
import type { Workspace } from './workspace.tsx';

interface Layer {
  /** What the engine knows it by, see the `engine` folder. Not imported from there, so this menu loads without it. */
  type: string;
  label: string;
  detail: string;
  feature?: FeatureKey;
  flag?: FlagKey;
}
const FUTURES: readonly Layer[] = [
  {
    type: 'plumb.liquidation-levels',
    label: 'Liquidation levels',
    detail: 'Prices where open positions would be closed, estimated',
    feature: 'chart.liquidation-levels',
  },
  {
    type: 'plumb.book-heatmap',
    label: 'Order book heatmap',
    detail: 'Resting orders, recorded from now on',
    feature: 'chart.book-heatmap',
    flag: 'book-heatmap',
  },
  { type: 'plumb.open-interest', label: 'Open interest', detail: 'Value of all open contracts' },
  { type: 'plumb.funding', label: 'Funding rate', detail: 'What longs pay shorts, or the reverse' },
  { type: 'plumb.liquidations', label: 'Liquidations', detail: 'Positions closed by force' },
  { type: 'plumb.long-short', label: 'Accounts long', detail: 'Share of accounts that are long' },
  { type: 'plumb.volume-delta', label: 'Volume delta', detail: 'Buying minus selling' },
];
const OWN: Layer = {
  type: 'plumb.desk',
  label: 'My orders and alerts',
  detail: 'Paper positions, orders and price alerts',
};

/** Puts futures data on the chart in one tap. The same items are in the engine's own list, among a hundred others. */
export function LayersMenu({
  workspace,
  compact,
}: {
  workspace: RefObject<Workspace | null>;
  compact?: boolean;
}) {
  const access = useAccess();
  const navigate = useNavigate();
  const [on, setOn] = useState<readonly string[]>([]);
  const read = () => setOn(workspace.current?.active.chart.presentNativeIndicators() ?? []);
  const toggle = (type: string) => {
    const cell = workspace.current?.active;
    if (!cell) return;
    const present = cell.chart.indicators().find((i) => i.nativeType === type);
    if (present) present.remove();
    else cell.addNative(type);
    read();
  };
  const row = (l: Layer) => {
    const text = (
      <span className="min-w-0 flex-1">
        <span className="block">{l.label}</span>
        <span className="block text-2xs text-ink-3">{l.detail}</span>
      </span>
    );
    if (l.feature && !access.features[l.feature])
      return (
        <MenuItem key={l.type} onSelect={() => void navigate('/plans')}>
          {text}
          <Lock size={14} aria-label="In a higher plan" />
        </MenuItem>
      );
    return (
      <MenuCheck key={l.type} checked={on.includes(l.type)} onChange={() => toggle(l.type)}>
        {text}
      </MenuCheck>
    );
  };
  return (
    <Menu onOpenChange={(open) => open && read()}>
      <MenuTrigger asChild>
        {compact ? (
          <IconButton label="Futures data">
            <ChartNoAxesCombined size={17} />
          </IconButton>
        ) : (
          <Button variant="ghost" size="sm" className="text-sm!">
            <ChartNoAxesCombined size={15} />
            <span className="max-xl:sr-only">Futures data</span>
            <ChevronDown size={13} />
          </Button>
        )}
      </MenuTrigger>
      <MenuBody className="w-72">
        <MenuLabel>Show on the chart</MenuLabel>
        {FUTURES.filter((l) => !l.flag || access.flags[l.flag]).map(row)}
        <MenuLine />
        {row(OWN)}
      </MenuBody>
    </Menu>
  );
}
