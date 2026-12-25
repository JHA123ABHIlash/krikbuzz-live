
import WebSocket from "ws";

const API = "http://127.0.0.1:3001";
const WS = "ws://127.0.0.1:3001/ws?matchId=demo&since=";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function latestSequence() {
  const response = await fetch(`${API}/api/matches/demo/balls?since=0`);
  if (!response.ok) throw new Error(`API error: ${response.status}`);

  const data = await response.json();
  if (!data.balls?.length) throw new Error("No balls found");

  return data.balls.at(-1).seq;
}

function collectBalls(since, count, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WS + since);
    const received = [];
    let done = false;

    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      ws.terminate();
      reject(new Error("Timed out waiting for balls"));
    }, timeoutMs);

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
          ws.terminate();
          resolve(received);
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

async function main() {
  console.log("--- Initial connection ---");

  const start = await latestSequence();
  console.log("Starting sequence:", start);

  const initial = await collectBalls(start, 2);
  const last = initial.at(-1);

  console.log("Initial balls:", initial);

  console.log("\n--- Disconnect for 8 seconds ---");
  await sleep(8000);

  const missedResponse = await fetch(
    `${API}/api/matches/demo/balls?since=${last}`
  );

  if (!missedResponse.ok) {
    throw new Error(`Replay API error: ${missedResponse.status}`);
  }

  const missedData = await missedResponse.json();
  const expectedReplay = missedData.balls.map(ball => ball.seq);

  if (expectedReplay.length === 0 || expectedReplay.length >= 100) {
    throw new Error("Replay count invalid or API limit reached");
  }

  console.log("Expected replay:", expectedReplay.length);

  console.log("\n--- Reconnect and collect replay + live ---");

  // Replay all missed balls, then collect 5 additional live balls.
  const totalExpected = expectedReplay.length + 5;
  const received = await collectBalls(last, totalExpected);

  const replayed = received.slice(0, expectedReplay.length);
  const live = received.slice(expectedReplay.length);

  const replayCorrect =
    JSON.stringify(replayed) === JSON.stringify(expectedReplay);

  const liveCountCorrect = live.length === 5;

  const unique = new Set(received).size === received.length;

  const noGaps = received.every(
    (seq, i) => i === 0 || seq === received[i - 1] + 1
  );

  console.log("Replayed balls:", replayed.length);
  console.log("New live balls:", live);
  console.log("Replay correct:", replayCorrect);
  console.log("Live delivery:", liveCountCorrect);
  console.log("No duplicates:", unique);
  console.log("No gaps:", noGaps);

  if (replayCorrect && liveCountCorrect && unique && noGaps) {
    console.log("\nRESULT: PASS");
  } else {
    console.log("\nRESULT: FAIL");
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error("TEST ERROR:", err);
  process.exitCode = 1;
});
