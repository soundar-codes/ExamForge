import http from "http";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import Redis from "ioredis";
import { jwtVerify } from "jose";

const PORT = Number(process.env.PORT || process.env.REALTIME_PORT || 3001);
const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const ACCESS_SECRET = new TextEncoder().encode(
  process.env.JWT_ACCESS_SECRET || "dev-access-secret-change-in-production-min-32-chars"
);
const ALLOWED_ORIGINS = Array.from(
  new Set(
    [
      ...(process.env.CORS_ORIGINS || process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()),
      process.env.NEXT_PUBLIC_APP_URL?.trim() || "",
      ...(process.env.NODE_ENV !== "production" ? ["http://localhost:3000", "http://127.0.0.1:3000"] : []),
    ].filter(Boolean)
  )
);

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "realtime" }));
    return;
  }
  res.writeHead(404);
  res.end();
});

const io = new Server(server, {
  transports: ["websocket", "polling"],
  pingInterval: 25000,
  pingTimeout: 20000,
  cors: {
    origin: (origin, callback) => {
      if (!origin || ALLOWED_ORIGINS.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      }
    },
    credentials: true,
  },
});

const redisOpts = {
  maxRetriesPerRequest: null as null,
  connectTimeout: 5000,
  ...(REDIS_URL.startsWith("rediss://") ? { tls: {} } : {}),
};
const pubClient = new Redis(REDIS_URL, redisOpts);
const subClient = pubClient.duplicate();
const eventSub = pubClient.duplicate();

io.adapter(createAdapter(pubClient, subClient));

// Authenticate every socket connection via httpOnly cookie or auth.token
io.use(async (socket, next) => {
  try {
    const cookies = parseCookies(socket.handshake.headers.cookie);
    const token =
      (socket.handshake.auth?.token as string | undefined) ||
      cookies["exam_access_token"];

    if (!token) {
      return next(new Error("Unauthorized: missing token"));
    }

    const { payload } = await jwtVerify(token, ACCESS_SECRET);
    socket.data.user = {
      sub: String(payload.sub),
      email: String(payload.email),
      role: String(payload.role),
      fullName: String(payload.fullName),
    };
    next();
  } catch {
    next(new Error("Unauthorized: invalid token"));
  }
});

io.on("connection", (socket) => {
  const user = socket.data.user as { sub: string; role: string; fullName: string };
  socket.join(`user:${user.sub}`);
  if (user.role === "ADMIN") {
    socket.join("role:ADMIN");
  }

  socket.on("exam:join", (data: { examId: string; attemptId?: string }) => {
    if (!data?.examId) return;
    socket.join(`exam:${data.examId}`);

    if (user.role === "ADMIN" || user.role === "TEACHER") {
      socket.join(`exam:${data.examId}:monitors`);
    }

    if (data.attemptId) {
      socket.join(`attempt:${data.attemptId}`);
      socket.data.examId = data.examId;
      socket.data.attemptId = data.attemptId;
      io.to(`exam:${data.examId}:monitors`).emit("student:status", {
        attemptId: data.attemptId,
        userId: user.sub,
        fullName: user.fullName,
        online: true,
        ts: Date.now(),
      });
    }
  });

  socket.on("student:heartbeat", (data: { examId: string; attemptId: string; currentQuestionIndex?: number; answeredCount?: number }) => {
    if (!data?.examId || !data?.attemptId) return;
    io.to(`exam:${data.examId}:monitors`).emit("student:status", {
      attemptId: data.attemptId,
      userId: user.sub,
      fullName: user.fullName,
      online: true,
      currentQuestionIndex: data.currentQuestionIndex,
      answeredCount: data.answeredCount,
      ts: Date.now(),
    });
  });

  socket.on("disconnect", () => {
    const { examId, attemptId } = socket.data as { examId?: string; attemptId?: string };
    if (examId && attemptId) {
      io.to(`exam:${examId}:monitors`).emit("student:status", {
        attemptId,
        userId: user.sub,
        fullName: user.fullName,
        online: false,
        ts: Date.now(),
      });
    }
  });
});

// Bridge Redis Pub/Sub events from API routes and BullMQ worker to Socket.IO rooms
eventSub.subscribe("realtime:emit", (err) => {
  if (err) console.error("Failed to subscribe to realtime:emit:", err);
});

eventSub.on("message", (_channel, message) => {
  try {
    const { room, event, data } = JSON.parse(message) as {
      room: string;
      event: string;
      data: unknown;
    };
    if (room && event) {
      io.to(room).emit(event, data);
    }
  } catch (e) {
    console.error("Invalid realtime:emit payload:", e);
  }
});

server.listen(PORT, () => {
  console.log(`[realtime] Socket.IO server listening on port ${PORT}`);
});

async function shutdown() {
  console.log("[realtime] Shutting down...");
  io.close();
  await Promise.allSettled([pubClient.quit(), subClient.quit(), eventSub.quit()]);
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
