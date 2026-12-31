import { afterEach, describe, expect, it } from 'vitest';
import { recoverReplacement, replaceContainer } from '@/lib/docker/replace.mjs';
import { fakeDocker, type FakeAnswer, type FakeDocker } from '../helpers/fake-docker';

/**
 * Der Tausch eines Containers gegen eine Engine, die sich merkt, welche Container
 * es gibt. An jeder Stelle, an der ein Aufruf scheitern oder der Prozess sterben
 * kann, muss danach einer davon laufen: das ist der Weg jeder Installation beim Update.
 */

const NAME = 'strix-haproxy';
const PARKED = `${NAME}-strix-alt`;

interface Box {
  id: string;
  name: string;
  image: string;
  running: boolean;
}

let docker: FakeDocker | null = null;
let boxes: Box[] = [];
/** Ein Aufruf, der scheitert, höchstens `times` Mal. */
let broken: { call: RegExp; times: number } | null = null;
/** Wird vor jeder Änderung gerufen, für den Tod des Prozesses mitten im Tausch. */
let onChange: (step: string) => void = () => undefined;
/** Der neue Container startet und bricht gleich wieder ab. */
let freshDies = false;

const find = (ref: string) => boxes.find((box) => box.id === ref || box.name === ref);
const running = () => boxes.filter((box) => box.running).map((box) => `${box.name} ${box.image}`);

function engine(call: string, body: Record<string, unknown>, query: URLSearchParams): FakeAnswer {
  if (broken && broken.times > 0 && broken.call.test(call)) {
    broken.times -= 1;
    return { status: 500, json: { message: 'die Engine streikt' } };
  }
  if (call === 'GET /containers/json') return { json: [] };
  const image = /^GET \/images\/(.+)\/json$/.exec(call);
  if (image) return { json: { Id: 'sha256:x', Config: {} } };
  if (call === 'POST /containers/create') {
    const name = query.get('name')!;
    if (find(name)) return { status: 409, json: { message: `${name} gibt es schon` } };
    onChange('create');
    boxes.push({ id: 'neu', name, image: String(body.Image), running: false });
    return { json: { Id: 'neu' } };
  }
  const match = /^(\S+) \/containers\/([^/]+)(?:\/(\w+))?$/.exec(call)!;
  const [, method, ref, action] = match;
  const box = find(ref);
  if (!box) return { status: 404, json: { message: `No such container: ${ref}` } };
  if (method === 'DELETE') {
    onChange('remove');
    boxes = boxes.filter((entry) => entry !== box);
    return {};
  }
  switch (action) {
    case 'json':
      return {
        json: {
          Id: box.id,
          Name: `/${box.name}`,
          Image: `sha256:${box.image}`,
          Config: { Image: box.image },
          HostConfig: { NetworkMode: 'host' },
          State: { Running: box.running, Restarting: false, Status: box.running ? 'running' : 'exited', ExitCode: 1, ...(box.running ? { Health: { Status: 'healthy' } } : {}) },
        },
      };
    case 'rename': {
      const name = query.get('name')!;
      if (find(name)) return { status: 409, json: { message: `${name} gibt es schon` } };
      onChange('rename');
      box.name = name;
      return {};
    }
    case 'stop':
      onChange('stop');
      box.running = false;
      return {};
    case 'start':
      onChange('start');
      box.running = !(freshDies && box.id === 'neu');
      return {};
    case 'logs':
      return { raw: [] };
    default:
      return { json: {} };
  }
}

async function setUp(): Promise<void> {
  boxes = [{ id: 'alt', name: NAME, image: 'haproxy:3.4.8', running: true }];
  broken = null;
  freshDies = false;
  onChange = () => undefined;
  docker = await fakeDocker(engine);
}

afterEach(async () => {
  await docker?.close();
  docker = null;
});

