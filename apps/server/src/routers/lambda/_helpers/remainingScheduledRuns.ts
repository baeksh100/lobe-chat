import type { TaskItem } from '@lobechat/types';
import pMap from 'p-map';

import type { TaskTopicModel } from '@/database/models/taskTopic';

/** Quota counts in flight at once; a page holds at most one per schedule. */
const QUOTA_COUNT_CONCURRENCY = 8;

interface QuotaFields {
  automationMode?: TaskItem['automationMode'];
  config?: unknown;
  context?: unknown;
  id: string;
}

/**
 * Scheduled runs left under each schedule's `maxExecutions`, counted exactly
 * as the schedule dispatcher counts them: `schedule`-triggered runs since the
 * schedule window opened (`context.scheduler.scheduleStartedAt`). Schedules
 * without a quota, or without an opened window (which the dispatcher does not
 * cap either), are left out of the map.
 */
export const resolveRemainingScheduledRuns = async (
  topicModel: Pick<TaskTopicModel, 'countByTask'>,
  tasks: readonly QuotaFields[],
): Promise<Map<string, number>> => {
  const quotas = tasks.flatMap((task) => {
    if (task.automationMode !== 'schedule') return [];
    const maxExecutions = (task.config as { schedule?: { maxExecutions?: number | null } } | null)
      ?.schedule?.maxExecutions;
    const startedAt = (task.context as { scheduler?: { scheduleStartedAt?: string } } | null)
      ?.scheduler?.scheduleStartedAt;
    if (maxExecutions == null || maxExecutions <= 0 || !startedAt) return [];
    return [{ id: task.id, maxExecutions, since: new Date(startedAt) }];
  });

  const counts = await pMap(
    quotas,
    ({ id, since }) => topicModel.countByTask(id, { since, triggers: ['schedule'] }),
    { concurrency: QUOTA_COUNT_CONCURRENCY },
  );
  return new Map(
    quotas.map(({ id, maxExecutions }, index) => [id, Math.max(0, maxExecutions - counts[index])]),
  );
};
