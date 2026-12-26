import { Redis } from 'ioredis';

// REDIS_URL set: several server instances share events, rate limits and the simulator lock.
// Not set: everything runs in this one process.
const url = process.env.REDIS_URL;

function connect(commands: boolean) {
  // The command connection must never make a request wait for a dead Redis: with the offline queue off,
  // a command fails at once when Redis is unreachable (callers then answer 503 or skip the simulator tick).
  // The subscriber keeps the default queue so its subscription is restored when Redis comes back.
  const r = new Redis(url!, commands ? { enableOfflineQueue: false, commandTimeout: 1500 } : {});
  r.on('error', err => console.error('redis:', err.message));
  return r;
}

export const redis = url ? connect(true) : null;
export const subscriber = url ? connect(false) : null;
