import { Redis } from 'ioredis';

// REDIS_URL set: several server instances share events, rate limits and the simulator lock.
// Not set: everything runs in this one process, exactly as before.
const url = process.env.REDIS_URL;
const connect = () => {
  const r = new Redis(url!, { maxRetriesPerRequest: 2 });
  r.on('error', err => console.error('redis:', err.message));
  return r;
};
export const redis = url ? connect() : null;
export const subscriber = url ? connect() : null;
