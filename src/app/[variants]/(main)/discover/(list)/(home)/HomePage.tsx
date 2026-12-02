'use client';

import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { useDiscoverStore } from '@/store/discover';

import Title from '../../components/Title';
import AssistantList from '../assistant/features/List';
import McpList from '../mcp/features/List';
import Loading from './loading';

// 두 목록을 따로 받아 먼저 온 쪽부터 보여준다.
// (MCP 목록은 외부 마켓 인증을 거쳐 느릴 수 있어, 도우미 목록이 그걸 기다리지 않게 한다.)
const FeaturedAssistants = memo(() => {
  const { t } = useTranslation('discover');
  const useAssistantList = useDiscoverStore((s) => s.useAssistantList);
  const { data, isLoading } = useAssistantList({ page: 1, pageSize: 12 });

  if (isLoading || !data) return <Loading />;
  if (data.items.length === 0) return null;

  return (
    <>
      <Title more={t('home.more')} moreLink={'/assistant'}>
        {t('home.featuredAssistants')}
      </Title>
      <AssistantList data={data.items} rows={4} />
    </>
  );
});

const FeaturedTools = memo(() => {
  const { t } = useTranslation('discover');
  const useMcpList = useDiscoverStore((s) => s.useFetchMcpList);
  const { data, isLoading } = useMcpList({ page: 1, pageSize: 12 });

  if (isLoading || !data) return <Loading />;
  if (data.items.length === 0) return null;

  return (
    <>
      <Title more={t('home.more')} moreLink={'/mcp'}>
        {t('home.featuredTools')}
      </Title>
      <McpList data={data.items} rows={4} />
    </>
  );
});

const HomePage = memo<{ mobile?: boolean }>(() => {
  return (
    <>
      <FeaturedAssistants />
      <div />
      <FeaturedTools />
    </>
  );
});

export default HomePage;
