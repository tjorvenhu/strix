import { expect, it, vi } from 'vitest';

const logAudit = vi.hoisted(() => vi.fn(async (_entry: Record<string, unknown>) => undefined));
vi.mock('@/lib/audit', () => ({ logAudit }));
vi.mock('@/lib/docker', () => ({
  containerInfo: vi.fn(async () => ({ running: true })),
  engine: { restart: vi.fn(async () => undefined) },
  haproxyContainerName: () => 'strix-haproxy',
  DockerError: class extends Error {},
}));

const { restartHaproxy } = await import('@/lib/system/haproxy-container');
const { changesSyncedData } = await import('@/lib/sync/kick');

it('ein Neustart von HAProxy steht unter eigenem Namen im Protokoll und ist keine geänderte Einstellung', async () => {
  vi.useFakeTimers();
  const done = restartHaproxy({ userId: 'u1', userEmail: 'anna@example.com' });
  await vi.advanceTimersByTimeAsync(5000);
  await done;
  vi.useRealTimers();
  expect(logAudit.mock.calls[0][0]).toMatchObject({ action: 'haproxy_restarted', resource: 'haproxy' });
  expect(changesSyncedData('haproxy_restarted')).toBe(false);
});
