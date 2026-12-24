
import Redis from 'ioredis';

const url = process.env.REDIS_URL;

if (!url) {
  console.log('REDIS_URL is missing');
  process.exit(1);
}

const parsed = new URL(url);

console.log('Protocol:', parsed.protocol);
console.log('Host:', parsed.hostname);
console.log('Port:', parsed.port);
console.log('Username present:', Boolean(parsed.username));
console.log('Password present:', Boolean(parsed.password));

const r = new Redis(url, {
  connectTimeout: 10000,
  maxRetriesPerRequest: 1,
  retryStrategy(times) {
    console.log('Retry attempt:', times);
    return times <= 3 ? 1000 : null;
  },
});

r.on('connect', () => console.log('TCP connected'));
r.on('ready', () => console.log('Redis READY'));
r.on('error', err => console.log('Redis error:', err.message));
r.on('close', () => console.log('Redis connection closed'));

try {
  await r.connect().catch(() => {});
  console.log('PING:', await r.ping());
} catch (err) {
  console.log('Final error:', err.message);
} finally {
  r.disconnect();
}
