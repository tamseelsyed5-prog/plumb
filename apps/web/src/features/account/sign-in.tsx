import { type FormEvent, type ReactNode, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  askForReset,
  inWords,
  resetPassword,
  safeNext,
  sendConfirmation,
  signIn,
  signInWith,
  signUp,
} from '../../lib/account.ts';
import { refreshSession, useSession } from '../../lib/session.ts';
import { toast } from '../../lib/toast.ts';
import { Button } from '../../ui/button.tsx';
import { Field, Input } from '../../ui/controls.tsx';
import { Page } from '../../ui/page.tsx';

const STEPS = { new: SignUp, forgot: Forgot, reset: Reset };

/** Everything that happens before someone is signed in. */
export function SignedOut() {
  const { step } = useParams();
  const Step = STEPS[step as keyof typeof STEPS] ?? SignIn;
  return <Step />;
}

const LEAD =
  'An account keeps your lists, portfolios and alerts on every device, and watches the alerts while the app is closed. Everything else works without one.';

/** One column of fields with a button, and one place for what went wrong. */
function Form({
  title,
  lead = LEAD,
  action,
  onSubmit,
  children,
  before,
  after,
  problem: given = null,
}: {
  title: string;
  lead?: ReactNode;
  action: string;
  onSubmit(values: Record<string, string>): Promise<unknown>;
  children: ReactNode;
  before?: ReactNode;
  after?: ReactNode;
  problem?: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(given);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true);
    setProblem(null);
    try {
      await onSubmit(values);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'That did not work.');
    }
    setBusy(false);
  };
  return (
    <Page title={title} lead={lead} narrow>
      <div className="mt-7 grid max-w-sm gap-5">
        {before}
        <form onSubmit={submit} className="grid gap-4">
          {children}
          {problem && (
            <p role="alert" className="text-down text-sm">
              {problem}
            </p>
          )}
          <Button type="submit" variant="primary" size="lg" busy={busy}>
            {action}
          </Button>
        </form>
        {after && <div className="grid justify-items-start gap-2 text-ink-2 text-sm">{after}</div>}
      </div>
    </Page>
  );
}

const Email = ({ value }: { value?: string }) => (
  <Field label="Email">
    {(p) => (
      <Input
        {...p}
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        required
        defaultValue={value}
      />
    )}
  </Field>
);

function Password({
  label = 'Password',
  name = 'password',
  isNew,
}: {
  label?: string;
  name?: string;
  isNew?: boolean;
}) {
  const [shown, setShown] = useState(false);
  return (
    <Field label={label} hint={isNew ? 'At least 8 characters. A few unrelated words work well.' : undefined}>
      {(p) => (
        <span className="relative block">
          <Input
            {...p}
            type={shown ? 'text' : 'password'}
            name={name}
            autoComplete={isNew ? 'new-password' : 'current-password'}
            minLength={isNew ? 8 : undefined}
            maxLength={128}
            required
            className="pr-14"
          />
          <button
            type="button"
            className="absolute inset-y-0 right-0 px-3 text-ink-2 text-xs"
            aria-label={shown ? 'Hide the password' : 'Show the password'}
            onClick={() => setShown(!shown)}
          >
            {shown ? 'Hide' : 'Show'}
          </button>
        </span>
      )}
    </Field>
  );
}

export { Password as PasswordField };

const Turn = ({ to, children }: { to: string; children: ReactNode }) => {
  const [params] = useSearchParams();
  const next = params.get('next');
  return (
    <Link
      to={next ? `${to}?next=${encodeURIComponent(next)}` : to}
      className="text-ink underline decoration-line-strong underline-offset-3 hoverable:hover:decoration-ink"
    >
      {children}
    </Link>
  );
};

const PROVIDER_NAMES: Record<string, string> = { google: 'Google', github: 'GitHub' };
export const providerName = (id: string): string => PROVIDER_NAMES[id] ?? id;

function Providers() {
  const providers = useSession((s) => s.providers);
  const [params] = useSearchParams();
  if (!providers.length) return null;
  const go = (id: string) =>
    signInWith(id, safeNext(params.get('next'))).catch((e: Error) =>
      toast('Could not start the sign-in', { tone: 'error', detail: e.message }),
    );
  return (
    <div className="grid gap-2">
      {providers.map((id) => (
        <Button key={id} size="lg" onClick={() => void go(id)}>
          Continue with {providerName(id)}
        </Button>
      ))}
      <p className="mt-2 text-center text-ink-3 text-sm">or with your email</p>
    </div>
  );
}

