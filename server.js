"use strict";

const http = require("node:http");
const path = require("node:path");
const express = require("express");
const cookieParser = require("cookie-parser");
const compression = require("compression");

require("dotenv").config();

const loginRouter = require("./routes/loginRouter");
const dashboardRouter = require("./routes/dashboardRouter");
const salesRouter = require("./routes/salesRouter");
const locationRouter = require("./routes/locationRouter");
const posRouter = require("./routes/posRouter");
const inventoryRouter = require("./routes/inventoryRouter");
const purchaseRouter = require("./routes/purchaseRouter");
const expenseRouter = require("./routes/expenseRouter");
const reportRouter = require("./routes/reportRouter");
const adminRouter = require("./routes/adminRouter");
const hrRouter = require("./routes/hrRouter");
const chatRouter = require("./routes/chatRouter");
const securityRouter = require("./routes/securityRouter");
const { attachRealtime } = require("./realtime/socket");
const {
  resumePendingProductImports,
} = require("./controllers/productBulkController");
const {
  checkSupabaseHealth,
  describeError,
  isNetworkFailure,
} = require("./config/supabase");
const { requireAuth } = require("./middleware/auth");
const {
  PERMISSIONS,
  requirePermission,
  requirePagePermission,
  enforceLocationBoundary,
} = require("./middleware/authorization");
const {
  requestId,
  securityHeaders,
  verifyRequestOrigin,
  apiRateLimit,
  productionEnvironmentCheck,
} = require("./middleware/security");
const { auditAuthenticatedMutations } = require("./middleware/audit");
const { notifyInvoiceMonitoring } = require("./middleware/invoiceMonitoring");

const app = express();
const httpServer = http.createServer(app);
const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";
const slowRequestThreshold =
  Number(process.env.SLOW_REQUEST_THRESHOLD_MS) || 750;
const importWorkerIntervalMs = Math.max(
  Number(process.env.PRODUCT_IMPORT_WORKER_INTERVAL_MS) || 15000,
  5000,
);
let importWorkerTimer = null;
let importWorkerRunning = false;

async function runImportWorkerTick() {
  if (importWorkerRunning || shuttingDown) return;
  importWorkerRunning = true;
  try {
    await resumePendingProductImports();
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "product_import_worker_error",
        message: error.message,
      }),
    );
  } finally {
    importWorkerRunning = false;
  }
}

app.disable("x-powered-by");
app.set("etag", "strong");
app.set(
  "trust proxy",
  Math.max(0, Number(process.env.TRUST_PROXY_HOPS) || (isProduction ? 1 : 0)),
);
app.use(requestId);
app.use(securityHeaders);
app.use(
  compression({
    threshold: 1024,
    filter(req, res) {
      return req.headers["x-no-compression"]
        ? false
        : compression.filter(req, res);
    },
  }),
);
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || "1mb" }));
app.use(
  express.urlencoded({
    extended: true,
    limit: process.env.FORM_BODY_LIMIT || "1mb",
  }),
);
app.use(cookieParser());
app.use(verifyRequestOrigin);

app.use((req, res, next) => {
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    if (durationMs >= slowRequestThreshold && process.env.NODE_ENV !== "test") {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "slow_request",
          requestId: req.id,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs: Number(durationMs.toFixed(1)),
        }),
      );
    }
  });
  next();
});

app.get("/health", async (req, res) => {
  try {
    const data = await checkSupabaseHealth({
      retries: 1,
      timeoutMs: Number(process.env.SUPABASE_HEALTH_TIMEOUT_MS) || 10000,
    });
    return res.status(200).json({
      success: true,
      data: { ...data, processUptimeSeconds: Math.floor(process.uptime()) },
    });
  } catch (error) {
    return res.status(503).json({
      success: false,
      message: "Database is temporarily unreachable.",
      ...(isProduction ? {} : { diagnostic: describeError(error) }),
    });
  }
});

function page(fileName, ...middleware) {
  return [
    ...middleware,
    (req, res) => res.sendFile(path.join(__dirname, "Public", fileName)),
  ];
}

