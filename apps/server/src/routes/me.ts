import { Hono } from 'hono';
import { providersOf } from '../auth.ts';
import { type AppEnv, viewer } from '../lib/http.ts';

/** Who is signed in and what they may do. The first thing the app asks for. */
export const me = new Hono<AppEnv>().get('/', async (c) => {
  const { env, pusher, mailer } = c.get('services');
  const { user, access } = await viewer(c);
  return c.json({
    user,
    access,
    pushKey: pusher.publicKey,
    providers: providersOf(env),
    signUp: env.SIGN_UP,
    mail: mailer.delivers,
  });
});
