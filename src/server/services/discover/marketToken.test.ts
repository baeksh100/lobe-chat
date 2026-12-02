// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchM2MToken: vi.fn(),
  registerClient: vi.fn(),
}));

vi.mock('@lobehub/market-sdk', () => ({
  MarketSDK: vi.fn(() => ({
    fetchM2MToken: mocks.fetchM2MToken,
    registerClient: mocks.registerClient,
  })),
}));

import { getMarketAccessToken, resetMarketTokenCache } from './marketToken';

const ORIGINAL_ENV = {
  MARKET_CLIENT_ID: process.env.MARKET_CLIENT_ID,
  MARKET_CLIENT_SECRET: process.env.MARKET_CLIENT_SECRET,
  VERCEL_PROJECT_ID: process.env.VERCEL_PROJECT_ID,
};

const restoreEnv = () => {
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
};

describe('discover market token', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMarketTokenCache();

    process.env.VERCEL_PROJECT_ID = 'prj_test';
    delete process.env.MARKET_CLIENT_ID;
    delete process.env.MARKET_CLIENT_SECRET;

    mocks.registerClient.mockResolvedValue({
      client_id: 'web_test',
      client_secret: 'sk_test',
    });
    mocks.fetchM2MToken.mockResolvedValue({ accessToken: 'm2m-token', expiresIn: 3600 });
  });

  afterEach(() => {
    restoreEnv();
  });

  it('registers a client and exchanges it for an M2M token', async () => {
    await expect(getMarketAccessToken()).resolves.toBe('m2m-token');

    expect(mocks.registerClient).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'prj_test' }),
    );
    expect(mocks.fetchM2MToken).toHaveBeenCalledTimes(1);
  });

  it('reuses the token it already holds instead of registering again', async () => {
    await getMarketAccessToken();
    await getMarketAccessToken();

    expect(mocks.registerClient).toHaveBeenCalledTimes(1);
    expect(mocks.fetchM2MToken).toHaveBeenCalledTimes(1);
  });

  it('shares one token request between concurrent callers', async () => {
    mocks.fetchM2MToken.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ accessToken: 'm2m-token', expiresIn: 3600 }), 10);
        }),
    );

    const tokens = await Promise.all([getMarketAccessToken(), getMarketAccessToken()]);

    expect(tokens).toEqual(['m2m-token', 'm2m-token']);
    expect(mocks.registerClient).toHaveBeenCalledTimes(1);
    expect(mocks.fetchM2MToken).toHaveBeenCalledTimes(1);
  });

  it('takes the client credentials from the environment when they are provided', async () => {
    process.env.MARKET_CLIENT_ID = 'env_client';
    process.env.MARKET_CLIENT_SECRET = 'env_secret';

    await expect(getMarketAccessToken()).resolves.toBe('m2m-token');
    expect(mocks.registerClient).not.toHaveBeenCalled();
  });

  it('does not keep hitting the market while it keeps failing', async () => {
    mocks.fetchM2MToken.mockRejectedValue(new Error('Token exchange failed: 401'));

    await expect(getMarketAccessToken()).rejects.toThrow('Token exchange failed');
    await expect(getMarketAccessToken()).rejects.toThrow('unavailable');

    expect(mocks.registerClient).toHaveBeenCalledTimes(1);
    expect(mocks.fetchM2MToken).toHaveBeenCalledTimes(1);
  });

  it('retries with fresh credentials after the cooldown', async () => {
    mocks.fetchM2MToken.mockRejectedValueOnce(new Error('Token exchange failed: 401'));

    await expect(getMarketAccessToken()).rejects.toThrow('Token exchange failed');

    // 冷却期结束后再次尝试，并重新注册客户端
    resetMarketTokenCache();
    mocks.fetchM2MToken.mockResolvedValueOnce({ accessToken: 'fresh-token', expiresIn: 3600 });

    await expect(getMarketAccessToken()).resolves.toBe('fresh-token');
    expect(mocks.registerClient).toHaveBeenCalledTimes(2);
  });
});
