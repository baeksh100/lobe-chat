import { ActionIcon } from '@lobehub/ui';
import { createStyles } from 'antd-style';
import { Plus } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Flexbox } from 'react-layout-kit';

import { useQueryRoute } from '@/hooks/useQueryRoute';
import { useShowMobileWorkspace } from '@/hooks/useShowMobileWorkspace';
import { useClientDataSWR } from '@/libs/swr';
import { topicService } from '@/services/topic';
import { useChatStore } from '@/store/chat';
import { useGlobalStore } from '@/store/global';
import { systemStatusSelectors } from '@/store/global/selectors';
import { featureFlagsSelectors, useServerConfigStore } from '@/store/serverConfig';
import { useSessionStore } from '@/store/session';

import Item from './Item';
import { RawTopic, RecentTopicItem, selectRecentTopics } from './utils';

export const FETCH_RECENT_TOPICS_KEY = 'fetchRecentTopics';

const useStyles = createStyles(({ css, token }) => ({
  empty: css`
    padding-block: 8px 12px;
    padding-inline: 16px;
    font-size: 13px;
    color: ${token.colorTextDescription};
  `,
  title: css`
    padding-block: 12px 4px;
    padding-inline: 16px;
    font-size: 14px;
    color: ${token.colorTextDescription};
  `,
}));

/**
 * 모바일 첫 화면: 모든 도우미의 대화를 최신순으로 보여 준다.
 */
const RecentTopics = memo(() => {
  const { t } = useTranslation('chat');
  const { styles } = useStyles();
  const isDBInited = useGlobalStore(systemStatusSelectors.isDBInited);
  const showMobileWorkspace = useShowMobileWorkspace();
  const router = useQueryRoute();

  const [switchSession, createSession] = useSessionStore((s) => [s.switchSession, s.createSession]);
  const { showCreateSession } = useServerConfigStore(featureFlagsSelectors);
  const [switchTopic, togglePortal] = useChatStore((s) => [s.switchTopic, s.togglePortal]);

  const { data, mutate } = useClientDataSWR<RawTopic[]>(
    isDBInited ? [FETCH_RECENT_TOPICS_KEY] : null,
    () => topicService.getAllTopics() as unknown as Promise<RawTopic[]>,
  );

  // 대화 화면에서 목록으로 돌아올 때 새 대화·제목 변경을 반영한다.
  useEffect(() => {
    if (isDBInited && !showMobileWorkspace) mutate();
  }, [showMobileWorkspace, isDBInited]);

  const topics = useMemo(() => selectRecentTopics(data), [data]);

  const openTopic = useCallback(
    (topic: RecentTopicItem) => {
      // 세션을 바꾸면 주제가 초기화되므로, 세션을 먼저 바꾸고 주제를 지정한다.
      switchSession(topic.sessionId);
      switchTopic(topic.id);
      togglePortal(false);

      setTimeout(() => {
        router.push('/chat', {
          query: { session: topic.sessionId, showMobileWorkspace: 'true', topic: topic.id },
        });
      }, 50);
    },
    [router],
  );

  return (
    <Flexbox>
      <div className={styles.title}>{t('recentTopics.title')}</div>
      {data && topics.length === 0 ? (
        <div className={styles.empty}>{t('recentTopics.empty')}</div>
      ) : (
        topics.map((topic) => <Item key={topic.id} onOpen={openTopic} topic={topic} />)
      )}
      <Flexbox align={'center'} horizontal justify={'space-between'} paddingInline={'0 8px'}>
        <div className={styles.title}>{t('recentTopics.agents')}</div>
        {showCreateSession && (
          <ActionIcon
            icon={Plus}
            onClick={() => createSession()}
            size={'small'}
            title={t('newAgent')}
          />
        )}
      </Flexbox>
    </Flexbox>
  );
});

RecentTopics.displayName = 'RecentTopics';

export default RecentTopics;
