import * as adminHandler from '../functions/api/admin.js';
import * as telegramAuthHandler from '../functions/api/auth/telegram.js';
import * as coverHandler from '../functions/api/cover.js';
import * as healthHandler from '../functions/api/health.js';
import * as lyricsHandler from '../functions/api/lyrics.js';
import * as newTracksHandler from '../functions/api/new-tracks.js';
import * as sendTrackHandler from '../functions/api/send-track.js';
import * as streamHandler from '../functions/api/stream.js';
import * as userSyncHandler from '../functions/api/user/sync.js';
import * as webhookHandler from '../functions/api/webhook.js';
import * as dropTrackHandler from '../functions/d/t/[id].js';

interface PagesFunctionContext {
  request: Request;
  env: Env;
  params: Record<string, string>;
  waitUntil: (promise: Promise<unknown>) => void;
}

interface PagesFunctionModule {
  onRequest?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestGet?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestPost?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestPut?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestDelete?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestOptions?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestHead?: (context: PagesFunctionContext) => Response | Promise<Response>;
}

interface Env {
  ASSETS: { fetch: (input: Request | URL | string) => Promise<Response> };
  SONGDROP_KV?: unknown;
  [key: string]: unknown;
}

const API_ROUTES: Record<string, PagesFunctionModule> = {
  '/api/admin': adminHandler,
  '/api/auth/telegram': telegramAuthHandler,
  '/api/cover': coverHandler,
  '/api/health': healthHandler,
  '/api/lyrics': lyricsHandler,
  '/api/new-tracks': newTracksHandler,
  '/api/send-track': sendTrackHandler,
  '/api/stream': streamHandler,
  '/api/user/sync': userSyncHandler,
  '/api/webhook': webhookHandler,
};

async function dispatchHandler(
  mod: PagesFunctionModule,
  context: PagesFunctionContext,
): Promise<Response> {
  const method = context.request.method.toUpperCase();
  if (method === 'GET' && mod.onRequestGet) return mod.onRequestGet(context);
  const headHandler = mod.onRequestHead ?? mod.onRequestGet;
  if (method === 'HEAD' && headHandler) return headHandler(context);
  if (method === 'POST' && mod.onRequestPost) return mod.onRequestPost(context);
  if (method === 'PUT' && mod.onRequestPut) return mod.onRequestPut(context);
  if (method === 'DELETE' && mod.onRequestDelete) return mod.onRequestDelete(context);
  if (method === 'OPTIONS' && mod.onRequestOptions) return mod.onRequestOptions(context);
  if (mod.onRequest) return mod.onRequest(context);
  return new Response('Method Not Allowed', { status: 405 });
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: { waitUntil: (promise: Promise<unknown>) => void },
  ): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
    const waitUntil = (promise: Promise<unknown>) => ctx.waitUntil(promise);

    try {
      const apiMod = API_ROUTES[pathname];
      if (apiMod) {
        return await dispatchHandler(apiMod, { request, env, params: {}, waitUntil });
      }

      if (pathname.startsWith('/d/t/')) {
        const id = pathname.slice('/d/t/'.length);
        if (id && !id.includes('/')) {
          return await dispatchHandler(dropTrackHandler, {
            request,
            env,
            params: { id },
            waitUntil,
          });
        }
      }

      return await env.ASSETS.fetch(request);
    } catch {
      return new Response(JSON.stringify({ ok: false, error: 'Internal server error' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }
  },
};
