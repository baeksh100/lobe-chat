/**
 * 1min-bridge(OpenAI 호환 프록시)의 /models 목록을 공급자별 OPENAI_MODEL_LIST 형식으로 나눠 준다.
 * - OPENAI_MODEL_LIST_FROM_PROXY=1 일 때만 동작하고, 서버의 OPENAI_PROXY_URL·OPENAI_API_KEY를 쓴다 (키는 브라우저로 나가지 않음).
 * - 브리지는 모델마다 owned_by에 LobeChat 공급자 id(openai·anthropic·google·xai)를 달아 주므로,
 *   여기서 그 값으로 묶어 각 AI 탭의 modelString을 만든다. (OpenAI 탭에 Claude가 섞이지 않게 하는 부분)
 * - 10분 캐시. 갱신 실패 시 직전 성공 목록을 유지하고 1분 뒤 다시 시도한다.
 * - 한 번도 성공하지 못하면 undefined를 돌려주어 각 공급자의 기존 *_MODEL_LIST 환경변수를 그대로 쓴다.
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

export interface ProxyProviderModelList {
  defaultModel: string;
  modelString: string;
}

export interface ProxyModelList {
  /** LobeChat 공급자 id → 그 공급자만의 최신 모델 목록 */
  providers: Record<string, ProxyProviderModelList>;
}

interface ProxyCatalogModel {
  display_name?: unknown;
  id?: unknown;
  owned_by?: unknown;
  vision?: unknown;
}

let cache: { expiresAt: number; value: ProxyModelList } | undefined;

const clean = (value: string) => value.replaceAll(/[,，=<>]/g, ' ').trim();

/** 브리지가 준 공급자 id를 그대로 환경변수·모델 문자열에 쓰므로 형태를 제한한다. */
const providerId = (value: unknown) => {
  const id = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return /^[a-z0-9_-]{1,32}$/.test(id) ? id : 'openai';
};

/**
 * 모델 목록을 공급자별 modelString으로 바꾼다.
 * LobeChat의 parseModelString은 `-all`로 기본 카드를 모두 지우고 `+id=표시명`만 남긴다.
 */
export const buildProviderModelLists = (models: ProxyCatalogModel[]): Record<string, ProxyProviderModelList> => {
  const grouped = new Map<string, string[]>();
  for (const model of models) {
    if (typeof model?.id !== 'string' || !model.id || /[,，=<>]/.test(model.id)) continue;
    const provider = providerId(model.owned_by);
    const entry = `+${model.id}` +
      (typeof model.display_name === 'string' && clean(model.display_name)
        ? `=${clean(model.display_name)}`
        : '') +
      (model.vision === true ? '<:vision>' : '');
    const list = grouped.get(provider);
    if (list) list.push(entry);
    else grouped.set(provider, [entry]);
  }

  const providers: Record<string, ProxyProviderModelList> = {};
  for (const [provider, entries] of grouped) {
    providers[provider] = {
      defaultModel: entries[0].slice(1).split(/[=<]/, 1)[0],
      modelString: ['-all', ...entries].join(','),
    };
  }
  return providers;
};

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
    const providers = buildProviderModelLists(Array.isArray(body?.data) ? body.data : []);
    if (Object.keys(providers).length === 0) throw new Error('proxy model list empty');

    const value: ProxyModelList = { providers };
    cache = { expiresAt: Date.now() + TTL_MS, value };
    return value;
  } catch (error) {
    console.error('[proxyModelList] refresh failed:', (error as Error).message);
    if (cache) cache.expiresAt = Date.now() + RETRY_MS;
    return cache?.value;
  }
};