app.get("/", (req, res) =>
  res.sendFile(path.join(__dirname, "Public", "login.html")),
);
app.get("/dashboard.html", requireAuth, (req, res) =>
  res.redirect("/dashboard"),
);
app.get(
  "/dashboard",
  ...page(
    "dashboard.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.DASHBOARD_VIEW),
  ),
);
app.get(
  "/pos",
  ...page("pos.html", requireAuth, requirePagePermission(PERMISSIONS.POS_USE)),
);
app.get(
  "/sales-history",
  ...page(
    "sales-history.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.SALES_VIEW),
  ),
);
app.get(
  "/products",
  ...page(
    "products.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.INVENTORY_MANAGE),
  ),
);
app.get(
  "/price-labels",
  ...page(
    "price-labels.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.INVENTORY_MANAGE),
  ),
);
app.get(
  "/unit-conversions",
  ...page(
    "unit-conversions.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.INVENTORY_MANAGE),
  ),
);
app.get(
  "/stock-movements",
  ...page(
    "stock-movements.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.INVENTORY_MANAGE),
  ),
);
app.get(
  "/purchase-invoices",
  ...page(
    "purchase-invoices.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.PURCHASES_MANAGE),
  ),
);
app.get(
  "/expenses",
  ...page(
    "expenses.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.EXPENSES_MANAGE),
  ),
);
app.get(
  "/reports",
  ...page(
    "reports.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.REPORTS_VIEW),
  ),
);
app.get(
  "/stock-report",
  ...page(
    "stock-report.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.REPORTS_VIEW),
  ),
);
app.get(
  "/user-management",
  ...page(
    "user-management.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.USERS_MANAGE),
  ),
);
app.get(
  "/human-resource",
  ...page(
    "human-resource.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.HR_MANAGE),
  ),
);
app.get(
  "/chat",
  ...page(
    "chat.html",
    requireAuth,
    requirePagePermission(PERMISSIONS.CHAT_USE),
  ),
);

// Prevent bypassing page middleware through direct static .html URLs.
const LEGACY_HTML_ROUTES = Object.freeze({
  "dashboard.html": "/dashboard",
  "pos.html": "/pos",
  "sales-history.html": "/sales-history",
  "products.html": "/products",
  "price-labels.html": "/price-labels",
  "unit-conversions.html": "/unit-conversions",
  "stock-movements.html": "/stock-movements",
  "purchase-invoices.html": "/purchase-invoices",
  "expenses.html": "/expenses",
  "reports.html": "/reports",
  "stock-report.html": "/stock-report",
  "user-management.html": "/user-management",
  "human-resource.html": "/human-resource",
  "chat.html": "/chat",
});
app.get("/login.html", (req, res) => res.redirect(303, "/"));
app.get(/^\/([A-Za-z0-9-]+\.html)$/, requireAuth, (req, res) => {
  const target = LEGACY_HTML_ROUTES[req.params[0]];
  return target ? res.redirect(303, target) : res.status(404).end();
});

app.use(
  express.static(path.join(__dirname, "Public"), {
    index: false,
    etag: true,
    lastModified: true,
    maxAge: 0,
    setHeaders(res, filePath) {
      if (/\.(html|js|css)$/i.test(filePath))
        res.setHeader("Cache-Control", "no-cache, must-revalidate");
      else if (
        isProduction &&
        /\.(png|jpe?g|gif|svg|webp|ico|woff2?)$/i.test(filePath)
      )
        res.setHeader("Cache-Control", "public, max-age=2592000, immutable");
    },
  }),
);

app.use("/", loginRouter);
app.use("/security-api", requireAuth, apiRateLimit, securityRouter);
app.use("/locations", requireAuth, apiRateLimit, locationRouter);
app.use(
  "/dashboard",
  requireAuth,
  apiRateLimit,
  requirePermission(PERMISSIONS.DASHBOARD_VIEW),
  enforceLocationBoundary,
  dashboardRouter,
);
app.use(
  "/pos",
  requireAuth,
  apiRateLimit,
  requirePermission(PERMISSIONS.POS_USE),
  enforceLocationBoundary,
  notifyInvoiceMonitoring,
  posRouter,
);
app.use(
  "/sales",
  requireAuth,
  apiRateLimit,
  enforceLocationBoundary,
  auditAuthenticatedMutations,
  notifyInvoiceMonitoring,
  salesRouter,
);
app.use(
  "/inventory",
  requireAuth,
  apiRateLimit,
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  enforceLocationBoundary,
  auditAuthenticatedMutations,
  notifyInvoiceMonitoring,
  inventoryRouter,
);
app.use(
  "/purchases",
  requireAuth,
  apiRateLimit,
  requirePermission(PERMISSIONS.PURCHASES_MANAGE),
  enforceLocationBoundary,
  auditAuthenticatedMutations,
  notifyInvoiceMonitoring,
  purchaseRouter,
);
app.use(
  "/expenses-api",
  requireAuth,
  apiRateLimit,
  requirePermission(PERMISSIONS.EXPENSES_MANAGE),
  enforceLocationBoundary,
  auditAuthenticatedMutations,
  expenseRouter,
);
app.use(
  "/reports-api",
  requireAuth,
  apiRateLimit,
  requirePermission(PERMISSIONS.REPORTS_VIEW),
  enforceLocationBoundary,
  reportRouter,
);
app.use(
  "/admin-api",
  requireAuth,
  apiRateLimit,
  requirePermission(PERMISSIONS.USERS_MANAGE),
  auditAuthenticatedMutations,
  adminRouter,
);
app.use(
  "/hr-api",
  requireAuth,
  apiRateLimit,
  requirePermission(PERMISSIONS.HR_MANAGE),
  auditAuthenticatedMutations,
  hrRouter,
);
app.use(
  "/chat-api",
  requireAuth,
  apiRateLimit,
  requirePermission(PERMISSIONS.CHAT_USE),
  enforceLocationBoundary,
  auditAuthenticatedMutations,
  chatRouter,
);

