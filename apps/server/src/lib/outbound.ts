import { lookup } from 'node:dns';
import { Agent, request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/** Everything that is not on the public internet. */
const reserved = new BlockList();
for (const range of [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
]) {
  const [net, bits] = range.split('/');
  reserved.addSubnet(net!, Number(bits), 'ipv4');
}
/** Only this block of IPv6 is public, and parts of it carry tunneled or documentation addresses. */
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
for (const [net, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  reserved.addSubnet(net, bits, 'ipv6');

export const isPublicAddress = (ip: string): boolean => {
  const v = isIP(ip);
  if (v === 4) return !reserved.check(ip, 'ipv4');
  return v === 6 && global6.check(ip, 'ipv6') && !reserved.check(ip, 'ipv6');
};

export class BlockedAddress extends Error {
  constructor(host: string) {
    super(`${host} is not a public address`);
    this.name = 'BlockedAddress';
  }
}

/** Checks the very addresses about to be connected to, so a name cannot point elsewhere between check and use. */
const publicOnly: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address)))
      return callback(new BlockedAddress(hostname), '', 0);
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

export interface PostOptions {
  headers: Record<string, string | number>;
  body: string | Buffer;
  timeoutMs?: number;
  /** For people who run their own server and want to reach their own network. */
  allowPrivate?: boolean;
}
export type Post = (url: string, o: PostOptions) => Promise<{ status: number }>;

/**
 * Sends to an address that a user chose. HTTPS only, public addresses only, no redirects, and the answer's
 * content is thrown away, so the server cannot be used to look around its own network.
 */
export const post: Post = (url, o) => {
  const u = new URL(url);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (u.protocol !== 'https:') return Promise.reject(new Error('Only https addresses are allowed'));
  if (!o.allowPrivate && isIP(host) && !isPublicAddress(host))
    return Promise.reject(new BlockedAddress(host));
  return new Promise((resolve, reject) => {
    const agent = new Agent({ keepAlive: false });
    const req = request(
      u,
      {
        method: 'POST',
        headers: { ...o.headers, 'content-length': Buffer.byteLength(o.body) },
        agent,
        signal: AbortSignal.timeout(o.timeoutMs ?? 8_000),
        ...(o.allowPrivate ? {} : { lookup: publicOnly }),
      },
      (res) => {
        resolve({ status: res.statusCode ?? 0 });
        res.destroy();
      },
    );
    req.on('error', (e) =>
      reject(
        e.name === 'AbortError' || e.name === 'TimeoutError'
          ? new Error(`${host} did not answer in time`)
          : e,
      ),
    );
    req.end(o.body);
  });
};