describe('replaceContainer', { timeout: 30_000 }, () => {
  it('tauscht, und der alte läuft, bis der neue fertig angelegt ist', async () => {
    await setUp();
    const steps: string[] = [];
    onChange = (step) => steps.push(`${step} ${running().length}`);
    expect(await replaceContainer(NAME, 'haproxy:3.4.9')).toEqual({ ok: true });
    expect(boxes).toEqual([{ id: 'neu', name: NAME, image: 'haproxy:3.4.9', running: true }]);
    // Zwischen `stop` und `start` läuft keiner, und nur dort.
    expect(steps).toEqual(['rename 1', 'create 1', 'stop 1', 'start 0', 'remove 1']);
  });

  it.each([
    ['Umbenennen', /\/rename$/],
    ['Anlegen', /\/create$/],
    ['Anhalten', /\/stop$/],
    ['Starten', /\/start$/],
  ])('scheitert das %s, läuft der bisherige unter seinem Namen', async (_label, call) => {
    await setUp();
    broken = { call, times: 1 };
    expect(await replaceContainer(NAME, 'haproxy:3.4.9')).toMatchObject({ ok: false, error: 'die Engine streikt', restored: true });
    expect(boxes).toEqual([{ id: 'alt', name: NAME, image: 'haproxy:3.4.8', running: true }]);
  });

  it('steht der neue nicht, kommt der bisherige zurück, auch wenn das nicht auf Anhieb gelingt', async () => {
    await setUp();
    freshDies = true;
    onChange = (step) => {
      if (step === 'start' && !broken) broken = { call: /\/containers\/alt\/start$/, times: 1 };
    };
    expect(await replaceContainer(NAME, 'haproxy:3.4.9')).toMatchObject({ ok: false, restored: true });
    expect(boxes).toEqual([{ id: 'alt', name: NAME, image: 'haproxy:3.4.8', running: true }]);
  });

  it('beginnt nach einem abgebrochenen Tausch nicht damit, den einzigen laufenden zu entfernen', async () => {
    await setUp();
    boxes = [
      { id: 'alt', name: PARKED, image: 'haproxy:3.4.8', running: true },
      { id: 'halb', name: NAME, image: 'haproxy:3.4.9', running: false },
    ];
    broken = { call: /\/create$/, times: 1 };
    await replaceContainer(NAME, 'haproxy:3.4.9');
    expect(boxes).toEqual([{ id: 'alt', name: NAME, image: 'haproxy:3.4.8', running: true }]);
  });
});

describe('recoverReplacement', { timeout: 60_000 }, () => {
  /** Den Tausch bis vor `step` laufen lassen, dann ist der Prozess tot: der Stand der Engine bleibt, wie er ist. */
  async function dieBefore(step: string): Promise<void> {
    await setUp();
    let frozen: Box[] | null = null;
    onChange = (next) => {
      if (next === step) frozen ??= boxes.map((box) => ({ ...box }));
    };
    await replaceContainer(NAME, 'haproxy:3.4.9');
    boxes = frozen!;
    onChange = () => undefined;
  }

  it.each(['create', 'stop', 'start'])('stirbt der Prozess vor „%s“, läuft danach der bisherige', async (step) => {
    await dieBefore(step);
    expect(await recoverReplacement(NAME)).toBe('restored');
    expect(boxes).toEqual([{ id: 'alt', name: NAME, image: 'haproxy:3.4.8', running: true }]);
  });

  it('stirbt er, als der neue schon lief, bleibt der neue', async () => {
    await dieBefore('remove');
    expect(await recoverReplacement(NAME)).toBe('kept');
    expect(boxes).toEqual([{ id: 'neu', name: NAME, image: 'haproxy:3.4.9', running: true }]);
  });

  it('findet auch, was eine ältere Fassung hinterließ: nur den angehaltenen alten', async () => {
    await setUp();
    boxes = [{ id: 'alt', name: PARKED, image: 'haproxy:3.4.8', running: false }];
    expect(await recoverReplacement(NAME)).toBe('restored');
    expect(running()).toEqual([`${NAME} haproxy:3.4.8`]);
  });

  it('tut ohne abgebrochenen Tausch nichts', async () => {
    await setUp();
    expect(await recoverReplacement(NAME)).toBe('nothing');
    expect(docker!.calls.every((call) => call.startsWith('GET '))).toBe(true);
  });
});
