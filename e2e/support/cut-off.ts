/** Loaded into the server under test. Requests to anywhere but this machine fail at once, as with no connection. */
const here = (url: string | URL) => ['localhost', '127.0.0.1'].includes(new URL(url).hostname);

const { fetch: request, WebSocket: Socket } = globalThis;

globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : input;
  if (!here(url)) throw new TypeError('fetch failed: the server under test has no internet');
  return request(input, init);
};

globalThis.WebSocket = class extends Socket {
  constructor(url: string | URL, protocols?: string | string[]) {
    // Nothing listens on port 9, so this fails the way an unreachable host does.
    super(here(url) ? url : 'ws://127.0.0.1:9', protocols);
  }
};
