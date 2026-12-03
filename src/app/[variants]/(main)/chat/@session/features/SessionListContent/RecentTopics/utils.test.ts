import { describe, expect, it } from 'vitest';

import { INBOX_SESSION_ID } from '@/const/session';

import { selectRecentTopics } from './utils';

describe('selectRecentTopics', () => {
  it('returns an empty list for no topics', () => {
    expect(selectRecentTopics(undefined)).toEqual([]);
    expect(selectRecentTopics([])).toEqual([]);
  });

  it('sorts topics by updatedAt, newest first', () => {
    const result = selectRecentTopics([
      { id: 'a', sessionId: 's1', title: 'A', updatedAt: new Date('2026-12-01T00:00:00Z') },
      { id: 'b', sessionId: 's2', title: 'B', updatedAt: new Date('2026-12-03T00:00:00Z') },
      { id: 'c', sessionId: 's1', title: 'C', updatedAt: '2026-12-02T00:00:00Z' },
    ]);

    expect(result.map((t) => t.id)).toEqual(['b', 'c', 'a']);
    expect(result[0].updatedAt).toBe(new Date('2026-12-03T00:00:00Z').valueOf());
  });

  it('maps topics without a session to the inbox', () => {
    const [topic] = selectRecentTopics([{ id: 'a', sessionId: null, title: 'A', updatedAt: 1 }]);

    expect(topic.sessionId).toBe(INBOX_SESSION_ID);
  });

  it('skips group chat topics', () => {
    const result = selectRecentTopics([
      { groupId: 'g1', id: 'group-topic', sessionId: null, title: 'G', updatedAt: 2 },
      { id: 'a', sessionId: 's1', title: 'A', updatedAt: 1 },
    ]);

    expect(result.map((t) => t.id)).toEqual(['a']);
  });

  it('limits the number of topics', () => {
    const topics = Array.from({ length: 5 }, (_, i) => ({
      id: `t${i}`,
      sessionId: 's1',
      title: `T${i}`,
      updatedAt: i,
    }));

    expect(selectRecentTopics(topics, 2).map((t) => t.id)).toEqual(['t4', 't3']);
  });

  it('handles missing title and invalid dates', () => {
    const [topic] = selectRecentTopics([{ id: 'a', sessionId: 's1', updatedAt: 'not-a-date' }]);

    expect(topic.title).toBe('');
    expect(topic.updatedAt).toBe(0);
  });
});
