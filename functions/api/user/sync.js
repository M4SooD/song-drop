// Cloudflare Pages Function: Cross-Device User Cloud Sync (SONGDROP_KV)
// Authenticated via Telegram WebApp initData HMAC-SHA256 OR verified 1-Tap session token.

import { getAllowedOrigin, verifyInitData } from '../../_shared/auth.js';

const MAX_PAYLOAD_BYTES = 256 * 1024; // 256 KB safety cap per user
const MAX_TRACK_STATS_KEYS = 5000;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function corsHeaders(request, env) {
  return {
    'Access-Control-Allow-Origin': getAllowedOrigin(request, env),
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Telegram-Init-Data, Authorization',
    'Vary': 'Origin',
  };
}

function jsonRes(request, body, status = 200, env = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request, env),
    },
  });
}

async function resolveAuthenticatedUserId(request, env) {
  const initData = request.headers.get('X-Telegram-Init-Data') || '';
  if (initData && env.BOT_TOKEN) {
    const user = await verifyInitData(initData, env.BOT_TOKEN);
    if (user?.id) return String(user.id);
  }
  const authHeader = request.headers.get('Authorization') || '';
  if (authHeader.startsWith('Bearer ') && env.SONGDROP_KV) {
    const token = authHeader.slice(7).trim();
    if (token.length >= 16) {
      const raw = await env.SONGDROP_KV.get(`user_session:${token}`);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          const uid = parsed?.user_id ?? parsed?.user?.id;
          if (uid) return String(uid);
        } catch {
          // ignore malformed session
        }
      }
    }
  }
  return null;
}

function sanitizeTrackStats(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const clean = {};
  let count = 0;
  for (const [key, val] of Object.entries(raw)) {
    if (count >= MAX_TRACK_STATS_KEYS) break;
    if (typeof key !== 'string' || !key || key.length > 80 || FORBIDDEN_KEYS.has(key)) continue;
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const plays = Number(val.plays);
    const skips = Number(val.skips);
    const lastPlayedAt = Number(val.lastPlayedAt);
    clean[key] = {
      plays: Number.isFinite(plays) && plays > 0 ? Math.floor(plays) : 0,
      skips: Number.isFinite(skips) && skips > 0 ? Math.floor(skips) : 0,
      lastPlayedAt: Number.isFinite(lastPlayedAt) && lastPlayedAt > 0 ? Math.floor(lastPlayedAt) : 0,
    };
    count += 1;
  }
  return clean;
}

function validateSyncPayload(body) {
  if (!body || typeof body !== 'object') return null;
  if (!Array.isArray(body.favorites) || !Array.isArray(body.personalPlaylists)) return null;
  if (!Array.isArray(body.dailyStamps) || !Array.isArray(body.recentPlaylists)) return null;
  return {
    favorites: body.favorites.filter((id) => typeof id === 'string').slice(0, 5000),
    pinnedRooms: Array.isArray(body.pinnedRooms)
      ? body.pinnedRooms.filter((r) => typeof r === 'string').slice(0, 24)
      : [],
    personalPlaylists: body.personalPlaylists
      .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.trackIds))
      .slice(0, 100)
      .map((p) => ({
        id: p.id.slice(0, 64),
        name: p.name.slice(0, 100),
        trackIds: p.trackIds.filter((id) => typeof id === 'string').slice(0, 1000),
        createdAt: Number(p.createdAt) || Date.now(),
        updatedAt: Number(p.updatedAt) || Date.now(),
      })),
    dailyStamps: body.dailyStamps.filter((d) => typeof d === 'string').slice(-365),
    recentPlaylists: body.recentPlaylists.filter((p) => typeof p === 'string').slice(0, 12),
    tasteProfile:
      body.tasteProfile && typeof body.tasteProfile === 'object'
        ? {
            version: 2,
            trackStats: sanitizeTrackStats(body.tasteProfile.trackStats),
            blindReveals: Number(body.tasteProfile.blindReveals) || 0,
            dailyStamps: Number(body.tasteProfile.dailyStamps) || 0,
          }
        : { version: 2, trackStats: {}, blindReveals: 0, dailyStamps: 0 },
    updatedAt: Date.now(),
  };
}

export async function onRequestOptions({ request, env }) {
  return new Response(null, { status: 204, headers: corsHeaders(request, env) });
}

export async function onRequestGet({ request, env }) {
  if (!env?.SONGDROP_KV) return jsonRes(request, { ok: false, error: 'KV unavailable' }, 500, env);
  const userId = await resolveAuthenticatedUserId(request, env);
  if (!userId) return jsonRes(request, { ok: false, error: 'Unauthorized' }, 401, env);

  const raw = await env.SONGDROP_KV.get(`user_sync:${userId}`);
  if (!raw) return jsonRes(request, { ok: true, data: null }, 200, env);
  try {
    return jsonRes(request, { ok: true, data: JSON.parse(raw) }, 200, env);
  } catch {
    return jsonRes(request, { ok: true, data: null }, 200, env);
  }
}

export async function onRequestPut({ request, env }) {
  if (!env?.SONGDROP_KV) return jsonRes(request, { ok: false, error: 'KV unavailable' }, 500, env);
  const userId = await resolveAuthenticatedUserId(request, env);
  if (!userId) return jsonRes(request, { ok: false, error: 'Unauthorized' }, 401, env);

  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_PAYLOAD_BYTES) {
    return jsonRes(request, { ok: false, error: 'Payload too large' }, 413, env);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return jsonRes(request, { ok: false, error: 'Invalid JSON' }, 400, env);
  }
  const clean = validateSyncPayload(parsed);
  if (!clean) {
    return jsonRes(request, { ok: false, error: 'Invalid sync schema' }, 400, env);
  }

  await env.SONGDROP_KV.put(`user_sync:${userId}`, JSON.stringify(clean));
  return jsonRes(request, { ok: true, updatedAt: clean.updatedAt }, 200, env);
}

export async function onRequestDelete({ request, env }) {
  if (!env?.SONGDROP_KV) return jsonRes(request, { ok: false, error: 'KV unavailable' }, 500, env);
  const userId = await resolveAuthenticatedUserId(request, env);
  if (!userId) return jsonRes(request, { ok: false, error: 'Unauthorized' }, 401, env);

  if (typeof env.SONGDROP_KV.delete === 'function') {
    await env.SONGDROP_KV.delete(`user_sync:${userId}`);
  }
  return jsonRes(request, { ok: true, deleted: true }, 200, env);
}
