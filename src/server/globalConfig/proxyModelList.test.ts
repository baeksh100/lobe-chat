import http from 'node:http';
import { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getProxyModelList, resetProxyModelListCache } from './proxyModelList';

const catalog = {
  data: [
    { display_name: 'GPT 6.2 Sol', id: 'gpt-6.2-sol' },
    { display_name: 'Claude Opus 5.5', id: 'us.anthropic.claude-opus-5-5' },
    { id: 'gpt-6.2-astra' },
  ],
  object: 'list',
};

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

const jsonHandler =
  (status: number, body: unknown): Handler =>
  (_req, res) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };

// 전역 fetch를 mock하지 않고, 실제 node:http 서버를 띄워 요청·응답을 그대로 검증한다.
let server: http.Server;
let baseURL: string;
let handler: Handler;
let requests: { authorization?: string; url?: string }[];
let now: number;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests.push({ authorization: req.headers.authorization, url: req.url });
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  baseURL = `http://127.0.0.1:${address.port}/v1/`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('getProxyModelList', () => {
  beforeEach(() => {
    requests = [];
    handler = jsonHandler(200, catalog);
    now = 1_700_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    resetProxyModelListCache();
    vi.stubEnv('OPENAI_MODEL_LIST_FROM_PROXY', '1');
    vi.stubEnv('OPENAI_PROXY_URL', baseURL);
    vi.stubEnv('OPENAI_API_KEY', 'bridge-key');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is disabled unless OPENAI_MODEL_LIST_FROM_PROXY=1', async () => {
    vi.stubEnv('OPENAI_MODEL_LIST_FROM_PROXY', '');
    expect(await getProxyModelList()).toBeUndefined();
    expect(requests).toHaveLength(0);
  });

  it('builds a model string from the bridge catalog with the server key', async () => {
    const result = await getProxyModelList();

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('/v1/models');
    expect(requests[0].authorization).toBe('Bearer bridge-key');
    expect(result).toEqual({
      defaultModel: 'gpt-6.2-sol',
      modelString:
        '-all,+gpt-6.2-sol=GPT 6.2 Sol,+us.anthropic.claude-opus-5-5=Claude Opus 5.5,+gpt-6.2-astra',
    });
  });

  it('never goes through the Next.js patched global fetch (static render safety)', async () => {
    // Next.js는 정적 렌더 중 cache: 'no-store' fetch를 만나면 DYNAMIC_SERVER_USAGE를 던진다.
    // 이 모듈이 그 fetch를 타면 운영에서 500이 났으므로, 호출 자체가 없어야 한다.
    const patchedFetch = vi.fn(() => {
      throw new Error('DYNAMIC_SERVER_USAGE');
    });
    vi.stubGlobal('fetch', patchedFetch);

    expect((await getProxyModelList())?.defaultModel).toBe('gpt-6.2-sol');
    expect(patchedFetch).not.toHaveBeenCalled();
  });

  it('caches for 10 minutes and picks up a new version afterwards', async () => {
    await getProxyModelList();
    await getProxyModelList();
    expect(requests).toHaveLength(1);

    handler = jsonHandler(200, { data: [{ id: 'gpt-6.3-sol' }] });
    now += 10 * 60_000 + 1;

    expect((await getProxyModelList())?.defaultModel).toBe('gpt-6.3-sol');
    expect(requests).toHaveLength(2);
  });

  it('keeps the last good list when refresh fails and retries after one minute', async () => {
    await getProxyModelList();
    now += 10 * 60_000 + 1;

    handler = jsonHandler(502, { error: 'down' });
    expect((await getProxyModelList())?.defaultModel).toBe('gpt-6.2-sol');
    expect(requests).toHaveLength(2);

    // 10분이 지나지 않아도 1분 뒤에는 다시 시도한다.
    handler = jsonHandler(200, { data: [{ id: 'gpt-6.3-sol' }] });
    now += 60_000 + 1;
    expect((await getProxyModelList())?.defaultModel).toBe('gpt-6.3-sol');
    expect(requests).toHaveLength(3);
  });

  it('returns undefined (env fallback) when the first request fails', async () => {
    handler = jsonHandler(500, { error: 'boom' });
    expect(await getProxyModelList()).toBeUndefined();
  });

  it('returns undefined (env fallback) when the catalog is empty', async () => {
    handler = jsonHandler(200, { data: [] });
    expect(await getProxyModelList()).toBeUndefined();
  });

  it('skips models whose id cannot be written into OPENAI_MODEL_LIST', async () => {
    handler = jsonHandler(200, {
      data: [{ id: 'bad,id' }, { display_name: '<script>', id: 'good-model' }],
    });
    expect(await getProxyModelList()).toEqual({
      defaultModel: 'good-model',
      modelString: '-all,+good-model=script',
    });
  });
});
