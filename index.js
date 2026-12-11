import express from "express";
import http from "http";
import cors from "cors";
import { Server } from "socket.io";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: "1mb" }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, methods: ["GET", "POST"] },
  maxHttpBufferSize: 1e6
});

const PORT = process.env.PORT || 3001;
const TEACHER_PIN = process.env.TEACHER_PIN || "change-this-demo-pin";
const PALETTE = [
  "#2563EB", "#DC2626", "#059669", "#9333EA", "#EA580C",
  "#DB2777", "#0891B2", "#CA8A04", "#4F46E5", "#65A30D",
  "#0F766E", "#7C3AED", "#B45309", "#BE185D", "#0369A1",
  "#4D7C0F", "#C2410C", "#6D28D9", "#0E7490", "#A21CAF",
  "#15803D", "#9A3412", "#1D4ED8", "#A16207", "#0F766E",
  "#9333EA", "#B91C1C", "#047857", "#7E22CE", "#C026D3"
];

// In-memory demo state. Replace with database persistence before production.
const rooms = new Map();

function getRoom(classId) {
  if (!rooms.has(classId)) {
    rooms.set(classId, { strokes: [], participants: new Map(), locked: false });
  }
  return rooms.get(classId);
}
function safeClassId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{3,32}$/.test(value);
}
function safeText(value, max = 24) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function isTeacher(socket, classId) {
  return socket.data.role === "teacher" && socket.data.classId === classId;
}
function isMember(socket, classId) {
  return socket.data.classId === classId && socket.data.role;
}

app.get("/health", (_req, res) => res.json({ ok: true, service: "smart-board" }));

io.on("connection", (socket) => {
  socket.on("class:join", (payload = {}, callback = () => {}) => {
    const classId = safeText(payload.classId, 32);
    const nickname = safeText(payload.nickname, 24);
    const role = payload.role === "teacher" ? "teacher" : "student";

    if (!safeClassId(classId) || !nickname) {
      return callback({ ok: false, error: "کد کلاس یا نام نمایشی معتبر نیست." });
    }
    if (role === "teacher" && payload.pin !== TEACHER_PIN) {
      return callback({ ok: false, error: "رمز مربی صحیح نیست." });
    }

    const room = getRoom(classId);
    if (role === "student" && room.participants.size >= 30 && !room.participants.has(socket.id)) {
      return callback({ ok: false, error: "ظرفیت آزمایشی کلاس تکمیل است." });
    }

    socket.join(classId);
    socket.data.classId = classId;
    socket.data.role = role;
    socket.data.nickname = nickname;

    let participant = {
      id: socket.id,
      nickname,
      role,
      color: role === "teacher" ? "#172554" :
        PALETTE[room.participants.size % PALETTE.length]
    };
    room.participants.set(socket.id, participant);

    callback({
      ok: true,
      participant,
      participants: [...room.participants.values()],
      strokes: room.strokes,
      locked: room.locked
    });
    io.to(classId).emit("participants:update", [...room.participants.values()]);
  });

  socket.on("stroke:add", (stroke) => {
    const classId = socket.data.classId;
    if (!classId || !isMember(socket, classId)) return;
    const room = getRoom(classId);
    if (room.locked && !isTeacher(socket, classId)) return;
    if (!stroke || typeof stroke.id !== "string" ||
        !Array.isArray(stroke.points) || stroke.points.length > 5000) return;

    const participant = room.participants.get(socket.id);
    const clean = {
      id: stroke.id.slice(0, 80),
      ownerId: socket.id,
      ownerName: participant.nickname,
      color: participant.color,
      width: Math.min(Math.max(Number(stroke.width) || 4, 1), 24),
      points: stroke.points.slice(0, 5000).map(p => [
        Math.min(Math.max(Number(p[0]) || 0, 0), 1),
        Math.min(Math.max(Number(p[1]) || 0, 0), 1)
      ])
    };
    const index = room.strokes.findIndex(s => s.id === clean.id);
    if (index >= 0) {
      if (room.strokes[index].ownerId !== socket.id && !isTeacher(socket, classId)) return;
      room.strokes[index] = clean;
    } else {
      room.strokes.push(clean);
    }
    io.to(classId).emit("stroke:upsert", clean);
  });

  socket.on("stroke:delete", (strokeId) => {
    const classId = socket.data.classId;
    if (!classId || !isMember(socket, classId)) return;
    const room = getRoom(classId);
    const stroke = room.strokes.find(s => s.id === strokeId);
    if (!stroke || (stroke.ownerId !== socket.id && !isTeacher(socket, classId))) return;
    room.strokes = room.strokes.filter(s => s.id !== strokeId);
    io.to(classId).emit("stroke:remove", strokeId);
  });

  socket.on("board:lock", (locked) => {
    const classId = socket.data.classId;
    if (!classId || !isTeacher(socket, classId)) return;
    const room = getRoom(classId);
    room.locked = Boolean(locked);
    io.to(classId).emit("board:locked", room.locked);
  });

  socket.on("board:clear", () => {
    const classId = socket.data.classId;
    if (!classId || !isTeacher(socket, classId)) return;
    getRoom(classId).strokes = [];
    io.to(classId).emit("board:cleared");
  });

  socket.on("disconnect", () => {
    const classId = socket.data.classId;
    if (!classId) return;
    const room = getRoom(classId);
    room.participants.delete(socket.id);
    io.to(classId).emit("participants:update", [...room.participants.values()]);
  });
});

if (process.env.NODE_ENV === "production") {
  const dist = path.join(__dirname, "../dist");
  app.use(express.static(dist));
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

server.listen(PORT, () => {
  console.log(`Smart Board server running on http://localhost:${PORT}`);
});
