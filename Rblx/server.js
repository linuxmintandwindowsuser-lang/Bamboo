import { execFile, spawn } from "node:child_process";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.PORT || 8080);
const env = { ...process.env, DISPLAY: ":99" };

const ALLOWED_KEYS = new Set([
  "w", "a", "s", "d", "e", "q", " ",
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"
]);
const KEY_MAP = {
  " ": "space",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right"
};

let runner = null;
let idleTimer = null;

function ensureBrowserRunning() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (!runner) {
    runner = spawn("bash", ["/Rblx/start.sh"], { stdio: "inherit" });
    runner.on("exit", () => {
      runner = null;
    });
  }
}

function scheduleShutdownIfIdle(wss) {
  if (wss.clients.size > 0 || idleTimer) return;
  idleTimer = setTimeout(() => {
    if (wss.clients.size === 0 && runner) {
      runner.kill("SIGTERM");
    }
    idleTimer = null;
  }, 15000);
}

const wss = new WebSocketServer({ port: PORT });

wss.on("connection", (ws) => {
  ensureBrowserRunning();

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (
      msg.type === "move" &&
      Number.isInteger(msg.x) && msg.x >= 0 && msg.x <= 1280 &&
      Number.isInteger(msg.y) && msg.y >= 0 && msg.y <= 720
    ) {
      execFile("xdotool", ["mousemove", String(msg.x), String(msg.y)], { env });
    } else if (msg.type === "down" && [1, 2, 3].includes(msg.button)) {
      execFile("xdotool", ["mousedown", String(msg.button)], { env });
    } else if (msg.type === "up" && [1, 2, 3].includes(msg.button)) {
      execFile("xdotool", ["mouseup", String(msg.button)], { env });
    } else if ((msg.type === "keydown" || msg.type === "keyup") && ALLOWED_KEYS.has(msg.key)) {
      const mapped = KEY_MAP[msg.key] ?? msg.key;
      execFile("xdotool", [msg.type, mapped], { env });
    }
  });

  ws.on("close", () => scheduleShutdownIfIdle(wss));
});
