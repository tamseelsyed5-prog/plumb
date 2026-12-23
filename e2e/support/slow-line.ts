import { type AddressInfo, connect, createServer, type Socket } from 'node:net';

export interface Line {
  /** Bytes per second. */
  down: number;
  up: number;
  /** A round trip, in milliseconds. */
  latency: number;
}

const PACKET = 1_460;

/** Sends packets at a fixed rate and gives every connection its turn, as a real line does. */
function lane(rate: number, delay: number) {
  const waiting = new Map<Socket, Buffer[]>();
  let credit = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    credit = waiting.size ? Math.min(credit + ((now - last) / 1000) * rate, rate / 10) : 0;
    last = now;
    while (credit > 0 && waiting.size)
      for (const [to, chunks] of waiting) {
        const packet = chunks[0]!.subarray(0, PACKET);
        if (packet.length === chunks[0]!.length) chunks.shift();
        else chunks[0] = chunks[0]!.subarray(PACKET);
        if (!chunks.length) waiting.delete(to);
        credit -= packet.length;
        setTimeout(() => to.writable && to.write(packet), delay);
      }
  }, 4);
  return {
    send(to: Socket, chunk: Buffer) {
      const chunks = waiting.get(to);
      if (chunks) chunks.push(chunk);
      else waiting.set(to, [chunk]);
    },
    stop: () => clearInterval(timer),
  };
}

/**
 * A slow connection to a local server. The browser's own emulation leaves out workers, which is where this app does
 * its fetching.
 */
export async function slowLine(port: number, line: Line): Promise<{ port: number; close(): void }> {
  const down = lane(line.down, line.latency / 2);
  const up = lane(line.up, line.latency / 2);
  const open = new Set<Socket>();
  const server = createServer((client) => {
    const origin = connect(port, '127.0.0.1');
    for (const s of [client, origin]) {
      open.add(s);
      s.on('error', () => s.destroy());
      s.on('close', () => open.delete(s));
    }
    // Opening a connection takes one round trip.
    client.pause();
    setTimeout(() => client.resume(), line.latency);
    client.on('data', (chunk) => up.send(origin, chunk));
    origin.on('data', (chunk) => down.send(client, chunk));
    client.on('close', () => origin.destroy());
    origin.on('close', () => setTimeout(() => client.end(), 1_000));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    port: (server.address() as AddressInfo).port,
    close() {
      down.stop();
      up.stop();
      server.close();
      for (const s of open) s.destroy();
    },
  };
}
