/**
 * 1min-bridge(OpenAI 호환 프록시)의 /models 목록을 OPENAI_MODEL_LIST 형식으로 바꿔 준다.
 * - OPENAI_MODEL_LIST_FROM_PROXY=1 일 때만 동작하고, 서버의 OPENAI_PROXY_URL·OPENAI_API_KEY를 쓴다 (키는 브라우저로 나가지 않음).
 * - 10분 캐시. 갱신 실패 시 직전 성공 목록을 유지하고 1분 뒤 다시 시도한다.
 * - 한 번도 성공하지 못하면 undefined를 돌려주어 기존 OPENAI_MODEL_LIST 환경변수를 그대로 쓴다.
 */
const TTL_MS = 10 * 60_000;
const RETRY_MS = 60_000;

interface ProxyModelList {
  defaultModel: string;
  modelString: string;
}

let cache: { expiresAt: number; value: ProxyModelList } | undefined;

const clean = (value: string) => value.replaceAll(/[,，=<>]/g, ' ').trim();

export const resetProxyModelListCache = () => {
  cache = undefined;
};

export const getProxyModelList = async (): Promise<ProxyModelList | undefined> => {
  if (process.env.OPENAI_MODEL_LIST_FROM_PROXY !== '1') return;
  const baseURL = process.env.OPENAI_PROXY_URL;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!baseURL || !apiKey) return;
  if (cache && Date.now() < cache.expiresAt) return cache.value;

  try {
    const response = await fetch(baseURL.replace(/\/+$/, '') + '/models', {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`proxy model list ${response.status}`);
    const body = (await response.json()) as { data?: { display_name?: unknown; id?: unknown }[] };
    const models = (Array.isArray(body?.data) ? body.data : []).filter(
      (model): model is { display_name?: unknown; id: string } =>
        typeof model?.id === 'string' && !!model.id && !/[,，=<>]/.test(model.id),
    );
    if (models.length === 0) throw new Error('proxy model list empty');

    const value: ProxyModelList = {
      defaultModel: models[0].id,
      modelString: [
        '-all',
        ...models.map(
          (model) =>
            `+${model.id}` +
            (typeof model.display_name === 'string' && clean(model.display_name)
              ? `=${clean(model.display_name)}`
              : ''),
        ),
      ].join(','),
    };
    cache = { expiresAt: Date.now() + TTL_MS, value };
    return value;
  } catch (error) {
    console.error('[proxyModelList] refresh failed:', (error as Error).message);
    if (cache) cache.expiresAt = Date.now() + RETRY_MS;
    return cache?.value;
  }
};
