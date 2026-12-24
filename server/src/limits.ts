import { redis } from './redis.js';

// Sliding window, atomic in Redis so every instance sees the same count. Returns seconds to wait, or 0 if allowed.
const LUA = `
local now, win, max = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - win)
if redis.call('ZCARD', KEYS[1]) >= max then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return math.ceil((tonumber(oldest[2]) + win - now) / 1000)
end
redis.call('ZADD', KEYS[1], now, now .. '-' .. math.random(1000000))
redis.call('PEXPIRE', KEYS[1], win)
return 0`;

const mem = new Map<string, number[]>();
setInterval(() => {
  const now = Date.now();
  for (const [k, t] of mem) if (t.every(x => now - x >= 60_000)) mem.delete(k);
}, 60_000).unref();

// export async function hit(key: string, max: number, windowMs: number): Promise<number> {
//   const now = Date.now();
//   if (redis) {
//     try { return Number(await redis.eval(LUA, 1, `rl:${key}`, now, windowMs, max)); }
//     catch (err) { console.error('rate limit store unavailable, using memory:', (err as Error).message); }
//   }
//   const times = (mem.get(key) ?? []).filter(t => now - t < windowMs);
//   if (times.length >= max) { mem.set(key, times); return Math.ceil((times[0] + windowMs - now) / 1000); }
//   mem.set(key, [...times, now]);
//   return 0;
// }


export async function hit(key: string, max: number, windowMs: number): Promise<number> {
  const now = Date.now();

  if (redis) {
    try {
      return Number(await redis.eval(
        LUA, 1, `rl:${key}`, now, windowMs, max
      ));
    } catch (err) {
      console.error('rate limit store unavailable:', (err as Error).message);
      throw new Error('Rate limit service unavailable');
    }
  }

  const times = (mem.get(key) ?? []).filter(t => now - t < windowMs);

  if (times.length >= max) {
    mem.set(key, times);
    return Math.ceil((times[0] + windowMs - now) / 1000);
  }

  mem.set(key, [...times, now]);
  return 0;
}