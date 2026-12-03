import { INBOX_SESSION_ID } from '@/const/session';

export interface RawTopic {
  groupId?: string | null;
  id: string;
  sessionId?: string | null;
  title?: string | null;
  updatedAt?: Date | string | number | null;
}

export interface RecentTopicItem {
  id: string;
  sessionId: string;
  title: string;
  updatedAt: number;
}

export const RECENT_TOPICS_LIMIT = 30;

const toTime = (value: RawTopic['updatedAt']) => {
  if (value === null || value === undefined) return 0;
  const time = new Date(value).valueOf();
  return Number.isNaN(time) ? 0 : time;
};

/**
 * 모든 도우미의 주제(대화)를 최신순으로 정렬해 모바일 첫 화면용 목록을 만든다.
 * - 그룹 채팅 주제는 모바일에서 그룹을 숨기므로 제외한다.
 * - sessionId가 없는 주제는 기본 도우미(inbox)의 대화다.
 */
export const selectRecentTopics = (
  topics: RawTopic[] | undefined,
  limit: number = RECENT_TOPICS_LIMIT,
): RecentTopicItem[] => {
  if (!topics || topics.length === 0) return [];

  return topics
    .filter((topic) => !(topic.groupId && !topic.sessionId))
    .map((topic) => ({
      id: topic.id,
      sessionId: topic.sessionId || INBOX_SESSION_ID,
      title: topic.title || '',
      updatedAt: toTime(topic.updatedAt),
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit);
};
