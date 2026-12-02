import { CURRENT_VERSION, isDesktop } from '@lobechat/const';
import { MarketSDK } from '@lobehub/market-sdk';
import debug from 'debug';

const log = debug('lobe-server:discover:market-token');

/** renew the token one minute before it actually expires */
const TOKEN_REFRESH_MARGIN_MS = 60 * 1000;

/** do not hammer the market API when the token cannot be obtained */
const TOKEN_FAILURE_COOLDOWN_MS = 30 * 1000;

export interface MarketClientCredentials {
  clientId: string;
  clientSecret: string;
}

interface MarketTokenCache {
  accessToken?: string;
  credentials?: MarketClientCredentials;
  expiresAt?: number;
  failedAt?: number;
  pending?: Promise<string>;
}

/**
 * The market API rejects anonymous requests with `401 Missing bearer token`, so every server-side
 * market call needs an M2M access token. Those tokens are issued to registered clients only, and
 * `DiscoverService` is constructed per request, so the credentials and the token they issue are
 * cached here, outside the service instance, and reused by later requests served by the same
 * server instance.
 */
const cache: MarketTokenCache = {};

/** test helper: forget everything that was cached */
export const resetMarketTokenCache = () => {
  cache.accessToken = undefined;
  cache.credentials = undefined;
  cache.expiresAt = undefined;
  cache.failedAt = undefined;
  cache.pending = undefined;
};

const getMarketBaseURL = () => process.env.MARKET_BASE_URL;

/**
 * A stable identifier for this deployment keeps the client credentials reusable across cold
 * starts: registering with the same device id returns the client that was already registered.
 */
export const resolveDeviceId = async (): Promise<string> => {
  // 1. Vercel 环境下使用 VERCEL_PROJECT_ID
  if (process.env.VERCEL_PROJECT_ID) {
    return process.env.VERCEL_PROJECT_ID;
  }

  // 2. 桌面端使用 machine-id
  if (isDesktop) {
    try {
      const { machineId } = await import('node-machine-id');
      return await machineId();
    } catch (error) {
      console.error('Failed to get machine-id:', error);
    }
  }

  return 'unknown-device';
};

const registerClient = async (): Promise<MarketClientCredentials> => {
  // deployments can pin their own market client instead of registering one at runtime
  const { MARKET_CLIENT_ID, MARKET_CLIENT_SECRET } = process.env;
  if (MARKET_CLIENT_ID && MARKET_CLIENT_SECRET) {
    log('using market client credentials from environment');
    return { clientId: MARKET_CLIENT_ID, clientSecret: MARKET_CLIENT_SECRET };
  }

  const market = new MarketSDK({ baseURL: getMarketBaseURL() });
  const { client_id, client_secret } = await market.registerClient({
    clientName: `LobeHub Server ${isDesktop ? 'Desktop' : 'Web'}`,
    clientType: isDesktop ? 'desktop' : 'web',
    deviceId: await resolveDeviceId(),
    platform: isDesktop ? process.platform : 'server',
    version: CURRENT_VERSION,
  });

  if (!client_id || !client_secret) {
    throw new Error('market client registration returned no credentials');
  }

  log('market client registered: %s', client_id);
  return { clientId: client_id, clientSecret: client_secret };
};

/**
 * Returns a usable M2M access token for the market API, registering a client and exchanging its
 * credentials for a token when needed. Concurrent callers share the same request.
 */
export const getMarketAccessToken = async (): Promise<string> => {
  const now = Date.now();

  if (cache.accessToken && cache.expiresAt && cache.expiresAt - TOKEN_REFRESH_MARGIN_MS > now) {
    return cache.accessToken;
  }

  if (cache.pending) return cache.pending;

  if (cache.failedAt && now - cache.failedAt < TOKEN_FAILURE_COOLDOWN_MS) {
    throw new Error('market access token is unavailable, retry later');
  }

  const pending = (async () => {
    try {
      const credentials = cache.credentials ?? (await registerClient());
      cache.credentials = credentials;

      const tokenMarket = new MarketSDK({
        baseURL: getMarketBaseURL(),
        clientId: credentials.clientId,
        clientSecret: credentials.clientSecret,
      });
      const { accessToken, expiresIn } = await tokenMarket.fetchM2MToken();

      if (!accessToken) {
        throw new Error('market token endpoint returned no access token');
      }

      cache.accessToken = accessToken;
      cache.expiresAt = Date.now() + (expiresIn || 3600) * 1000;
      cache.failedAt = undefined;
      log('market access token acquired, expiresIn=%s', expiresIn);

      return accessToken;
    } catch (error) {
      // the credentials may have been revoked, so register again on the next attempt
      cache.accessToken = undefined;
      cache.credentials = undefined;
      cache.expiresAt = undefined;
      cache.failedAt = Date.now();
      console.error('[discover] failed to acquire market access token:', error);
      throw error;
    }
  })();

  cache.pending = pending;

  try {
    return await pending;
  } finally {
    if (cache.pending === pending) cache.pending = undefined;
  }
};
