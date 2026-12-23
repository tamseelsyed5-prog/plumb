import './styles/index.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { router } from './app/routes.tsx';
import { DEMO } from './config.ts';
import { startAlerts } from './lib/alerts.ts';
import { queryClient, startQueries } from './lib/market.ts';
import { setNavigate } from './lib/navigate.ts';
import { startPaper } from './lib/paper.ts';
import { startPulse } from './lib/pulse.ts';
import { startPush } from './lib/push.ts';
import { startApp } from './lib/pwa.ts';
import { startSession } from './lib/session.ts';
import { startTheme } from './lib/settings.ts';
import { startSync } from './lib/sync.ts';
import { startTicks } from './lib/ticks.ts';
import { TipProvider } from './ui/overlay.tsx';
import { Toaster } from './ui/toaster.tsx';

setNavigate((to) => void router.navigate(to));
if (DEMO) void import('./lib/example.ts').then((m) => m.fillDemo());
startTheme();
startQueries();
startTicks();
startSync();
startAlerts();
startPaper();
startPush();
startSession();
startApp();
// Reads three streams, so it waits until the first page has what it needs.
setTimeout(startPulse, 4_000);

function draw(): void {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <TipProvider>
          <RouterProvider router={router} />
          <Toaster />
        </TipProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
}
// The frame in index.html stays until the first page's code is here, so that everything appears together.
if (router.state.initialized) draw();
else {
  const off = router.subscribe((s) => {
    if (!s.initialized) return;
    off();
    draw();
  });
}