/** Runs when the server has accepted someone. */
function useArrive() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  return async () => {
    await refreshSession();
    navigate(safeNext(params.get('next')), { replace: true });
  };
}

function SignIn() {
  const [params] = useSearchParams();
  const signUpOpen = useSession((s) => s.signUp);
  const mail = useSession((s) => s.mail);
  const arrive = useArrive();
  // Links in emails and providers' pages report a failure this way.
  const error = params.get('error');
  return (
    <Form
      title="Sign in"
      action="Sign in"
      problem={error && inWords(error)}
      onSubmit={async (v) => {
        await signIn(v.email!, v.password!);
        await arrive();
      }}
      before={<Providers />}
      after={
        <>
          {mail && <Turn to="/account/forgot">Forgot your password?</Turn>}
          {signUpOpen && (
            <span>
              New here? <Turn to="/account/new">Create an account</Turn>
            </span>
          )}
        </>
      }
    >
      <Email />
      <Password />
    </Form>
  );
}

function SignUp() {
  const open = useSession((s) => s.signUp);
  const arrive = useArrive();
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  if (waitingFor) return <CheckMail email={waitingFor} />;
  if (!open)
    return (
      <Page title="Create an account" lead="This server does not take new accounts at the moment." narrow>
        <p className="mt-6 text-sm">
          <Turn to="/account">Sign in instead</Turn>
        </p>
      </Page>
    );
  return (
    <Form
      title="Create an account"
      action="Create account"
      onSubmit={async (v) => {
        const { needsMail } = await signUp(v.name!.trim(), v.email!, v.password!);
        if (needsMail) setWaitingFor(v.email!);
        else await arrive();
      }}
      before={<Providers />}
      after={
        <span>
          Already have one? <Turn to="/account">Sign in</Turn>
        </span>
      }
    >
      <Field label="Name">
        {(p) => <Input {...p} name="name" autoComplete="name" required maxLength={80} />}
      </Field>
      <Email />
      <Password isNew />
    </Form>
  );
}

function CheckMail({ email }: { email: string }) {
  const [sent, setSent] = useState(false);
  return (
    <Page
      title="Check your email"
      lead={
        <>
          We sent a link to <span className="font-medium text-ink">{email}</span>. Open it to finish. It works
          for one hour.
        </>
      }
      narrow
    >
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button
          disabled={sent}
          onClick={() =>
            sendConfirmation(email)
              .then(() => setSent(true))
              .catch((e: Error) => toast('Could not send it', { tone: 'error', detail: e.message }))
          }
        >
          {sent ? 'Sent again' : 'Send it again'}
        </Button>
        <span className="text-ink-2 text-sm">Nothing there? Look in the spam folder.</span>
      </div>
    </Page>
  );
}

function Forgot() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  if (sentTo)
    return (
      <Page
        title="Check your email"
        lead={
          <>
            If there is an account for <span className="font-medium text-ink">{sentTo}</span>, a link to
            choose a new password is on its way. It works for one hour.
          </>
        }
        narrow
      >
        <p className="mt-6 text-sm">
          <Turn to="/account">Back to sign in</Turn>
        </p>
      </Page>
    );
  return (
    <Form
      title="Reset your password"
      lead="We send a link to your address. Open it to choose a new password."
      action="Send the link"
      onSubmit={async (v) => {
        await askForReset(v.email!);
        setSentTo(v.email!);
      }}
      after={<Turn to="/account">Back to sign in</Turn>}
    >
      <Email />
    </Form>
  );
}

function Reset() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token');
  if (!token)
    return (
      <Page title="This link no longer works" lead="Links work once, for one hour. Ask for a new one." narrow>
        <p className="mt-6 text-sm">
          <Turn to="/account/forgot">Send a new link</Turn>
        </p>
      </Page>
    );
  return (
    <Form
      title="Choose a new password"
      lead="Every device that is signed in to your account will have to sign in again."
      action="Save the new password"
      onSubmit={async (v) => {
        await resetPassword(token, v.password!);
        toast('Your new password is saved', { detail: 'Sign in with it now.' });
        navigate('/account', { replace: true });
      }}
    >
      <Password label="New password" isNew />
    </Form>
  );
}
