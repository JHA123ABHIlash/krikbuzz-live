
import WebSocket from "ws";

const API = "http://127.0.0.1:3001";
const WS = "ws://127.0.0.1:3001/ws?matchId=demo&since=";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getLatestSequence() {
  const response = await fetch(`${API}/api/matches/demo/balls?since=0`);

  if (!response.ok) {
    throw new Error(`Latest balls API failed: ${response.status}`);
  }

  const data = await response.json();
  const balls = data.balls ?? [];

  if (balls.length === 0) {
    throw new Error("No balls available for demo match");
  }

  return balls.at(-1).seq;
}

function connect(since, count) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS + since);
    const received = [];
    let done = false;

    const startedAt = Date.now();

    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      ws.terminate();
      reject(new Error("WebSocket replay timeout"));
    }, 30000);

    ws.on("open", () => console.log("CONNECTED"));

    ws.on("message", data => {
      if (done) return;

      try {
        const msg = JSON.parse(data.toString());

        if (msg.type !== "ball") return;

        received.push(msg.seq);

        if (received.length === count) {
          done = true;
          clearTimeout(timer);

          const duration = Date.now() - startedAt;

          ws.terminate();
          resolve({ received, duration });
        }
      } catch (err) {
        done = true;
        clearTimeout(timer);
        ws.terminate();
        reject(err);
      }
    });

    ws.on("error", err => {
      if (done) return;

      done = true;
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function getMissedBalls(lastSeq) {
  const response = await fetch(
    `${API}/api/matches/demo/balls?since=${lastSeq}`
  );

  if (!response.ok) {
    throw new Error(`Replay API failed: ${response.status}`);
  }

  const data = await response.json();
  return data.balls ?? [];
}

async function main() {
  // Start from the latest persisted sequence, not matches[].since.
  const startSeq = await getLatestSequence();

  console.log("Starting sequence:", startSeq);

  console.log("\n--- Initial connection ---");

  const first = await connect(startSeq, 2);
  const last = first.received[1];

  console.log("Initial balls:", first.received);
  console.log("Disconnect after:", last);

  console.log("\n--- Disconnect period: 8 seconds ---");

  const disconnectStart = Date.now();
  await sleep(8000);
  const disconnectDuration = Date.now() - disconnectStart;

  console.log("Actual disconnect duration:", disconnectDuration, "ms");

  const missedBalls = await getMissedBalls(last);
  const expected = missedBalls.map(ball => ball.seq);

  console.log("Missed balls count:", expected.length);

  if (expected.length === 0) {
    console.log("No missed balls. Test inconclusive.");
    return;
  }

  if (expected.length >= 100) {
    throw new Error(
      "Replay may exceed API limit of 100. Test result is inconclusive."
    );
  }

  console.log("First missed seq:", expected[0]);
  console.log("Last missed seq:", expected.at(-1));

  console.log("\n--- Reconnecting ---");

  const replay = await connect(last, expected.length);
  const replayed = replay.received;

  const correct =
    JSON.stringify(expected) === JSON.stringify(replayed);

  const unique =
    new Set(replayed).size === replayed.length;

  const ordered = replayed.every(
    (value, index) =>
      index === 0 || value === replayed[index - 1] + 1
  );

  console.log("Replay duration:", replay.duration, "ms");
  console.log("Correct replay:", correct);
  console.log("No duplicates:", unique);
  console.log("No gaps:", ordered);

  if (correct && unique && ordered) {
    console.log("RESULT: PASS");
  } else {
    console.log("RESULT: FAIL");
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error("TEST ERROR:", err);
  process.exitCode = 1;
});
