import Link from 'next/link';
import qs from 'query-string';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { DEFAULT_INBOX_AVATAR } from '@/const/meta';
import { INBOX_SESSION_ID } from '@/const/session';
import { useSessionStore } from '@/store/session';
import { sessionMetaSelectors } from '@/store/session/selectors';
import { sessionSelectors } from '@/store/session/slices/session/selectors';

import ListItem from '../ListItem';
import { RecentTopicItem } from './utils';

interface ItemProps {
  onOpen: (topic: RecentTopicItem) => void;
  topic: RecentTopicItem;
}

const Item = memo<ItemProps>(({ topic, onOpen }) => {
  const { t } = useTranslation(['chat', 'topic']);
  const isInbox = topic.sessionId === INBOX_SESSION_ID;

  const [agentTitle, avatar, avatarBackground] = useSessionStore((s) => {
    if (isInbox) return [t('inbox.title'), DEFAULT_INBOX_AVATAR, undefined];

    const meta = sessionSelectors.getSessionMetaById(topic.sessionId)(s);
    return [
      sessionMetaSelectors.getTitle(meta),
      sessionMetaSelectors.getAvatar(meta),
      meta.backgroundColor,
    ];
  });

  const href = qs.stringifyUrl({
    query: { session: topic.sessionId, showMobileWorkspace: true, topic: topic.id },
    url: '/chat',
  });

  return (
    <Link
      aria-label={topic.title}
      href={href}
      onClick={(e) => {
        e.preventDefault();
        onOpen(topic);
      }}
    >
      <ListItem
        avatar={avatar}
        avatarBackground={avatarBackground}
        date={topic.updatedAt || undefined}
        description={agentTitle}
        key={topic.id}
        styles={{
          container: { gap: 12 },
          content: { gap: 6, maskImage: `linear-gradient(90deg, #000 90%, transparent)` },
        }}
        title={topic.title || t('defaultTitle', { ns: 'topic' })}
      />
    </Link>
  );
});

Item.displayName = 'RecentTopicItem';

export default Item;
