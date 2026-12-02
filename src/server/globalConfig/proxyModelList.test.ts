import http from 'node:http';
import { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildProviderModelLists, getProxyModelList, resetProxyModelListCache } from './proxyModelList';

const catalog = {
  data: [
    { display_name: 'GPT 6.2 Sol', id: 'gpt-6.2-sol', owned_by: 'openai' },
    { display_name: 'Claude Opus 5.5', id: 'us.anthropic.claude-opus-5-5', owned_by: 'anthropic' },
    { id: 'gpt-6.2-astra', owned_by: 'openai' },
    { display_name: 'Gemini 4 Hydrogen', id: 'gemini-4-hydrogen', owned_by: 'google' },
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

describe('buildProviderModelLists', () => {
  it('splits the bridge catalog by owned_by so each AI tab gets only its own models', () => {
    expect(buildProviderModelLists(catalog.data)).toEqual({
      anthropic: {
        defaultModel: 'us.anthropic.claude-opus-5-5',
        modelString: '-all,+us.anthropic.claude-opus-5-5=Claude Opus 5.5',
      },
      google: {
        defaultModel: 'gemini-4-hydrogen',
        modelString: '-all,+gemini-4-hydrogen=Gemini 4 Hydrogen',
      },
      openai: {
        defaultModel: 'gpt-6.2-sol',
        modelString: '-all,+gpt-6.2-sol=GPT 6.2 Sol,+gpt-6.2-astra',
      },
    });
  });

  it('falls back to openai for a missing or unusable owned_by', () => {
    const providers = buildProviderModelLists([
      { id: 'gpt-6.2-sol' },
      { id: 'gpt-6.2-astra', owned_by: 'Not A Provider!' },
    ]);
    expect(Object.keys(providers)).toEqual(['openai']);
    expect(providers.openai.modelString).toBe('-all,+gpt-6.2-sol,+gpt-6.2-astra');
  });

  it('skips models whose id cannot be written into a model string and sanitizes names', () => {
    const providers = buildProviderModelLists([
      { id: 'bad,id', owned_by: 'openai' },
      { display_name: '<script>', id: 'good-model', owned_by: 'openai' },
    ]);
    expect(providers.openai).toEqual({
      defaultModel: 'good-model',
      modelString: '-all,+good-model=script',
    });
  });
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

  it('builds a model string per provider from the bridge catalog with the server key', async () => {
    const result = await getProxyModelList();

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('/v1/models');
    expect(requests[0].authorization).toBe('Bearer bridge-key');
    expect(result?.providers.openai).toEqual({
      defaultModel: 'gpt-6.2-sol',
      modelString: '-all,+gpt-6.2-sol=GPT 6.2 Sol,+gpt-6.2-astra',
    });
    expect(result?.providers.anthropic?.defaultModel).toBe('us.anthropic.claude-opus-5-5');
    expect(result?.providers.google?.defaultModel).toBe('gemini-4-hydrogen');
  });

  it('never goes through the Next.js patched global fetch (static render safety)', async () => {
    // Next.js는 정적 렌더 중 cache: 'no-store' fetch를 만나면 DYNAMIC_SERVER_USAGE를 던진다.
    // 이 모듈이 그 fetch를 타면 운영에서 500이 났으므로, 호출 자체가 없어야 한다.
    const patchedFetch = vi.fn(() => {
      throw new Error('DYNAMIC_SERVER_USAGE');
    });
    vi.stubGlobal('fetch', patchedFetch);

    expect((await getProxyModelList())?.providers.openai?.defaultModel).toBe('gpt-6.2-sol');
    expect(patchedFetch).not.toHaveBeenCalled();
  });

  it('caches for 10 minutes and picks up a new version afterwards', async () => {
    await getProxyModelList();
    await getProxyModelList();
    expect(requests).toHaveLength(1);

    handler = jsonHandler(200, { data: [{ id: 'gpt-6.3-sol', owned_by: 'openai' }] });
    now += 10 * 60_000 + 1;

    expect((await getProxyModelList())?.providers.openai?.defaultModel).toBe('gpt-6.3-sol');
    expect(requests).toHaveLength(2);
  });

  it('keeps the last good list when refresh fails and retries after one minute', async () => {
    await getProxyModelList();
    now += 10 * 60_000 + 1;

    handler = jsonHandler(502, { error: 'down' });
    expect((await getProxyModelList())?.providers.openai?.defaultModel).toBe('gpt-6.2-sol');
    expect(requests).toHaveLength(2);

    // 10분이 지나지 않아도 1분 뒤에는 다시 시도한다.
    handler = jsonHandler(200, { data: [{ id: 'gpt-6.3-sol', owned_by: 'openai' }] });
    now += 60_000 + 1;
    expect((await getProxyModelList())?.providers.openai?.defaultModel).toBe('gpt-6.3-sol');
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
});

it('marks verified photo-capable proxy models without modifying their IDs', () => {
  const { openai } = buildProviderModelLists([
    { id: 'gpt-6.2-sol', owned_by: 'openai', vision: true },
    { id: 'gpt-6.2-astra', owned_by: 'openai', vision: false },
  ]);
  expect(openai).toEqual({
    defaultModel: 'gpt-6.2-sol',
    modelString: '-all,+gpt-6.2-sol<:vision>,+gpt-6.2-astra',
  });
});
