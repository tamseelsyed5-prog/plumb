import type { Permission } from '@plumb/access';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router';
import { useCan, useSession } from '../../lib/session.ts';
import { ButtonLink } from '../../ui/button.tsx';
import { TabLinks } from '../../ui/controls.tsx';
import { Empty, Loading } from '../../ui/feedback.tsx';
import { Page } from '../../ui/page.tsx';

const TABS = [
  { to: '/admin', label: 'Overview', end: true },
  { to: '/admin/people', label: 'People' },
  { to: '/admin/features', label: 'Features' },
];

/** The server checks every request again. This only keeps people from pages that would stay empty. */
export function AdminPage({
  title,
  lead,
  needs,
  children,
}: {
  title: string;
  lead?: ReactNode;
  needs: Permission;
  children: ReactNode;
}) {
  const allowed = useCan(needs);
  const signedIn = useSession((s) => s.user !== null);
  const checking = useSession((s) => s.server === 'checking');
  const { pathname } = useLocation();
  if (!allowed && checking) return <Loading className="h-[60dvh]" />;
  if (!allowed)
    return (
      <Empty
        as="h1"
        title="This page is for administrators"
        className="min-h-[60dvh]"
        action={
          signedIn ? (
            <ButtonLink to="/account">Your account</ButtonLink>
          ) : (
            <ButtonLink variant="primary" to={`/account?next=${encodeURIComponent(pathname)}`}>
              Sign in
            </ButtonLink>
          )
        }
      >
        {signedIn
          ? 'Your account does not have the rights to open it.'
          : 'Sign in with an account that has access.'}
      </Empty>
    );
  return (
    <Page title={title} lead={lead} nav={<TabLinks label="Administration" links={TABS} />}>
      {children}
    </Page>
  );
}
