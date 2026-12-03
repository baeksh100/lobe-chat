'use client';

import { ActionIcon } from '@lobehub/ui';
import { ChatHeader } from '@lobehub/ui/mobile';
import { MessageSquarePlus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { Flexbox } from 'react-layout-kit';

import { ProductLogo } from '@/components/Branding';
import { MOBILE_HEADER_ICON_SIZE } from '@/const/layoutTokens';
import { INBOX_SESSION_ID } from '@/const/session';
import UserAvatar from '@/features/User/UserAvatar';
import { useQueryRoute } from '@/hooks/useQueryRoute';
import { useChatStore } from '@/store/chat';
import { featureFlagsSelectors, useServerConfigStore } from '@/store/serverConfig';
import { useSessionStore } from '@/store/session';
import { mobileHeaderSticky } from '@/styles/mobileHeader';

const Header = memo(() => {
  const { t } = useTranslation('chat');
  const switchSession = useSessionStore((s) => s.switchSession);
  const switchTopic = useChatStore((s) => s.switchTopic);
  const router = useRouter();
  const queryRouter = useQueryRoute();
  const { showCreateSession } = useServerConfigStore(featureFlagsSelectors);

  // 새 도우미를 만드는 대신 기본 도우미(inbox)로 새 대화를 시작한다.
  // 새 도우미 만들기는 도우미 목록 메뉴에 남아 있다.
  const startNewChat = () => {
    switchSession(INBOX_SESSION_ID);
    switchTopic();

    setTimeout(() => {
      queryRouter.push('/chat', {
        query: { session: INBOX_SESSION_ID, showMobileWorkspace: 'true' },
        replace: true,
      });
    }, 50);
  };

  return (
    <ChatHeader
      left={
        <Flexbox align={'center'} gap={8} horizontal style={{ marginLeft: 8 }}>
          <UserAvatar onClick={() => router.push('/me')} size={32} />
          <ProductLogo type={'text'} />
        </Flexbox>
      }
      right={
        showCreateSession && (
          <ActionIcon
            icon={MessageSquarePlus}
            onClick={startNewChat}
            size={MOBILE_HEADER_ICON_SIZE}
            title={t('recentTopics.newChat')}
          />
        )
      }
      style={mobileHeaderSticky}
    />
  );
});

export default Header;
