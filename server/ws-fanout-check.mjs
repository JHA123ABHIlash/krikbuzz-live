import WebSocket from 'ws';

const START_SEQ = 51164;
const localApi = 'http://127.0.0.1:3001';

const response = await fetch(
  `${localApi}/api/matches/demo/balls?since=${START_SEQ}`
);
const data = await response.json();

const since = data.balls.length
  ? data.balls[data.balls.length - 1].seq
  : START_SEQ;

console.log('Starting sequence:', since);

const urls = {
  LOCAL: `ws://127.0.0.1:3001/ws?matchId=demo&since=${since}`,
  RENDER: `wss://krikbuzz-live-uoxv.onrender.com/ws?matchId=demo&since=${since}`
};

const results = { LOCAL: [], RENDER: [] };

function connect(name, url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);

    const timeout = setTimeout(
      () => reject(new Error(`${name} connection timeout`)),
      30000
    );

    ws.on('open', () => {
      clearTimeout(timeout);
      console.log(`${name}: CONNECTED`);
      resolve(ws);
    });

    ws.on('message', raw => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') results[name].push(msg.seq);
    });

    ws.on('error', err => {
      console.error(`${name} error:`, err.message);
    });
  });
}

const local = await connect('LOCAL', urls.LOCAL);
const render = await connect('RENDER', urls.RENDER);

console.log('Collecting live events for 15 seconds...');
await new Promise(resolve => setTimeout(resolve, 15000));

local.close();
render.close();

console.log('\nLOCAL sequences:', results.LOCAL);
console.log('RENDER sequences:', results.RENDER);

const same =
  results.LOCAL.length > 0 &&
  JSON.stringify(results.LOCAL) === JSON.stringify(results.RENDER);

console.log('\nRESULT:', same ? 'PASS' : 'CHECK REQUIRED');
