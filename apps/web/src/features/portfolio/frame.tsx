import type { ReactNode } from 'react';
import { useFlag } from '../../lib/session.ts';
import { TabLinks } from '../../ui/controls.tsx';
import { Page } from '../../ui/page.tsx';

export function PortfolioPage({
  children,
  ...page
}: {
  title: string;
  heading: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const practice = useFlag('paper-trading');
  return (
    <Page
      {...page}
      nav={
        practice && (
          <TabLinks
            label="Portfolio"
            links={[
              { to: '/portfolio', label: 'Holdings', end: true },
              { to: '/portfolio/practice', label: 'Practice trading' },
            ]}
          />
        )
      }
    >
      {children}
    </Page>
  );
}
