/**
 * 1min-bridge(OpenAI 호환 프록시)의 /models 목록을 OPENAI_MODEL_LIST 형식으로 바꿔 준다.
 * - OPENAI_MODEL_LIST_FROM_PROXY=1 일 때만 동작하고, 서버의 OPENAI_PROXY_URL·OPENAI_API_KEY를 쓴다 (키는 브라우저로 나가지 않음).
 * - 10분 캐시. 갱신 실패 시 직전 성공 목록을 유지하고 1분 뒤 다시 시도한다.
 * - 한 번도 성공하지 못하면 undefined를 돌려주어 기존 OPENAI_MODEL_LIST 환경변수를 그대로 쓴다.
 *
 * Next.js는 전역 fetch를 패치해 `cache: 'no-store'` 호출을 '동적 렌더링 신호'로 취급한다.
 * 정적 페이지(/)를 만드는 중에 그 fetch가 실행되면 DYNAMIC_SERVER_USAGE 예외가 나고
 * ("Page changed from static to dynamic at runtime"), 이 모듈의 catch가 예외를 삼키면서 500이 났다.
 * 그래서 여기서는 Next.js 패치를 타지 않는 Node 내장 http/https로 직접 요청한다.
 */
import http from 'node:http';
import https from 'node:https';

const TTL_MS = 10 * 60_000;
const RETRY_MS = 60_000;
const REQUEST_TIMEOUT_MS = 8_000;

interface ProxyModelList {
  defaultModel: string;
  modelString: string;
}

interface ProxyCatalogModel {
  display_name?: unknown;
  id?: unknown;
}

let cache: { expiresAt: number; value: ProxyModelList } | undefined;

const clean = (value: string) => value.replaceAll(/[,，=<>]/g, ' ').trim();

/**
 * Node 내장 http/https로 GET 요청을 보내 JSON 본문을 돌려준다.
 * - 비-2xx 상태코드, 8초 타임아웃, JSON 파싱 실패는 모두 Error로 reject 한다.
 * - Next.js가 패치한 전역 fetch를 쓰지 않으므로 정적 렌더링을 동적으로 바꾸지 않는다.
 */
const requestJson = (url: string, apiKey: string): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;

    const request = client.get(
      target,
      { headers: { Accept: 'application/json', Authorization: `Bearer ${apiKey}` } },
      (response) => {
        const status = response.statusCode ?? 0;

        if (status < 200 || status >= 300) {
          // 본문은 쓰지 않지만 소켓을 비워 다음 요청에 영향이 없게 한다.
          response.resume();
          reject(new Error(`proxy model list ${status}`));
          return;
        }

        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          body += chunk;
        });
        response.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            reject(new Error('proxy model list invalid JSON'));
          }
        });
        response.on('error', reject);
      },
    );

    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error('proxy model list timeout'));
    });
    request.on('error', reject);
  });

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
    const body = (await requestJson(
      baseURL.replace(/\/+$/, '') + '/models',
      apiKey,
    )) as { data?: ProxyCatalogModel[] };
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