app.use((req, res) =>
  res.status(404).json({
    success: false,
    code: "ROUTE_NOT_FOUND",
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    requestId: req.id,
  }),
);
app.use((error, req, res, next) => {
  console.error(
    JSON.stringify({
      level: "error",
      event: "request_error",
      requestId: req.id,
      method: req.method,
      path: req.originalUrl,
      message: error.message,
      code: error.code || null,
      stack: isProduction ? undefined : error.stack,
    }),
  );
  let status = Number(error.status) || 500;
  if (status < 400 || status > 599) status = 500;
  let message =
    status >= 500 && isProduction
      ? "Internal server error."
      : error.message || "Internal server error.";
  if (error.code === "23505") {
    status = 409;
    message =
      error.details || "A record with the same unique value already exists.";
  } else if (error.code === "23503") {
    status = 409;
    message = "This record is still referenced by another record.";
  } else if (error.code === "22P02") {
    status = 400;
    message = "One of the supplied identifiers is invalid.";
  } else if (error.code === "LIMIT_FILE_SIZE") {
    status = 400;
    message = "The uploaded file exceeds the permitted size.";
  } else if (error.name === "MulterError") {
    status = 400;
    message = error.message || "Unable to process the uploaded file.";
  }
  return res.status(status).json({
    success: false,
    message,
    requestId: req.id,
    ...(!isProduction && error.code
      ? {
          code: error.code,
          details: error.details || null,
          hint: error.hint || null,
        }
      : {}),
  });
});

let shuttingDown = false;
async function startServer() {
  try {
    if (
      String(process.env.DB_PROVIDER || "")
        .trim()
        .toLowerCase() !== "supabase"
    )
      throw new Error("DB_PROVIDER must be set to supabase.");
    const environment = productionEnvironmentCheck();
    environment.warnings.forEach((warning) =>
      console.warn(`[production-check] ${warning}`),
    );
    if (!environment.ok) throw new Error(environment.issues.join(" "));
    const strictStartup = /^(1|true|yes)$/i.test(
      String(
        process.env.SUPABASE_STARTUP_STRICT ||
          (isProduction ? "true" : "false"),
      ),
    );
    let healthData = null;
    let degraded = false;
    try {
      healthData = await checkSupabaseHealth({
        retries: Number(process.env.SUPABASE_HEALTH_RETRIES) || 4,
        timeoutMs: Number(process.env.SUPABASE_HEALTH_TIMEOUT_MS) || 10000,
      });
    } catch (healthError) {
      console.error(
        "Supabase startup health check failed:",
        describeError(healthError),
      );
      if (strictStartup || !isNetworkFailure(healthError)) throw healthError;
      degraded = true;
    }
    await attachRealtime(httpServer, app);
    httpServer.listen(PORT, () => {
      console.log(
        `Server running at ${process.env.APP_ORIGIN || `http://localhost:${PORT}`}`,
      );
      console.log(
        degraded
          ? "Supabase status: temporarily unreachable (degraded mode)"
          : `Supabase connected: ${healthData?.application || "SAMBETHELPOS"}`,
      );
      console.log(
        "Phase 1 security active: final role matrix, location boundaries, login lockout, secure sessions and audit logging.",
      );
      if (!degraded) {
        runImportWorkerTick();
        importWorkerTimer = setInterval(
          runImportWorkerTick,
          importWorkerIntervalMs,
        );
        importWorkerTimer.unref?.();
        console.log(
          "Phase 2 reliability active: idempotent sales/purchases and restart-safe import worker.",
        );
      }
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (importWorkerTimer) clearInterval(importWorkerTimer);
  console.log(`${signal} received; closing server...`);
  const timer = setTimeout(
    () => process.exit(1),
    Number(process.env.SHUTDOWN_TIMEOUT_MS) || 15000,
  );
  timer.unref();
  httpServer.close((error) => {
    clearTimeout(timer);
    if (error) {
      console.error("Shutdown error:", error);
      process.exit(1);
    }
    process.exit(0);
  });
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("unhandledRejection", (reason) =>
  console.error("Unhandled rejection:", reason),
);
process.on("uncaughtException", (error) => {
  console.error("Uncaught exception:", error);
  shutdown("uncaughtException");
});

httpServer.keepAliveTimeout =
  Number(process.env.KEEP_ALIVE_TIMEOUT_MS) || 65000;
httpServer.headersTimeout = Number(process.env.HEADERS_TIMEOUT_MS) || 66000;
httpServer.requestTimeout = Number(process.env.REQUEST_TIMEOUT_MS) || 120000;
startServer();
