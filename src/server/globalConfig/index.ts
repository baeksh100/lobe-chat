import { enableNextAuth } from '@/const/auth';
import { isDesktop } from '@/const/version';
import { appEnv, getAppConfig } from '@/envs/app';
import { authEnv } from '@/envs/auth';
import { fileEnv } from '@/envs/file';
import { imageEnv } from '@/envs/image';
import { knowledgeEnv } from '@/envs/knowledge';
import { langfuseEnv } from '@/envs/langfuse';
import { parseSystemAgent } from '@/server/globalConfig/parseSystemAgent';
import { GlobalServerConfig } from '@/types/serverConfig';
import { cleanObject } from '@/utils/object';

import { genServerLLMConfig } from './_deprecated';
import { genServerAiProvidersConfig } from './genServerAiProviderConfig';
import type { ProviderSpecificConfig } from './genServerAiProviderConfig';
import { parseAgentConfig } from './parseDefaultAgent';
import { parseFilesConfig } from './parseFilesConfig';
import { getProxyModelList } from './proxyModelList';
import type { ProxyProviderModelList } from './proxyModelList';

/**
 * 브리지가 준 공급자별 모델 목록을 공급자 설정에 넣는다.
 * OpenAI는 물론 Anthropic·Google·xAI 등 브리지가 알려 준 공급자 모두에 modelString이 들어가,
 * 각 AI 탭이 자기 최신 모델만 보여 준다.
 */
const withProxyModelStrings = (
  specificConfig: Record<string, ProviderSpecificConfig>,
  proxyProviders: Record<string, ProxyProviderModelList> | undefined,
) => {
  const merged: Record<string, ProviderSpecificConfig> = { ...specificConfig };
  for (const [provider, models] of Object.entries(proxyProviders ?? {})) {
    merged[provider] = { ...(merged[provider] ?? {}), modelString: models.modelString };
  }
  return merged;
};

export const getServerGlobalConfig = async () => {
  const { ACCESS_CODES, DEFAULT_AGENT_CONFIG } = getAppConfig();
  const proxyModels = await getProxyModelList();
  const proxyProviders = proxyModels?.providers;

  // 기본 대화 모델은 OpenAI 탭의 첫 모델을 쓴다. GPT가 없으면 브리지가 준 첫 공급자를 쓴다.
  const defaultProxyProvider = proxyProviders
    ? (proxyProviders.openai ? 'openai' : Object.keys(proxyProviders)[0])
    : undefined;
  const defaultProxyModel = defaultProxyProvider
    ? proxyProviders![defaultProxyProvider].defaultModel
    : undefined;

  const config: GlobalServerConfig = {
    aiProvider: await genServerAiProvidersConfig(
      withProxyModelStrings(
        {
          azure: {
            enabledKey: 'ENABLED_AZURE_OPENAI',
            withDeploymentName: true,
          },
          bedrock: {
            enabledKey: 'ENABLED_AWS_BEDROCK',
            modelListKey: 'AWS_BEDROCK_MODEL_LIST',
          },
          giteeai: {
            enabledKey: 'ENABLED_GITEE_AI',
            modelListKey: 'GITEE_AI_MODEL_LIST',
          },
          lmstudio: {
            fetchOnClient: isDesktop ? false : undefined,
          },
          openai: {
            modelString: proxyProviders?.openai?.modelString,
          },
          /* ↓ cloud slot ↓ */

          /* ↑ cloud slot ↑ */
          ollama: {
            enabled: isDesktop ? true : undefined,
            fetchOnClient: isDesktop ? false : !process.env.OLLAMA_PROXY_URL,
          },
          ollamacloud: {
            enabledKey: 'ENABLED_OLLAMA_CLOUD',
          },
          qwen: {
            withDeploymentName: true,
          },
          tencentcloud: {
            enabledKey: 'ENABLED_TENCENT_CLOUD',
            modelListKey: 'TENCENT_CLOUD_MODEL_LIST',
          },
          volcengine: {
            withDeploymentName: true,
          },
        },
        proxyProviders,
      ),
    ),
    defaultAgent: {
      config:
        defaultProxyProvider && defaultProxyModel
          ? {
              model: defaultProxyModel,
              provider: defaultProxyProvider,
              ...parseAgentConfig(DEFAULT_AGENT_CONFIG),
            }
          : parseAgentConfig(DEFAULT_AGENT_CONFIG),
    },
    enableUploadFileToServer: !!fileEnv.S3_SECRET_ACCESS_KEY,
    enabledAccessCode: ACCESS_CODES?.length > 0,

    enabledOAuthSSO: enableNextAuth,
    image: cleanObject({
      defaultImageNum: imageEnv.AI_IMAGE_DEFAULT_IMAGE_NUM,
    }),
    /**
     * @deprecated
     */
    languageModel: genServerLLMConfig(
      withProxyModelStrings(
        {
          azure: {
            enabledKey: 'ENABLED_AZURE_OPENAI',
            withDeploymentName: true,
          },
          bedrock: {
            enabledKey: 'ENABLED_AWS_BEDROCK',
            modelListKey: 'AWS_BEDROCK_MODEL_LIST',
          },
          giteeai: {
            enabledKey: 'ENABLED_GITEE_AI',
            modelListKey: 'GITEE_AI_MODEL_LIST',
          },
          ollama: {
            fetchOnClient: !process.env.OLLAMA_PROXY_URL,
          },
          openai: {
            modelString: proxyProviders?.openai?.modelString,
          },
        },
        proxyProviders,
      ),
    ),
    oAuthSSOProviders: authEnv.NEXT_AUTH_SSO_PROVIDERS.trim().split(/[,，]/),
    systemAgent: parseSystemAgent(appEnv.SYSTEM_AGENT),
    telemetry: {
      langfuse: langfuseEnv.ENABLE_LANGFUSE,
    },
  };

  return config;
};

export const getServerDefaultAgentConfig = () => {
  const { DEFAULT_AGENT_CONFIG } = getAppConfig();

  return parseAgentConfig(DEFAULT_AGENT_CONFIG) || {};
};

export const getServerDefaultFilesConfig = () => {
  return parseFilesConfig(knowledgeEnv.DEFAULT_FILES_CONFIG);
};
