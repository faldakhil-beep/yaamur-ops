import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { registerOpsRoutes } from "../ops-tools";
import { ensureDailyTasks, ensurePlanRequests, markLateRequests } from "../ops-service";
import { registerLocalAuthRoutes } from "../local-auth";
import { sdk } from "./sdk";

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Register before the upload parser so password routes have a strict 8 KiB limit.
  registerLocalAuthRoutes(app, req => sdk.authenticateRequest(req));
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/platform/config.js", (_req, res) => {
    res
      .set("Cache-Control", "no-store")
      .type("application/javascript")
      .send(publicPlatformScript());
  });
  registerOAuthRoutes(app);
  registerOpsRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid PORT");
  server.on("error", error => {
    console.error("Server failed:", error.message);
    process.exit(1);
  });
  // Yaamur-Workspace local copy: loopback only (approved by owner 2026-11-30). The owner may
  // open it to the office network (2026-12-09) with LISTEN_HOST=0.0.0.0; nothing else accepted.
  const host = process.env.LISTEN_HOST === "0.0.0.0" ? "0.0.0.0" : "127.0.0.1";
  server.listen(port, host, () =>
    console.log(`Server listening on ${host}:${port}`)
  );
  // Recurring daily tasks: create today's tasks at start and re-check every 10 minutes
  // (idempotent), so a new day is picked up without a restart.
  if (process.env.DATABASE_URL) {
    const jobs: [string, () => Promise<number>][] = [
      ["Daily tasks created", ensureDailyTasks],
      ["Plan requests created", ensurePlanRequests],
      ["Late requests marked", markLateRequests],
    ];
    const tick = async () => {
      for (const [label, job] of jobs)
        await job()
          .then(n => n && console.log(`${label}: ${n}`))
          .catch(error => console.error(`${label}: failed:`, error?.message));
    };
    void tick();
    setInterval(tick, 10 * 60 * 1000).unref();
  }
}

startServer().catch(error => {
  console.error(error);
  process.exit(1);
});
