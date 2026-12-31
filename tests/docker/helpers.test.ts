import { afterEach, describe, expect, it } from 'vitest';
import { removeStaleHelpers } from '@/lib/docker';
import { fakeDocker, type FakeDocker } from '../helpers/fake-docker';

let docker: FakeDocker | null = null;
afterEach(async () => {
  await docker?.close();
  docker = null;
});

const NOW = 1_800_000_000_000;
const at = (minutes: number) => String(NOW - minutes * 60_000);

describe('removeStaleHelpers', () => {
  it('räumt nur eigene Helfer weg, und nur alte', async () => {
    const names = {
      a: `/strix-backup-${at(90)}`,
      b: `/strix-check-${at(61)}`,
      c: `/strix-restore-stage-${at(1000)}`,
      // Der könnte noch arbeiten, vielleicht für ein zweites Strix auf demselben Docker.
      d: `/strix-backup-${at(5)}`,
      e: '/strix-haproxy',
      f: '/strix-restore',
      g: `/mein-strix-backup-${at(90)}`,
    };
    docker = await fakeDocker((call) =>
      call === 'GET /containers/json' ? { json: Object.entries(names).map(([Id, name]) => ({ Id, Names: [name] })) } : {}
    );
    await removeStaleHelpers(NOW);
    expect(docker.calls.filter((call) => call.startsWith('DELETE'))).toEqual(['DELETE /containers/a', 'DELETE /containers/b', 'DELETE /containers/c']);
  });
});
