import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

/**
 * Eine Attrappe der Docker-Engine auf einem eigenen Socket. `DOCKER_SOCKET`
 * zeigt darauf, für diesen Prozess und für `bin/strix-ctl.mjs` als Kindprozess.
 */
export interface FakeDocker {
  socket: string;
  /** Jede Anfrage als `POST /containers/x/start`, ohne Parameter. */
  calls: string[];
  bodies: Record<string, unknown>[];
  close: () => Promise<void>;
}

export type FakeAnswer = { status?: number; json?: unknown; raw?: Buffer[] };

let count = 0;

export async function fakeDocker(answer: (call: string, body: Record<string, unknown>, query: URLSearchParams) => FakeAnswer): Promise<FakeDocker> {
  const name = `strix-fake-docker-${process.pid}-${++count}`;
  const socket = process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(os.tmpdir(), `${name}.sock`);
  const calls: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>) : {};
      const call = `${req.method} ${(req.url ?? '').split('?')[0]}`;
      calls.push(call);
      bodies.push(body);
      const { status = 200, json, raw } = answer(call, body, new URL(req.url ?? '/', 'http://docker').searchParams);
      res.statusCode = status;
      for (const chunk of raw ?? []) res.write(chunk);
      res.end(json === undefined ? undefined : JSON.stringify(json));
    });
  });
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  const before = process.env.DOCKER_SOCKET;
  process.env.DOCKER_SOCKET = socket;
  return {
    socket,
    calls,
    bodies,
    close: async () => {
      if (before === undefined) delete process.env.DOCKER_SOCKET;
      else process.env.DOCKER_SOCKET = before;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      if (process.platform !== 'win32') fs.rmSync(socket, { force: true });
    },
  };
}

/** Ein Rahmen, wie die Engine ihn ohne TTY schickt: 1 ist stdout, 2 stderr. */
export function frame(channel: 1 | 2, text: string): Buffer {
  const content = Buffer.from(text, 'utf8');
  const head = Buffer.alloc(8);
  head[0] = channel;
  head.writeUInt32BE(content.length, 4);
  return Buffer.concat([head, content]);
}
