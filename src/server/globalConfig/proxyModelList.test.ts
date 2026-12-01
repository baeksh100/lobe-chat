import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getProxyModelList, resetProxyModelListCache } from './proxyModelList';

const catalog = {
  data: [
    { display_name: 'GPT 6.2 Sol', id: 'gpt-6.2-sol' },
    { display_name: 'Claude Opus 5.5', id: 'us.anthropic.claude-opus-5-5' },
    { id: 'gpt-6.2-astra' },
  ],
  object: 'list',
};

describe('getProxyModelList', () => {
  beforeEach(() => {
    resetProxyModelListCache();
    vi.stubEnv('OPENAI_MODEL_LIST_FROM_PROXY', '1');
    vi.stubEnv('OPENAI_PROXY_URL', 'https://bridge.test/v1/');
    vi.stubEnv('OPENAI_API_KEY', 'bridge-key');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('is disabled unless OPENAI_MODEL_LIST_FROM_PROXY=1', async () => {
    vi.stubEnv('OPENAI_MODEL_LIST_FROM_PROXY', '');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(await getProxyModelList()).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('builds a model string from the bridge catalog with the server key', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(catalog));
    const result = await getProxyModelList();
    expect(fetchSpy.mock.calls[0][0]).toBe('https://bridge.test/v1/models');
    expect((fetchSpy.mock.calls[0][1]?.headers as any).Authorization).toBe('Bearer bridge-key');
    expect(result).toEqual({
      defaultModel: 'gpt-6.2-sol',
      modelString:
        '-all,+gpt-6.2-sol=GPT 6.2 Sol,+us.anthropic.claude-opus-5-5=Claude Opus 5.5,+gpt-6.2-astra',
    });
  });

  it('caches for 10 minutes and picks up a new version afterwards', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(catalog));
    await getProxyModelList();
    await getProxyModelList();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockResolvedValue(Response.json({ data: [{ id: 'gpt-6.3-sol' }] }));
    vi.advanceTimersByTime(10 * 60_000 + 1);
    expect((await getProxyModelList())?.defaultModel).toBe('gpt-6.3-sol');
  });

  it('keeps the last good list when refresh fails', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(catalog));
    await getProxyModelList();
    vi.advanceTimersByTime(10 * 60_000 + 1);
    fetchSpy.mockResolvedValue(new Response('down', { status: 502 }));
    expect((await getProxyModelList())?.defaultModel).toBe('gpt-6.2-sol');
  });

  it('returns undefined (env fallback) when the first fetch fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network'));
    expect(await getProxyModelList()).toBeUndefined();
  });
});
