const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.join(__dirname, "data");
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const DB_FILE = path.join(DATA_DIR, "db.json");
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "https://bamboo1.org";
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_BODY_BYTES = 15 * 1024 * 1024;

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function loadDB() {
  if (!fs.existsSync(DB_FILE)) {
    return { users: {}, sessions: {}, posts: [] };
  }
  return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
}

function saveDB(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function sendJSON(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(JSON.stringify(payload));
}

function readJSON(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function getAuthUser(req, db) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  const usernameKey = db.sessions[token];
  if (!usernameKey) return null;
  return db.users[usernameKey] || null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    });
    res.end();
    return;
  }

  try {
    if (req.method === "POST" && url.pathname === "/api/signup") {
      const body = await readJSON(req);
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      if (username.length < 2 || username.length > 24 || password.length < 4) {
        sendJSON(res, 400, {
          error: "Username must be 2-24 chars and password 4+ chars.",
        });
        return;
      }
      const db = loadDB();
      const key = username.toLowerCase();
      if (db.users[key]) {
        sendJSON(res, 409, { error: "That username is already taken." });
        return;
      }
      const { salt, hash } = hashPassword(password);
      db.users[key] = { key, displayName: username, salt, hash };
      const token = crypto.randomBytes(32).toString("hex");
      db.sessions[token] = key;
      saveDB(db);
      sendJSON(res, 201, { token, username });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/login") {
      const body = await readJSON(req);
      const username = String(body.username || "").trim();
      const password = String(body.password || "");
      const db = loadDB();
      const rec = db.users[username.toLowerCase()];
      if (!rec) {
        sendJSON(res, 401, { error: "Account not found." });
        return;
      }
      const { hash } = hashPassword(password, rec.salt);
      const match = crypto.timingSafeEqual(
        Buffer.from(hash, "hex"),
        Buffer.from(rec.hash, "hex")
      );
      if (!match) {
        sendJSON(res, 401, { error: "Wrong password." });
        return;
      }
      const token = crypto.randomBytes(32).toString("hex");
      db.sessions[token] = rec.key;
      saveDB(db);
      sendJSON(res, 200, { token, username: rec.displayName });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/logout") {
      const header = req.headers.authorization || "";
      if (header.startsWith("Bearer ")) {
        const token = header.slice(7).trim();
        const db = loadDB();
        delete db.sessions[token];
        saveDB(db);
      }
      sendJSON(res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/posts") {
      const db = loadDB();
      const user = getAuthUser(req, db);
      if (!user) {
        sendJSON(res, 401, { error: "Please log in first." });
        return;
      }
      sendJSON(res, 200, { posts: db.posts });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/posts") {
      const db = loadDB();
      const user = getAuthUser(req, db);
      if (!user) {
        sendJSON(res, 401, { error: "Please log in first." });
        return;
      }
      const body = await readJSON(req);
      const text = String(body.text || "").trim().slice(0, 1000);
      let fileId = null;
      let fileName = null;
      let fileSize = 0;

      if (body.fileData && body.fileName) {
        const cleanName = path.basename(String(body.fileName)).slice(0, 120);
        const buf = Buffer.from(String(body.fileData), "base64");
        if (buf.length > MAX_FILE_BYTES) {
          sendJSON(res, 413, { error: "File must be 10 MB or smaller." });
          return;
        }
        fileId = crypto.randomUUID();
        fileName = cleanName || "file";
        fileSize = buf.length;
        fs.writeFileSync(path.join(UPLOADS_DIR, fileId), buf);
      }

      if (!text && !fileId) {
        sendJSON(res, 400, { error: "Write a message or choose a file." });
        return;
      }

      const post = {
        id: crypto.randomUUID(),
        author: user.displayName,
        text,
        fileId,
        fileName,
        fileSize,
        createdAt: Date.now(),
      };
      db.posts.push(post);
      saveDB(db);
      sendJSON(res, 201, { post });
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/files/")) {
      const fileId = path.basename(url.pathname.slice("/api/files/".length));
      const db = loadDB();
      const post = db.posts.find((p) => p.fileId === fileId);
      const fullPath = path.join(UPLOADS_DIR, fileId);
      if (!post || !fs.existsSync(fullPath)) {
        sendJSON(res, 404, { error: "File not found." });
        return;
      }
      const safeName = (post.fileName || "download").replace(/["\r\n]/g, "_");
      res.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "X-Content-Type-Options": "nosniff",
        "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      });
      fs.createReadStream(fullPath).pipe(res);
      return;
    }

    sendJSON(res, 404, { error: "Not found." });
  } catch (err) {
    sendJSON(res, 500, { error: err.message || "Server error." });
  }
});

server.listen(PORT, () => {
  console.log(`Bamboo Forms server listening on port ${PORT}`);
});
