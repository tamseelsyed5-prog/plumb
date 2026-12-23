import {
  createBrowserRouter,
  createMemoryRouter,
  isRouteErrorResponse,
  type RouteObject,
  useRouteError,
} from 'react-router';
import { DEMO } from '../config.ts';
import { Button, ButtonLink } from '../ui/button.tsx';
import { Empty } from '../ui/feedback.tsx';
import { Shell } from './shell.tsx';

/** Every page and its address. The build reads this list as well, see `pageFiles` in vite/plugins.ts. */
const PAGES: Record<string, () => Promise<{ default: React.ComponentType }>> = {
  '/': () => import('../features/markets/markets.tsx'),
  '/asset/:base': () => import('../features/asset/asset.tsx'),
  '/chart/:base?': () => import('../features/chart/chart.tsx'),
  '/derivatives': () => import('../features/derivatives/overview.tsx'),
  '/derivatives/funding': () => import('../features/derivatives/funding.tsx'),
  '/derivatives/open-interest': () => import('../features/derivatives/open-interest.tsx'),
  '/derivatives/liquidations': () => import('../features/derivatives/liquidations.tsx'),
  '/derivatives/long-short': () => import('../features/derivatives/long-short.tsx'),
  '/derivatives/options': () => import('../features/derivatives/options.tsx'),
  '/sentiment': () => import('../features/sentiment/sentiment.tsx'),
  '/portfolio': () => import('../features/portfolio/portfolio.tsx'),
  '/portfolio/practice': () => import('../features/portfolio/practice.tsx'),
  '/settings': () => import('../features/settings/settings.tsx'),
  '/pulse': () => import('../features/pulse/pulse.tsx'),
  '/alerts': () => import('../features/alerts/alerts.tsx'),
  '/account/:step?': () => import('../features/account/account.tsx'),
  '/plans': () => import('../features/plans/plans.tsx'),
  '/admin': () => import('../features/admin/overview.tsx'),
  '/admin/people': () => import('../features/admin/people.tsx'),
  '/admin/features': () => import('../features/admin/features.tsx'),
};

// The router loads a page's code before it goes there, so the old page stays in view until the new one can be drawn.
const pages = Object.entries(PAGES).map(
  ([path, load]): RouteObject => ({ path, lazy: async () => ({ Component: (await load()).default }) }),
);

const routes: RouteObject[] = [
  {
    element: <Shell />,
    errorElement: (
      <Shell>
        <RouteError />
      </Shell>
    ),
    // Errors inside a page keep the navigation around them.
    children: [{ errorElement: <RouteError />, children: [...pages, { path: '*', element: <NotFound /> }] }],
  },
];

function NotFound() {
  return (
    <Empty
      as="h1"
      title="There is nothing at this address"
      className="min-h-[60dvh]"
      action={<ButtonLink to="/">Go to Markets</ButtonLink>}
    >
      The link may be old, or the asset may no longer be listed.
    </Empty>
  );
}

function RouteError() {
  const e = useRouteError();
  if (isRouteErrorResponse(e) && e.status === 404) return <NotFound />;
  const missing =
    e instanceof Error && /dynamically imported|Importing a module|module script/i.test(e.message);
  // After an update, the page's old code may be gone from the server.
  const stale = missing && navigator.onLine;
  if (!missing) console.error(e);
  return (
    <Empty
      as="h1"
      title={
        stale
          ? 'A new version is ready'
          : missing
            ? 'This page needs a connection the first time'
            : 'This page ran into a problem'
      }
      className="min-h-[60dvh]"
      action={
        <Button variant="primary" onClick={() => location.reload()}>
          Reload
        </Button>
      }
    >
      {stale
        ? 'Reload to use it. Nothing you saved is affected.'
        : missing
          ? 'Once it has been opened, it also works offline.'
          : 'Your watchlists, portfolio and alerts are safe. Reloading usually fixes it.'}
    </Empty>
  );
}

// An embedded demo has no address of its own to change.
export const router = DEMO ? createMemoryRouter(routes) : createBrowserRouter(routes);
