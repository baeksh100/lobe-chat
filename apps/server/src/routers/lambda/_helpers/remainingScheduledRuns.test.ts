import { describe, expect, it, vi } from 'vitest';

import { resolveRemainingScheduledRuns } from './remainingScheduledRuns';

const scheduled = (id: string, maxExecutions: number | null, startedAt?: string) => ({
  automationMode: 'schedule' as const,
  config: { schedule: { maxExecutions } },
  context: startedAt ? { scheduler: { scheduleStartedAt: startedAt } } : {},
  id,
});

describe('resolveRemainingScheduledRuns', () => {
  it('counts schedule-triggered runs since the window opened, like the dispatcher', async () => {
    const countByTask = vi.fn(async () => 3);

    const remaining = await resolveRemainingScheduledRuns({ countByTask }, [
      scheduled('capped', 5, '2026-11-01T00:00:00Z'),
      scheduled('spent', 2, '2026-11-01T00:00:00Z'),
      scheduled('open-ended', null, '2026-11-01T00:00:00Z'),
      // No window opened: the dispatcher does not cap it either.
      scheduled('unarmed', 5),
      { automationMode: 'heartbeat' as const, config: {}, context: {}, id: 'heartbeat' },
    ]);

    expect(remaining).toEqual(
      new Map([
        ['capped', 2],
        ['spent', 0],
      ]),
    );
    expect(countByTask).toHaveBeenCalledWith('capped', {
      since: new Date('2026-11-01T00:00:00Z'),
      triggers: ['schedule'],
    });
    expect(countByTask).toHaveBeenCalledTimes(2);
  });
});
