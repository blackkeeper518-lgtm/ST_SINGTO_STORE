// server/_core/index.ts
import dotenv from "dotenv";
import express2 from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";

// shared/const.ts
var COOKIE_NAME = "app_session_id";
var ONE_YEAR_MS = 1e3 * 60 * 60 * 24 * 365;
var AXIOS_TIMEOUT_MS = 3e4;
var UNAUTHED_ERR_MSG = "Please login (10001)";
var NOT_ADMIN_ERR_MSG = "You do not have required permission (10002)";
var OAUTH_STATE_COOKIE = "__Host-oauth_state";
var decodeOAuthState = (state) => {
  let decoded;
  try {
    decoded = atob(state);
  } catch {
    return { redirectUri: "" };
  }
  try {
    const parsed = JSON.parse(decoded);
    if (parsed && typeof parsed.redirectUri === "string") return parsed;
  } catch {
  }
  return { redirectUri: decoded };
};

// server/_core/oauth.ts
import { parse as parseCookieHeader2 } from "cookie";

// server/db.ts
import { createHash } from "node:crypto";
import { and, desc, eq, like, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";

// drizzle/schema.ts
import {
  boolean,
  index,
  int,
  longtext,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar
} from "drizzle-orm/mysql-core";
var users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull()
});
var vaultProjects = mysqlTable(
  "vault_projects",
  {
    id: int("id").autoincrement().primaryKey(),
    ownerId: int("ownerId").notNull(),
    name: varchar("name", { length: 180 }).notNull(),
    slug: varchar("slug", { length: 220 }).notNull(),
    description: text("description"),
    category: varchar("category", { length: 80 }).default("project").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => ({
    ownerIdx: index("vault_projects_owner_idx").on(table.ownerId),
    slugOwnerUnique: uniqueIndex("vault_projects_owner_slug_unique").on(table.ownerId, table.slug)
  })
);
var vaultFiles = mysqlTable(
  "vault_files",
  {
    id: int("id").autoincrement().primaryKey(),
    projectId: int("projectId").notNull(),
    ownerId: int("ownerId").notNull(),
    path: varchar("path", { length: 255 }).notNull(),
    title: varchar("title", { length: 180 }).notNull(),
    language: varchar("language", { length: 40 }).default("text").notNull(),
    kind: mysqlEnum("kind", ["code", "sql", "workflow", "document", "config", "other"]).default("other").notNull(),
    content: longtext("content").notNull(),
    checksum: varchar("checksum", { length: 64 }).notNull(),
    sizeBytes: int("sizeBytes").default(0).notNull(),
    isFavorite: boolean("isFavorite").default(false).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => ({
    projectIdx: index("vault_files_project_idx").on(table.projectId, table.updatedAt),
    ownerIdx: index("vault_files_owner_idx").on(table.ownerId),
    projectPathUnique: uniqueIndex("vault_files_project_path_unique").on(table.projectId, table.path)
  })
);
var vaultRevisions = mysqlTable(
  "vault_revisions",
  {
    id: int("id").autoincrement().primaryKey(),
    fileId: int("fileId").notNull(),
    projectId: int("projectId").notNull(),
    ownerId: int("ownerId").notNull(),
    content: longtext("content").notNull(),
    checksum: varchar("checksum", { length: 64 }).notNull(),
    sizeBytes: int("sizeBytes").default(0).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull()
  },
  (table) => ({
    fileIdx: index("vault_revisions_file_idx").on(table.fileId, table.createdAt),
    ownerIdx: index("vault_revisions_owner_idx").on(table.ownerId)
  })
);
var chatMessages = mysqlTable(
  "chat_messages",
  {
    id: int("id").autoincrement().primaryKey(),
    provider: varchar("provider", { length: 32 }).default("meta").notNull(),
    providerMessageId: varchar("providerMessageId", { length: 255 }),
    pageId: varchar("pageId", { length: 128 }).notNull(),
    pageName: varchar("pageName", { length: 180 }),
    threadId: varchar("threadId", { length: 255 }).notNull(),
    senderId: varchar("senderId", { length: 255 }).notNull(),
    senderType: mysqlEnum("senderType", ["customer", "admin", "page", "system"]).default("customer").notNull(),
    direction: mysqlEnum("direction", ["inbound", "outbound"]).default("inbound").notNull(),
    text: longtext("text"),
    attachmentsJson: longtext("attachmentsJson"),
    adminUserId: int("adminUserId"),
    occurredAt: timestamp("occurredAt").defaultNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull()
  },
  (table) => ({
    threadIdx: index("chat_messages_thread_idx").on(table.pageId, table.threadId, table.occurredAt),
    providerMessageUnique: uniqueIndex("chat_messages_provider_message_unique").on(table.provider, table.providerMessageId)
  })
);
var auditLogs = mysqlTable(
  "audit_logs",
  {
    id: int("id").autoincrement().primaryKey(),
    actorUserId: int("actorUserId"),
    actorName: varchar("actorName", { length: 180 }),
    action: varchar("action", { length: 80 }).notNull(),
    entityType: varchar("entityType", { length: 80 }).notNull(),
    entityId: varchar("entityId", { length: 255 }),
    pageId: varchar("pageId", { length: 128 }),
    threadId: varchar("threadId", { length: 255 }),
    metadataJson: longtext("metadataJson"),
    createdAt: timestamp("createdAt").defaultNow().notNull()
  },
  (table) => ({
    actorIdx: index("audit_logs_actor_idx").on(table.actorUserId, table.createdAt),
    entityIdx: index("audit_logs_entity_idx").on(table.entityType, table.entityId, table.createdAt)
  })
);
var productAliases = mysqlTable(
  "product_aliases",
  {
    id: int("id").autoincrement().primaryKey(),
    ownerId: int("ownerId").notNull(),
    alias: varchar("alias", { length: 180 }).notNull(),
    canonicalSku: varchar("canonicalSku", { length: 120 }).notNull(),
    canonicalLabel: varchar("canonicalLabel", { length: 255 }).notNull(),
    isActive: boolean("isActive").default(true).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull()
  },
  (table) => ({
    ownerAliasUnique: uniqueIndex("product_aliases_owner_alias_unique").on(table.ownerId, table.alias),
    ownerIdx: index("product_aliases_owner_idx").on(table.ownerId, table.updatedAt)
  })
);

// server/_core/env.ts
var ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  cookieSecret: process.env.JWT_SECRET ?? "",
  databaseUrl: process.env.DATABASE_URL ?? "",
  oAuthServerUrl: process.env.OAUTH_SERVER_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? ""
};

// server/db.ts
var _db = null;
async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}
async function upsertUser(user) {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) return;
  const values = { openId: user.openId };
  const updateSet = {};
  const textFields = ["name", "email", "loginMethod"];
  for (const field of textFields) {
    if (user[field] !== void 0) {
      values[field] = user[field] ?? null;
      updateSet[field] = user[field] ?? null;
    }
  }
  if (user.lastSignedIn !== void 0) {
    values.lastSignedIn = user.lastSignedIn;
    updateSet.lastSignedIn = user.lastSignedIn;
  }
  if (user.role !== void 0 || user.openId === ENV.ownerOpenId) {
    values.role = user.role ?? "admin";
    updateSet.role = values.role;
  }
  values.lastSignedIn ??= /* @__PURE__ */ new Date();
  if (!Object.keys(updateSet).length) updateSet.lastSignedIn = /* @__PURE__ */ new Date();
  await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}
async function getUserByOpenId(openId) {
  const db = await getDb();
  if (!db) return void 0;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result[0];
}
function fileChecksum(content) {
  return createHash("sha256").update(content, "utf8").digest("hex");
}
async function listVaultProjects(ownerId2) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(vaultProjects).where(eq(vaultProjects.ownerId, ownerId2)).orderBy(desc(vaultProjects.updatedAt));
}
async function getVaultProject(ownerId2, projectId) {
  const db = await getDb();
  if (!db) return void 0;
  const result = await db.select().from(vaultProjects).where(and(eq(vaultProjects.id, projectId), eq(vaultProjects.ownerId, ownerId2))).limit(1);
  return result[0];
}
async function createVaultProject(ownerId2, input) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const baseSlug = input.name.toLowerCase().trim().replace(/[^a-z0-9ก-๙]+/gi, "-").replace(/^-|-$/g, "") || "project";
  const slug = `${baseSlug}-${Date.now().toString(36)}`;
  const result = await db.insert(vaultProjects).values({
    ownerId: ownerId2,
    name: input.name.trim(),
    slug,
    description: input.description?.trim() || null,
    category: input.category?.trim() || "project"
  });
  return getVaultProject(ownerId2, Number(result[0].insertId));
}
async function listVaultFiles(ownerId2, projectId, search) {
  const db = await getDb();
  if (!db) return [];
  const conditions = [eq(vaultFiles.ownerId, ownerId2), eq(vaultFiles.projectId, projectId)];
  const query = search?.trim();
  if (query) {
    const pattern = `%${query}%`;
    conditions.push(or(like(vaultFiles.title, pattern), like(vaultFiles.path, pattern), like(vaultFiles.language, pattern)));
  }
  return db.select().from(vaultFiles).where(and(...conditions)).orderBy(desc(vaultFiles.isFavorite), desc(vaultFiles.updatedAt));
}
async function getVaultFile(ownerId2, fileId) {
  const db = await getDb();
  if (!db) return void 0;
  const result = await db.select().from(vaultFiles).where(and(eq(vaultFiles.id, fileId), eq(vaultFiles.ownerId, ownerId2))).limit(1);
  return result[0];
}
async function createVaultFile(ownerId2, input) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const content = input.content ?? "";
  const result = await db.insert(vaultFiles).values({
    ownerId: ownerId2,
    projectId: input.projectId,
    path: input.path.trim(),
    title: input.title.trim(),
    language: input.language.trim() || "text",
    kind: input.kind,
    content,
    checksum: fileChecksum(content),
    sizeBytes: Buffer.byteLength(content, "utf8")
  });
  await db.update(vaultProjects).set({ updatedAt: /* @__PURE__ */ new Date() }).where(and(eq(vaultProjects.id, input.projectId), eq(vaultProjects.ownerId, ownerId2)));
  return getVaultFile(ownerId2, Number(result[0].insertId));
}
async function updateVaultFile(ownerId2, fileId, input) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const current = await getVaultFile(ownerId2, fileId);
  if (!current || current.projectId !== input.projectId) return void 0;
  const content = input.content ?? "";
  await db.transaction(async (tx) => {
    if (current.content !== content) {
      await tx.insert(vaultRevisions).values({
        fileId,
        projectId: current.projectId,
        ownerId: ownerId2,
        content: current.content,
        checksum: current.checksum,
        sizeBytes: current.sizeBytes
      });
    }
    await tx.update(vaultFiles).set({
      path: input.path.trim(),
      title: input.title.trim(),
      language: input.language.trim() || "text",
      kind: input.kind,
      content,
      checksum: fileChecksum(content),
      sizeBytes: Buffer.byteLength(content, "utf8"),
      isFavorite: input.isFavorite ?? current.isFavorite,
      updatedAt: /* @__PURE__ */ new Date()
    }).where(eq(vaultFiles.id, fileId));
    await tx.update(vaultProjects).set({ updatedAt: /* @__PURE__ */ new Date() }).where(and(eq(vaultProjects.id, current.projectId), eq(vaultProjects.ownerId, ownerId2)));
  });
  return getVaultFile(ownerId2, fileId);
}
async function getVaultStats(ownerId2) {
  const db = await getDb();
  if (!db) return { projects: 0, files: 0, revisions: 0 };
  const [projectRows, fileRows, revisionRows] = await Promise.all([
    db.select({ count: sql`count(*)` }).from(vaultProjects).where(eq(vaultProjects.ownerId, ownerId2)),
    db.select({ count: sql`count(*)` }).from(vaultFiles).where(eq(vaultFiles.ownerId, ownerId2)),
    db.select({ count: sql`count(*)` }).from(vaultRevisions).where(eq(vaultRevisions.ownerId, ownerId2))
  ]);
  return {
    projects: Number(projectRows[0]?.count ?? 0),
    files: Number(fileRows[0]?.count ?? 0),
    revisions: Number(revisionRows[0]?.count ?? 0)
  };
}
async function saveChatMessage(input) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.insert(chatMessages).values({
    providerMessageId: input.providerMessageId ?? null,
    pageId: input.pageId,
    pageName: input.pageName ?? null,
    threadId: input.threadId,
    senderId: input.senderId,
    senderType: input.senderType,
    direction: input.direction,
    text: input.text ?? null,
    attachmentsJson: input.attachments ? JSON.stringify(input.attachments) : null,
    adminUserId: input.adminUserId ?? null,
    occurredAt: input.occurredAt ?? /* @__PURE__ */ new Date()
  }).onDuplicateKeyUpdate({ set: { providerMessageId: input.providerMessageId ?? null } });
}
async function createAuditLog(input) {
  const db = await getDb();
  if (!db) return;
  await db.insert(auditLogs).values({
    actorUserId: input.actorUserId ?? null,
    actorName: input.actorName ?? null,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    pageId: input.pageId ?? null,
    threadId: input.threadId ?? null,
    metadataJson: input.metadata ? JSON.stringify(input.metadata) : null
  });
}

// server/_core/cookies.ts
function isSecureRequest(req) {
  if (req.protocol === "https") return true;
  const forwardedProto = req.headers["x-forwarded-proto"];
  if (!forwardedProto) return false;
  const protoList = Array.isArray(forwardedProto) ? forwardedProto : forwardedProto.split(",");
  return protoList.some((proto) => proto.trim().toLowerCase() === "https");
}
function getSessionCookieOptions(req) {
  return {
    domain: void 0,
    httpOnly: true,
    path: "/",
    sameSite: "none",
    secure: isSecureRequest(req)
  };
}

// shared/_core/errors.ts
var HttpError = class extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
    this.name = "HttpError";
  }
};
var ForbiddenError = (msg) => new HttpError(403, msg);

// server/_core/sdk.ts
import axios from "axios";
import { parse as parseCookieHeader } from "cookie";
import { SignJWT, jwtVerify } from "jose";
var isNonEmptyString = (value) => typeof value === "string" && value.length > 0;
var EXCHANGE_TOKEN_PATH = `/webdev.v1.WebDevAuthPublicService/ExchangeToken`;
var GET_USER_INFO_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfo`;
var GET_USER_INFO_WITH_JWT_PATH = `/webdev.v1.WebDevAuthPublicService/GetUserInfoWithJwt`;
var OAuthService = class {
  constructor(client) {
    this.client = client;
    console.log("[OAuth] Initialized with baseURL:", ENV.oAuthServerUrl);
    if (!ENV.oAuthServerUrl) {
      console.error(
        "[OAuth] ERROR: OAUTH_SERVER_URL is not configured! Set OAUTH_SERVER_URL environment variable."
      );
    }
  }
  decodeState(state) {
    return decodeOAuthState(state).redirectUri;
  }
  async getTokenByCode(code, state) {
    const payload = {
      clientId: ENV.appId,
      grantType: "authorization_code",
      code,
      redirectUri: this.decodeState(state)
    };
    const { data } = await this.client.post(
      EXCHANGE_TOKEN_PATH,
      payload
    );
    return data;
  }
  async getUserInfoByToken(token) {
    const { data } = await this.client.post(
      GET_USER_INFO_PATH,
      {
        accessToken: token.accessToken
      }
    );
    return data;
  }
};
var createOAuthHttpClient = () => axios.create({
  baseURL: ENV.oAuthServerUrl,
  timeout: AXIOS_TIMEOUT_MS
});
var SDKServer = class {
  client;
  oauthService;
  constructor(client = createOAuthHttpClient()) {
    this.client = client;
    this.oauthService = new OAuthService(this.client);
  }
  deriveLoginMethod(platforms, fallback) {
    if (fallback && fallback.length > 0) return fallback;
    if (!Array.isArray(platforms) || platforms.length === 0) return null;
    const set = new Set(
      platforms.filter((p) => typeof p === "string")
    );
    if (set.has("REGISTERED_PLATFORM_EMAIL")) return "email";
    if (set.has("REGISTERED_PLATFORM_GOOGLE")) return "google";
    if (set.has("REGISTERED_PLATFORM_APPLE")) return "apple";
    if (set.has("REGISTERED_PLATFORM_MICROSOFT") || set.has("REGISTERED_PLATFORM_AZURE"))
      return "microsoft";
    if (set.has("REGISTERED_PLATFORM_GITHUB")) return "github";
    const first = Array.from(set)[0];
    return first ? first.toLowerCase() : null;
  }
  /**
   * Exchange OAuth authorization code for access token
   * @example
   * const tokenResponse = await sdk.exchangeCodeForToken(code, state);
   */
  async exchangeCodeForToken(code, state) {
    return this.oauthService.getTokenByCode(code, state);
  }
  /**
   * Get user information using access token
   * @example
   * const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
   */
  async getUserInfo(accessToken) {
    const data = await this.oauthService.getUserInfoByToken({
      accessToken
    });
    const loginMethod = this.deriveLoginMethod(
      data?.platforms,
      data?.platform ?? data.platform ?? null
    );
    return {
      ...data,
      platform: loginMethod,
      loginMethod
    };
  }
  parseCookies(cookieHeader) {
    if (!cookieHeader) {
      return /* @__PURE__ */ new Map();
    }
    const parsed = parseCookieHeader(cookieHeader);
    return new Map(Object.entries(parsed));
  }
  getSessionSecret() {
    const secret = ENV.cookieSecret;
    return new TextEncoder().encode(secret);
  }
  /**
   * Create a session token for a Manus user openId
   * @example
   * const sessionToken = await sdk.createSessionToken(userInfo.openId);
   */
  async createSessionToken(openId, options = {}) {
    return this.signSession(
      {
        openId,
        appId: ENV.appId,
        name: options.name || ""
      },
      options
    );
  }
  async signSession(payload, options = {}) {
    const issuedAt = Date.now();
    const expiresInMs = options.expiresInMs ?? ONE_YEAR_MS;
    const expirationSeconds = Math.floor((issuedAt + expiresInMs) / 1e3);
    const secretKey = this.getSessionSecret();
    return new SignJWT({
      openId: payload.openId,
      appId: payload.appId,
      name: payload.name
    }).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setExpirationTime(expirationSeconds).sign(secretKey);
  }
  async verifySession(cookieValue) {
    if (!cookieValue) {
      console.warn("[Auth] Missing session cookie");
      return null;
    }
    try {
      const secretKey = this.getSessionSecret();
      const { payload } = await jwtVerify(cookieValue, secretKey, {
        algorithms: ["HS256"]
      });
      const { openId, appId, name } = payload;
      if (!isNonEmptyString(openId) || !isNonEmptyString(appId) || !isNonEmptyString(name)) {
        console.warn("[Auth] Session payload missing required fields");
        return null;
      }
      return {
        openId,
        appId,
        name
      };
    } catch (error) {
      console.warn("[Auth] Session verification failed", String(error));
      return null;
    }
  }
  async getUserInfoWithJwt(jwtToken) {
    const payload = {
      jwtToken,
      projectId: ENV.appId
    };
    const { data } = await this.client.post(
      GET_USER_INFO_WITH_JWT_PATH,
      payload
    );
    const loginMethod = this.deriveLoginMethod(
      data?.platforms,
      data?.platform ?? data.platform ?? null
    );
    return {
      ...data,
      platform: loginMethod,
      loginMethod
    };
  }
  async authenticateRequest(req) {
    const cookies = this.parseCookies(req.headers.cookie);
    let sessionToken = cookies.get(COOKIE_NAME);
    if (!sessionToken) {
      const authHeader = req.headers.authorization;
      if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        sessionToken = authHeader.slice(7);
      }
    }
    const session = await this.verifySession(sessionToken);
    if (!session) {
      throw ForbiddenError("Invalid session cookie");
    }
    if (session.openId.startsWith(CRON_OPEN_ID_PREFIX)) {
      const userInfo = await this.getUserInfoWithJwt(sessionToken ?? "");
      const taskUid = userInfo.taskUid ?? null;
      if (!taskUid) {
        throw ForbiddenError("Cron session missing task_uid");
      }
      return buildCronUser(userInfo);
    }
    const sessionUserId = session.openId;
    const signedInAt = /* @__PURE__ */ new Date();
    let user = await getUserByOpenId(sessionUserId);
    if (!user) {
      try {
        const userInfo = await this.getUserInfoWithJwt(sessionToken ?? "");
        await upsertUser({
          openId: userInfo.openId,
          name: userInfo.name || null,
          email: userInfo.email ?? null,
          loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
          lastSignedIn: signedInAt
        });
        user = await getUserByOpenId(userInfo.openId);
      } catch (error) {
        console.error("[Auth] Failed to sync user from OAuth:", error);
        throw ForbiddenError("Failed to sync user info");
      }
    }
    if (!user) {
      throw ForbiddenError("User not found");
    }
    await upsertUser({
      openId: user.openId,
      lastSignedIn: signedInAt
    });
    return user;
  }
};
var CRON_OPEN_ID_PREFIX = "cron_";
function buildCronUser(userInfo) {
  const now = /* @__PURE__ */ new Date();
  return {
    id: -1,
    openId: userInfo.openId,
    name: userInfo.name || "Manus Scheduled Task",
    email: null,
    loginMethod: null,
    role: "user",
    createdAt: now,
    updatedAt: now,
    lastSignedIn: now,
    taskUid: userInfo.taskUid ?? void 0,
    isCron: true
  };
}
var sdk = new SDKServer();

// server/_core/oauth.ts
function getQueryParam(req, key) {
  const value = req.query[key];
  return typeof value === "string" ? value : void 0;
}
function registerOAuthRoutes(app) {
  app.get("/api/oauth/callback", async (req, res) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");
    if (!code || !state) {
      res.status(400).json({ error: "code and state are required" });
      return;
    }
    const { nonce } = decodeOAuthState(state);
    const expectedNonce = parseCookieHeader2(req.headers.cookie ?? "")[OAUTH_STATE_COOKIE];
    if (!nonce || nonce !== expectedNonce) {
      res.status(403).json({ error: "invalid oauth state" });
      return;
    }
    res.clearCookie(OAUTH_STATE_COOKIE, { path: "/", secure: true, sameSite: "none" });
    try {
      const tokenResponse = await sdk.exchangeCodeForToken(code, state);
      const userInfo = await sdk.getUserInfo(tokenResponse.accessToken);
      if (!userInfo.openId) {
        res.status(400).json({ error: "openId missing from user info" });
        return;
      }
      await upsertUser({
        openId: userInfo.openId,
        name: userInfo.name || null,
        email: userInfo.email ?? null,
        loginMethod: userInfo.loginMethod ?? userInfo.platform ?? null,
        lastSignedIn: /* @__PURE__ */ new Date()
      });
      const sessionToken = await sdk.createSessionToken(userInfo.openId, {
        name: userInfo.name || "",
        expiresInMs: ONE_YEAR_MS
      });
      const cookieOptions = getSessionCookieOptions(req);
      res.cookie(COOKIE_NAME, sessionToken, { ...cookieOptions, maxAge: ONE_YEAR_MS });
      res.redirect(302, "/");
    } catch (error) {
      console.error("[OAuth] Callback failed", error);
      res.status(500).json({ error: "OAuth callback failed" });
    }
  });
}

// server/_core/storageProxy.ts
function registerStorageProxy(app) {
  app.get("/manus-storage/*", async (req, res) => {
    const key = req.params[0];
    if (!key) {
      res.status(400).send("Missing storage key");
      return;
    }
    if (!ENV.forgeApiUrl || !ENV.forgeApiKey) {
      res.status(500).send("Storage proxy not configured");
      return;
    }
    try {
      const forgeUrl = new URL(
        "v1/storage/presign/get",
        ENV.forgeApiUrl.replace(/\/+$/, "") + "/"
      );
      forgeUrl.searchParams.set("path", key);
      const forgeResp = await fetch(forgeUrl, {
        headers: { Authorization: `Bearer ${ENV.forgeApiKey}` }
      });
      if (!forgeResp.ok) {
        const body = await forgeResp.text().catch(() => "");
        console.error(`[StorageProxy] forge error: ${forgeResp.status} ${body}`);
        res.status(502).send("Storage backend error");
        return;
      }
      const { url } = await forgeResp.json();
      if (!url) {
        res.status(502).send("Empty signed URL from backend");
        return;
      }
      res.set("Cache-Control", "no-store");
      res.redirect(307, url);
    } catch (err) {
      console.error("[StorageProxy] failed:", err);
      res.status(502).send("Storage proxy error");
    }
  });
}

// server/routers.ts
import { z } from "zod";

// server/_core/trpc.ts
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
var t = initTRPC.context().create({
  transformer: superjson
});
var router = t.router;
var publicProcedure = t.procedure;
var requireUser = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  return next({
    ctx: {
      ...ctx,
      user: ctx.user
    }
  });
});
var protectedProcedure = t.procedure.use(requireUser);
var adminProcedure = t.procedure.use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;
    if (!ctx.user || ctx.user.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }
    return next({
      ctx: {
        ...ctx,
        user: ctx.user
      }
    });
  })
);

// server/meta.ts
import { createHmac, timingSafeEqual } from "node:crypto";

// server/supabase.ts
function config(project = "main", browserChatCredentials) {
  const lane = project === "chat" ? "chat" : project === "parcel" ? "parcel" : project;
  if (lane === "chat" && browserChatCredentials) {
    const url = browserChatCredentials.url.trim().replace(/\/$/, "");
    const key2 = browserChatCredentials.serviceRoleKey.trim();
    if (!url || !key2) throw new Error("\u0E01\u0E23\u0E2D\u0E01 Chat Supabase URL \u0E41\u0E25\u0E30 service-role key \u0E43\u0E2B\u0E49\u0E04\u0E23\u0E1A\u0E43\u0E19 ROOM 02");
    let parsed2;
    try {
      parsed2 = new URL(url);
    } catch {
      throw new Error("Chat Supabase URL \u0E44\u0E21\u0E48\u0E16\u0E39\u0E01\u0E15\u0E49\u0E2D\u0E07");
    }
    if (parsed2.protocol !== "https:" || !/^[a-z0-9-]+\.supabase\.co$/i.test(parsed2.hostname) || parsed2.pathname !== "/" || parsed2.username || parsed2.password || parsed2.port || parsed2.search || parsed2.hash) {
      throw new Error("Chat URL \u0E15\u0E49\u0E2D\u0E07\u0E40\u0E1B\u0E47\u0E19 https://<project>.supabase.co \u0E40\u0E17\u0E48\u0E32\u0E19\u0E31\u0E49\u0E19");
    }
    return { baseUrl: parsed2.toString().replace(/\/$/, ""), key: key2 };
  }
  const laneUrl = lane === "chat" ? process.env.CHAT_SUPABASE_URL : lane === "parcel" ? process.env.PARCEL_SUPABASE_URL : lane === "tracking" ? process.env.TRACKING_SUPABASE_URL : process.env.ORDER_SUPABASE_URL;
  const laneKey = lane === "chat" ? process.env.CHAT_SUPABASE_SERVICE_ROLE_KEY : lane === "parcel" ? process.env.PARCEL_SUPABASE_SERVICE_ROLE_KEY : lane === "tracking" ? process.env.TRACKING_SUPABASE_SERVICE_ROLE_KEY : process.env.ORDER_SUPABASE_SERVICE_ROLE_KEY;
  const rawUrl = lane === "chat" ? laneUrl?.trim() : laneUrl?.trim() || (lane === "parcel" ? process.env.TRACKING_SUPABASE_URL?.trim() : void 0) || process.env.SUPABASE_URL?.trim();
  const key = lane === "chat" ? laneKey?.trim() : laneKey?.trim() || (lane === "parcel" ? process.env.TRACKING_SUPABASE_SERVICE_ROLE_KEY?.trim() : void 0) || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!rawUrl || !key) throw new Error(`Supabase ${project} secrets are not configured`);
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("SUPABASE_URL is not a valid URL");
  }
  if (parsed.protocol !== "https:" || !parsed.hostname.endsWith(".supabase.co")) throw new Error(`Invalid Supabase hostname: ${parsed.hostname}`);
  return { baseUrl: parsed.toString().replace(/\/$/, ""), key };
}
function getChatSupabaseConfig(credentials) {
  return config("chat", credentials);
}
async function supabaseGet(path3, project = "main", browserChatCredentials) {
  const { baseUrl, key } = config(project, browserChatCredentials);
  const target = `${baseUrl}/rest/v1/${path3.replace(/^\/+/, "")}`;
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(target, { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json", "Cache-Control": "no-cache" } });
      const body = await response.text();
      if (!response.ok) throw new Error(`Supabase returned HTTP ${response.status} for ${path3}: ${body.slice(0, 500)}`);
      try {
        return JSON.parse(body);
      } catch {
        throw new Error(`Supabase returned non-JSON for ${path3}: ${body.slice(0, 300)}`);
      }
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }
  }
  throw new Error(`Supabase connection failed after 3 attempts (${path3}): ${lastError instanceof Error ? lastError.message : String(lastError)}. Target=${target}`);
}
var CHAT_READ_WINDOW_MS = 2 * 24 * 60 * 60 * 1e3;
var CHAT_CUSTOMER_TABLE = "Cust_Chat\u2B50BINARY_xXx_STAR";
var CHAT_PAGE_TABLE = "Pg_Chat\u2B50BINARY_xXx_STAR";
var CHAT_PAGE_TOKEN_TABLE = "\u{1F308}MILKY_WAY_xXx_TOKEN _PAGE";
function chatReadPath(table, filter = {}, history = false) {
  const query = new URLSearchParams();
  query.set("select", "*");
  if (!history) query.set("occurred_at", `gte.${new Date(Date.now() - CHAT_READ_WINDOW_MS).toISOString()}`);
  query.set("order", "occurred_at.desc");
  query.set("limit", "10000");
  if (filter.pageId) query.set("page_id", `eq.${filter.pageId}`);
  if (filter.threadId) query.set("thread_id", `eq.${filter.threadId}`);
  return `${encodeURIComponent(table)}?${query.toString()}`;
}
async function fetchChatRows(filter = {}, credentials, history = false) {
  const [customerRows, pageRows] = await Promise.all([
    supabaseGet(chatReadPath(CHAT_CUSTOMER_TABLE, filter, history), "chat", credentials),
    supabaseGet(chatReadPath(CHAT_PAGE_TABLE, filter, history), "chat", credentials)
  ]);
  return [
    ...customerRows.map((row) => ({ ...row, _source_table: CHAT_CUSTOMER_TABLE })),
    ...pageRows.map((row) => ({ ...row, _source_table: CHAT_PAGE_TABLE }))
  ];
}
function isChatStatusEnabled(value) {
  const status = String(value ?? "").trim().toUpperCase();
  if (!status) return false;
  if (["OFF", "FALSE", "0", "INACTIVE", "DISABLED", "CLOSED", "\u0E1B\u0E34\u0E14", "\u0E1B\u0E34\u0E14\u0E43\u0E0A\u0E49\u0E07\u0E32\u0E19"].some((disabled) => status === disabled || status.includes(disabled))) return false;
  return ["ON", "TRUE", "1", "ACTIVE", "\u0E40\u0E1B\u0E34\u0E14", "\u0E40\u0E1B\u0E34\u0E14\u0E43\u0E0A\u0E49\u0E07\u0E32\u0E19", "\u0E43\u0E0A\u0E49\u0E07\u0E32\u0E19", "\u2705", "\u{1F7E2}"].some((enabled) => status === enabled || status.includes(enabled));
}
function effectiveWebStatus(row) {
  return Object.prototype.hasOwnProperty.call(row, "status_web") && String(row.status_web ?? "").trim() ? row.status_web : row.status;
}
function effectiveChatStatus(row, surface) {
  return surface === "mobile" ? row.status : effectiveWebStatus(row);
}
async function getActiveChatPageIds(credentials, surface = "web") {
  const query = new URLSearchParams({ select: "page_id,status,status_web", limit: "5000" });
  const rows = await supabaseGet(`${encodeURIComponent(CHAT_PAGE_TOKEN_TABLE)}?${query.toString()}`, "chat", credentials);
  if (!rows.some((row) => Object.prototype.hasOwnProperty.call(row, "status_web") || Object.prototype.hasOwnProperty.call(row, "status"))) return null;
  return new Set(rows.filter((row) => isChatStatusEnabled(effectiveChatStatus(row, surface))).map((row) => String(row.page_id ?? "").trim()).filter(Boolean));
}
async function fetchChatPages(credentials) {
  const query = new URLSearchParams({ select: "page_id,page_name,status,status_web", order: "page_name.asc", limit: "5000" });
  const rows = await supabaseGet(`${encodeURIComponent(CHAT_PAGE_TOKEN_TABLE)}?${query.toString()}`, "chat", credentials);
  return rows.map((row) => ({ pageId: String(row.page_id ?? "").trim(), pageName: String(row.page_name ?? "\u0E44\u0E21\u0E48\u0E23\u0E30\u0E1A\u0E38\u0E40\u0E1E\u0E08").trim() || "\u0E44\u0E21\u0E48\u0E23\u0E30\u0E1A\u0E38\u0E40\u0E1E\u0E08", status: row.status ?? null, statusWeb: row.status_web ?? row.status ?? null, enabledMobile: isChatStatusEnabled(row.status), enabledWeb: isChatStatusEnabled(effectiveWebStatus(row)) })).filter((row) => row.pageId);
}
async function setChatPageWebStatus(pageId, enabled, credentials) {
  const query = `${encodeURIComponent(CHAT_PAGE_TOKEN_TABLE)}?page_id=eq.${encodeURIComponent(pageId)}`;
  return supabasePatch(query, { status_web: enabled ? "ON" : "OFF" }, "chat", credentials);
}
async function assertChatPageEnabled(pageId, credentials, surface = "web") {
  const activeIds = await getActiveChatPageIds(credentials, surface);
  if (activeIds && !activeIds.has(pageId.trim())) throw new Error("\u0E40\u0E1E\u0E08\u0E19\u0E35\u0E49\u0E16\u0E39\u0E01\u0E1B\u0E34\u0E14\u0E43\u0E0A\u0E49\u0E07\u0E32\u0E19\u0E42\u0E14\u0E22\u0E1C\u0E39\u0E49\u0E14\u0E39\u0E41\u0E25\u0E23\u0E30\u0E1A\u0E1A");
}
async function fetchChatThreadRows(credentials, surface = "web") {
  const [rows, activeIds] = await Promise.all([fetchChatRows({}, credentials), getActiveChatPageIds(credentials, surface)]);
  return activeIds ? rows.filter((row) => activeIds.has(String(row.page_id ?? "").trim())) : rows;
}
async function fetchChatNotificationRows(afterRowId, credentials) {
  const relation = encodeURIComponent(CHAT_CUSTOMER_TABLE);
  if (afterRowId === null) {
    const query = new URLSearchParams({ select: "message_row_id", order: "message_row_id.desc", limit: "1" });
    const latest = await supabaseGet(`${relation}?${query.toString()}`, "chat", credentials);
    return { rows: [], cursorRowId: String(latest[0]?.message_row_id ?? "0") };
  }
  if (!/^\d+$/.test(afterRowId)) throw new Error("Chat notification cursor \u0E44\u0E21\u0E48\u0E16\u0E39\u0E01\u0E15\u0E49\u0E2D\u0E07");
  const pageSize = 1e3;
  const rows = [];
  let pageCursor = BigInt(afterRowId).toString();
  while (true) {
    const query = new URLSearchParams({
      select: "*",
      message_row_id: `gt.${pageCursor}`,
      order: "message_row_id.asc",
      limit: String(pageSize)
    });
    const page = await supabaseGet(`${relation}?${query.toString()}`, "chat", credentials);
    if (!Array.isArray(page)) throw new Error("Chat notification response \u0E44\u0E21\u0E48\u0E43\u0E0A\u0E48\u0E23\u0E32\u0E22\u0E01\u0E32\u0E23\u0E02\u0E49\u0E2D\u0E21\u0E39\u0E25");
    rows.push(...page.map((row) => ({ ...row, _source_table: CHAT_CUSTOMER_TABLE })));
    if (page.length < pageSize) break;
    const lastRowId = String(page[page.length - 1]?.message_row_id ?? "");
    if (!/^\d+$/.test(lastRowId) || BigInt(lastRowId) <= BigInt(pageCursor)) {
      throw new Error("Chat notification page cursor \u0E44\u0E21\u0E48\u0E02\u0E22\u0E31\u0E1A; \u0E2B\u0E22\u0E38\u0E14\u0E40\u0E1E\u0E37\u0E48\u0E2D\u0E1B\u0E49\u0E2D\u0E07\u0E01\u0E31\u0E19\u0E01\u0E32\u0E23\u0E02\u0E49\u0E32\u0E21\u0E02\u0E49\u0E2D\u0E04\u0E27\u0E32\u0E21");
    }
    pageCursor = lastRowId;
  }
  const cursorRowId = String(rows[rows.length - 1]?.message_row_id ?? afterRowId);
  return { rows, cursorRowId };
}
async function fetchChatMessageRows(input, credentials, surface = "web") {
  await assertChatPageEnabled(input.pageId, credentials, surface);
  return fetchChatRows({ pageId: input.pageId, threadId: input.threadId }, credentials, true);
}
var CHAT_CONNECTION_CHECKS = [
  { name: CHAT_CUSTOMER_TABLE, columns: "id,page_id,thread_id,message_text,customer_message_text,phone" },
  { name: CHAT_PAGE_TABLE, columns: "id,page_id,thread_id,message_text,page_message_text" },
  { name: CHAT_PAGE_TOKEN_TABLE, columns: "page_id,access_token" }
];
async function checkChatConnection(credentials) {
  await Promise.all(CHAT_CONNECTION_CHECKS.map(({ name, columns }) => {
    const query = new URLSearchParams({ select: columns, limit: "0" });
    return supabaseGet(`${encodeURIComponent(name)}?${query.toString()}`, "chat", credentials);
  }));
  return { checked: CHAT_CONNECTION_CHECKS.map(({ name }) => name) };
}
async function supabasePost(path3, body, project = "main", prefer, browserChatCredentials) {
  const { baseUrl, key } = config(project, browserChatCredentials);
  const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(`${baseUrl}/rest/v1/${path3}`, { method: "POST", headers, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Supabase returned HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return response.json();
}
async function supabasePatch(path3, body, project = "main", browserChatCredentials) {
  const { baseUrl, key } = config(project, browserChatCredentials);
  const response = await fetch(`${baseUrl}/rest/v1/${path3.replace(/^\/+/, "")}`, { method: "PATCH", headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Supabase returned HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
  const text3 = await response.text();
  return text3 ? JSON.parse(text3) : [];
}
async function recordOutgoingChatMessage(input, credentials) {
  const occurredAt = input.occurredAt ?? /* @__PURE__ */ new Date();
  const iso = occurredAt.toISOString();
  const messageId = input.messageId?.trim() || null;
  const chatLinkKey = input.chatLinkKey?.trim() || `${input.pageId}_t_${input.threadId}`;
  const pageMessagePayload = {
    chat_link_key: chatLinkKey,
    page_id: input.pageId,
    page_name: input.pageName?.trim() || null,
    portal_key: input.portalKey?.trim() || null,
    thread_id: input.threadId,
    recipient_id: input.recipientId,
    message_id: messageId,
    speaker: "page",
    is_sent: true,
    time: iso,
    occurred_at: iso,
    message_time_display: iso,
    message_text: input.text?.trim() || null,
    page_latest_message: input.text?.trim() || null,
    page_message_time_th: iso,
    sync_status: "SENT",
    dedupe_key: messageId ? `${chatLinkKey}:${messageId}` : `${chatLinkKey}:${iso}`
  };
  return supabasePost(encodeURIComponent(CHAT_PAGE_TABLE), pageMessagePayload, "chat", "return=representation", credentials);
}
async function fetchParcelMappingQueue(input) {
  const activeView = encodeURIComponent("\u{1F985}ROGUE_xXx_SHIPPINGz");
  const sentView = encodeURIComponent("\u{1F4D3}DEAD_xXx_NOTE");
  const activeQuery = `select=*&limit=${input.limit}`;
  const sentQuery = `select=*&limit=${input.limit}`;
  const active = input.status === "sent" ? [] : await supabaseGet(`${activeView}?${activeQuery}`, "parcel");
  const sent = input.status === "sent" ? await supabaseGet(`${sentView}?${sentQuery}`, "parcel") : [];
  return [...active, ...sent].slice(0, input.limit);
}
async function purgeOldParcels() {
  const deleted = await supabasePost("rpc/st_purge_old_parcels_3day", {}, "parcel");
  return { deleted: Number(deleted) || 0 };
}

// server/meta.ts
var CHAT_PAGE_TOKEN_TABLE2 = "\u{1F308}MILKY_WAY_xXx_TOKEN _PAGE";
async function pageToken(pageId, credentials) {
  let supabaseUrl;
  let serviceRoleKey;
  if (credentials) {
    const resolved = getChatSupabaseConfig(credentials);
    supabaseUrl = resolved.baseUrl;
    serviceRoleKey = resolved.key;
  } else {
    const configuredUrl = process.env.CHAT_SUPABASE_URL?.trim();
    if (!configuredUrl) throw new Error("Page token lookup failed: CHAT_SUPABASE_URL is not configured");
    serviceRoleKey = process.env.CHAT_SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
    if (!serviceRoleKey) throw new Error("Page token lookup failed: CHAT_SUPABASE_SERVICE_ROLE_KEY is not configured");
    const resolved = getChatSupabaseConfig({ url: configuredUrl, serviceRoleKey });
    supabaseUrl = resolved.baseUrl;
    serviceRoleKey = resolved.key;
  }
  const headers = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` };
  try {
    const params = new URLSearchParams({ select: "page_id,page_name,access_token,status", page_id: `eq.${pageId}`, limit: "1" });
    const response = await fetch(`${supabaseUrl}/rest/v1/${encodeURIComponent(CHAT_PAGE_TOKEN_TABLE2)}?${params}`, { headers });
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 240)}`);
    const rows = await response.json();
    const row = rows[0];
    const status = String(row?.status ?? "ON").trim().toUpperCase();
    if (!["ON", "TRUE", "1", "ACTIVE"].includes(status)) throw new Error(`Meta page ${pageId} is disabled (status=${status})`);
    const token = row?.access_token;
    return typeof token === "string" && token.trim() ? token.trim() : void 0;
  } catch (error) {
    throw new Error(`Page token lookup failed: CHAT: ${error instanceof Error ? error.message : String(error)}`);
  }
}
function verifyMetaSignature(rawBody, signature) {
  const secret = process.env.META_APP_SECRET;
  if (!secret || !signature?.startsWith("sha256=")) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`);
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}
async function sendMetaMessage(input, credentials) {
  const accessToken = await pageToken(input.pageId, credentials);
  if (!accessToken) throw new Error(`No Meta page token configured for page ${input.pageId}`);
  const text3 = input.text?.trim() || "";
  const imageUrl = input.imageUrl?.trim() || "";
  const stickerId = input.stickerId?.trim() || "";
  const contentCount = [Boolean(text3), Boolean(imageUrl), Boolean(stickerId)].filter(Boolean).length;
  if (contentCount === 0) throw new Error("Message text, image, or sticker is required");
  if (contentCount > 1) throw new Error("META_PAYLOAD_CONFLICT: \u0E2A\u0E48\u0E07\u0E44\u0E14\u0E49\u0E17\u0E35\u0E25\u0E30\u0E0A\u0E19\u0E34\u0E14\u0E40\u0E17\u0E48\u0E32\u0E19\u0E31\u0E49\u0E19 \u0E01\u0E23\u0E38\u0E13\u0E32\u0E40\u0E25\u0E37\u0E2D\u0E01\u0E02\u0E49\u0E2D\u0E04\u0E27\u0E32\u0E21 \u0E23\u0E39\u0E1B\u0E20\u0E32\u0E1E \u0E2B\u0E23\u0E37\u0E2D\u0E2A\u0E15\u0E34\u0E01\u0E40\u0E01\u0E2D\u0E23\u0E4C\u0E2D\u0E22\u0E48\u0E32\u0E07\u0E43\u0E14\u0E2D\u0E22\u0E48\u0E32\u0E07\u0E2B\u0E19\u0E36\u0E48\u0E07");
  if (imageUrl && !/^https:\/\//i.test(imageUrl)) throw new Error("META_IMAGE_URL_INVALID: \u0E23\u0E39\u0E1B\u0E20\u0E32\u0E1E\u0E15\u0E49\u0E2D\u0E07\u0E40\u0E1B\u0E47\u0E19 HTTPS URL \u0E17\u0E35\u0E48 Meta \u0E40\u0E02\u0E49\u0E32\u0E16\u0E36\u0E07\u0E44\u0E14\u0E49");
  const message = text3 ? { text: text3 } : imageUrl ? { attachment: { type: "image", payload: { url: imageUrl, is_reusable: false } } } : { sticker_id: stickerId };
  const response = await fetch(`https://graph.facebook.com/v26.0/${encodeURIComponent(input.pageId)}/messages?access_token=${encodeURIComponent(accessToken)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ recipient: { id: input.recipientId }, messaging_type: "RESPONSE", message })
  });
  const responseText = await response.text();
  let result = {};
  try {
    result = JSON.parse(responseText);
  } catch {
    if (!response.ok) {
      throw new Error(`META_SEND_FAILED: Meta returned HTTP ${response.status}: ${responseText.slice(0, 500) || "\u0E44\u0E21\u0E48\u0E21\u0E35\u0E23\u0E32\u0E22\u0E25\u0E30\u0E40\u0E2D\u0E35\u0E22\u0E14"}`);
    }
  }
  if (!response.ok) {
    const message2 = result.error?.message || `Meta Send API returned HTTP ${response.status}`;
    if (result.error?.code === 10 || /another app|currently controlling|ควบคุมเธรด|แอพอื่นกำลังควบคุม/i.test(message2)) {
      throw new Error(`META_THREAD_CONTROL_CONFLICT: ${message2}`);
    }
    if (result.error?.code === -1 && result.error?.error_subcode === 2018012) {
      throw new Error(`META_TRANSIENT_INTERNAL: ${message2} (code=-1, subcode=2018012${result.error?.fbtrace_id ? `, trace=${result.error.fbtrace_id}` : ""})`);
    }
    const diagnostics = [result.error?.code != null ? `code=${result.error.code}` : "", result.error?.error_subcode != null ? `subcode=${result.error.error_subcode}` : "", result.error?.fbtrace_id ? `trace=${result.error.fbtrace_id}` : ""].filter(Boolean).join(", ");
    throw new Error(`META_SEND_FAILED: ${message2}${diagnostics ? ` (${diagnostics})` : ""}`);
  }
  return result;
}
function extractMetaMessages(body) {
  const events = [];
  if (body?.object !== "page" && body?.object !== "instagram") return events;
  for (const entry of Array.isArray(body.entry) ? body.entry : []) {
    const pageId = String(entry.id ?? "");
    for (const event of Array.isArray(entry.messaging) ? entry.messaging : []) {
      const message = event.message;
      if (!message || message.is_echo) continue;
      const senderId = String(event.sender?.id ?? "");
      if (!pageId || !senderId) continue;
      events.push({
        providerMessageId: message.mid ? String(message.mid) : void 0,
        pageId,
        threadId: senderId,
        senderId,
        text: message.text ? String(message.text) : void 0,
        attachments: Array.isArray(message.attachments) ? message.attachments.map((attachment) => ({ type: String(attachment.type ?? "file"), url: attachment.payload?.url ? String(attachment.payload.url) : void 0, payload: attachment.payload })) : void 0,
        occurredAt: new Date(Number(event.timestamp) || Date.now())
      });
    }
  }
  return events;
}

// server/line.ts
function text2(value) {
  return value == null ? "" : String(value);
}
function timestamp2(row) {
  return text2(row.created_at || row.occurred_at || row.timestamp || row.time) || null;
}
function userId(row) {
  return text2(row.line_user_id || row.user_id || row.customer_id);
}
function oaId(row) {
  return text2(row.destination || row.oa_id || row.channel_oa_id);
}
function conversationId(row) {
  return text2(row.conversation_id || `line_${userId(row)}`);
}
function messageText(row) {
  return text2(row.message_text || row.text || row.content || row.message?.text);
}
function direction(row) {
  const value = text2(row.direction || row.speaker || row.source).toLowerCase();
  return value.includes("out") || value.includes("page") || value.includes("admin") ? "outbound" : "inbound";
}
async function readLineChannel(oa, credentials) {
  const query = new URLSearchParams({ select: "channel_id,channel_name,oa_id,channel_access_token", is_active: "eq.true", limit: "1" });
  if (oa) query.set("oa_id", `eq.${oa}`);
  const rows = await supabaseGet(`line_channels?${query.toString()}`, "chat", credentials);
  return rows[0] ?? null;
}
async function fetchLineProfile(lineUser, oa, credentials) {
  const channel = await readLineChannel(oa, credentials).catch(() => null);
  const token = channel?.channel_access_token?.trim() || process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim();
  if (!token) return null;
  try {
    const response = await fetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(lineUser)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) return null;
    const body = await response.json();
    return { displayName: text2(body.displayName) || lineUser, profilePictureUrl: text2(body.pictureUrl) || null };
  } catch {
    return null;
  }
}
async function checkLineConnection(oa, credentials) {
  const channel = await readLineChannel(oa, credentials).catch(() => null);
  const token = channel?.channel_access_token?.trim() || process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim();
  if (!token) return { configured: false, connected: false, botName: null, pictureUrl: null, channelId: channel?.channel_id ?? null, oaId: channel?.oa_id ?? oa ?? null, error: "\u0E22\u0E31\u0E07\u0E44\u0E21\u0E48\u0E21\u0E35 LINE Channel \u0E43\u0E19\u0E15\u0E32\u0E23\u0E32\u0E07 line_channels \u0E2B\u0E23\u0E37\u0E2D LINE_CHANNEL_ACCESS_TOKEN \u0E1A\u0E19 Render" };
  try {
    const response = await fetch("https://api.line.me/v2/bot/info", { headers: { Authorization: `Bearer ${token}` } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return { configured: true, connected: false, botName: null, pictureUrl: null, channelId: channel?.channel_id ?? null, oaId: channel?.oa_id ?? oa ?? null, error: `LINE Token \u0E43\u0E0A\u0E49\u0E07\u0E32\u0E19\u0E44\u0E21\u0E48\u0E44\u0E14\u0E49 (${response.status})` };
    return { configured: true, connected: true, botName: text2(body.displayName) || channel?.channel_name || null, pictureUrl: text2(body.pictureUrl) || null, channelId: text2(body.basicId || body.channelId || channel?.channel_id) || null, oaId: channel?.oa_id ?? oa ?? null, error: null };
  } catch (error) {
    return { configured: true, connected: false, botName: null, pictureUrl: null, channelId: channel?.channel_id ?? null, oaId: channel?.oa_id ?? oa ?? null, error: error instanceof Error ? error.message : String(error) };
  }
}
async function readRows(credentials) {
  const query = new URLSearchParams({ select: "*", order: "created_at.desc", limit: "5000" });
  return supabaseGet(`line_messages?${query.toString()}`, "chat", credentials);
}
async function fetchLineConversations(credentials) {
  const rows = await readRows(credentials);
  const map = /* @__PURE__ */ new Map();
  for (const row of rows) {
    const lineUserId = userId(row);
    if (!lineUserId) continue;
    const conversation = conversationId(row);
    const channelOaId = oaId(row);
    const key = `${channelOaId}:${conversation}`;
    const occurredAt = timestamp2(row);
    const current = map.get(key) ?? { key, lineUserId, conversationId: conversation, oaId: channelOaId, displayName: text2(row.display_name || row.customer_name || lineUserId), profilePictureUrl: text2(row.profile_picture_url) || null, latestDirection: direction(row), latestAt: occurredAt, preview: messageText(row), messageCount: 0 };
    current.messageCount += 1;
    if (!current.latestAt && occurredAt) current.latestAt = occurredAt;
    if (!current.preview) current.preview = messageText(row);
    if (text2(row.display_name || row.customer_name)) current.displayName = text2(row.display_name || row.customer_name);
    if (occurredAt && (!current.latestAt || occurredAt >= current.latestAt)) current.latestDirection = direction(row);
    map.set(key, current);
  }
  const conversations = Array.from(map.values());
  await Promise.all(conversations.map(async (conversation) => {
    if (conversation.displayName !== conversation.lineUserId && conversation.profilePictureUrl) return;
    const profile = await fetchLineProfile(conversation.lineUserId, conversation.oaId, credentials);
    if (profile) {
      conversation.displayName = profile.displayName;
      conversation.profilePictureUrl = profile.profilePictureUrl;
    }
  }));
  return conversations.sort((a, b) => String(b.latestAt || "").localeCompare(String(a.latestAt || "")));
}
async function fetchLineMessages(conversationKey, lineUser, oa, credentials) {
  const query = new URLSearchParams({ select: "*", line_user_id: `eq.${lineUser}`, order: "created_at.asc", limit: "1000" });
  if (oa) query.set("destination", `eq.${oa}`);
  const rows = await supabaseGet(`line_messages?${query.toString()}`, "chat", credentials);
  return rows.map((row, index2) => ({ id: text2(row.id || row.line_message_id || row.event_id || `${conversationKey}-${index2}`), lineUserId: userId(row), conversationId: conversationId(row), oaId: oaId(row), text: messageText(row), direction: direction(row), messageType: text2(row.message_type || row.type || "text"), occurredAt: timestamp2(row), messageId: text2(row.line_message_id || row.message_id || row.event_id) || null }));
}
async function sendLineText(lineUserId, message, oa, credentials) {
  const channel = await readLineChannel(oa, credentials).catch(() => null);
  const token = channel?.channel_access_token?.trim() || process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim();
  if (!token) throw new Error("\u0E22\u0E31\u0E07\u0E44\u0E21\u0E48\u0E21\u0E35 Token \u0E02\u0E2D\u0E07 LINE OA \u0E19\u0E35\u0E49\u0E43\u0E19\u0E15\u0E32\u0E23\u0E32\u0E07 line_channels");
  const response = await fetch("https://api.line.me/v2/bot/message/push", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ to: lineUserId, messages: [{ type: "text", text: message }] }) });
  if (!response.ok) throw new Error(`LINE \u0E2A\u0E48\u0E07\u0E02\u0E49\u0E2D\u0E04\u0E27\u0E32\u0E21\u0E44\u0E21\u0E48\u0E2A\u0E33\u0E40\u0E23\u0E47\u0E08 (${response.status}): ${(await response.text()).slice(0, 300)}`);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  try {
    await supabasePost("line_messages", { channel: "line", destination: oa || channel?.oa_id || null, conversation_id: `line_${lineUserId}`, line_user_id: lineUserId, message_type: "text", message_text: message, direction: "outbound", timestamp: now, created_at: now }, "chat", "return=minimal", credentials);
  } catch (error) {
    console.error("[line] sent but audit write failed", error);
  }
  return { ok: true, line_user_id: lineUserId, text: message, sent_at: now };
}

// server/routers.ts
var ownerId = (ctx) => ctx.user?.id ?? 0;
var kind = z.enum(["code", "sql", "workflow", "document", "config", "other"]);
function requireBrowserChatConfig(ctx) {
  const credentials = ctx.chatSupabaseCredentials ?? {
    url: process.env.CHAT_SUPABASE_URL?.trim() ?? "",
    serviceRoleKey: process.env.CHAT_SUPABASE_SERVICE_ROLE_KEY?.trim() ?? ""
  };
  if (!credentials?.url || !credentials.serviceRoleKey) {
    throw new Error("\u0E01\u0E23\u0E2D\u0E01 Chat Supabase URL \u0E41\u0E25\u0E30 service-role key \u0E43\u0E19 ROOM 02 \u0E01\u0E48\u0E2D\u0E19\u0E43\u0E0A\u0E49\u0E07\u0E32\u0E19\u0E41\u0E0A\u0E17");
  }
  return credentials;
}
async function persistOutgoingChatBestEffort(input, credentials) {
  try {
    await recordOutgoingChatMessage(input, credentials);
  } catch (error) {
    console.error("[chat] outgoing write-back failed after Meta accepted message", error);
  }
}
async function persistLocalChatBestEffort(input) {
  if (!process.env.DATABASE_URL?.trim()) return;
  try {
    await saveChatMessage(input);
  } catch (error) {
    console.error("[chat] local audit write skipped after Meta accepted message", error);
  }
}
var appRouter = router({
  health: publicProcedure.query(() => ({ ok: true, service: "drakside-system", time: (/* @__PURE__ */ new Date()).toISOString() })),
  auth: router({
    me: publicProcedure.query(({ ctx }) => ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      ctx.res.clearCookie(COOKIE_NAME, { maxAge: -1, httpOnly: true, secure: true, sameSite: "none", path: "/" });
      return { success: true };
    })
  }),
  chat: router({
    configured: publicProcedure.query(({ ctx }) => ({ configured: Boolean(ctx.chatSupabaseCredentials?.url && ctx.chatSupabaseCredentials.serviceRoleKey) })),
    // Connection test only verifies the configured Supabase objects. Reading rooms
    // and sending replies remain protected below, but saving/testing config must not
    // redirect an admin away when an auth session has expired.
    connection: publicProcedure.query(({ ctx }) => checkChatConnection(requireBrowserChatConfig(ctx))),
    pages: protectedProcedure.query(({ ctx }) => fetchChatPages(requireBrowserChatConfig(ctx))),
    setPageWebStatus: protectedProcedure.input(z.object({ pageId: z.string().min(1), enabled: z.boolean() })).mutation(({ input, ctx }) => setChatPageWebStatus(input.pageId, input.enabled, requireBrowserChatConfig(ctx))),
    threads: protectedProcedure.input(z.object({ surface: z.enum(["web", "mobile"]).default("web") }).optional()).query(({ input, ctx }) => fetchChatThreadRows(requireBrowserChatConfig(ctx), input?.surface ?? "web")),
    pollNotifications: protectedProcedure.input(z.object({ afterRowId: z.string().regex(/^\d+$/).nullable() })).mutation(({ input, ctx }) => fetchChatNotificationRows(input.afterRowId, requireBrowserChatConfig(ctx))),
    messages: protectedProcedure.input(z.object({ pageId: z.string().min(1), threadId: z.string().min(1), surface: z.enum(["web", "mobile"]).default("web") })).query(({ input, ctx }) => fetchChatMessageRows(input, requireBrowserChatConfig(ctx), input.surface)),
    sendReply: protectedProcedure.input(z.object({ pageId: z.string(), pageName: z.string().optional(), portalKey: z.string().optional(), chatLinkKey: z.string().optional(), threadId: z.string(), recipientId: z.string(), text: z.string().optional(), imageUrl: z.string().optional(), imageSendUrl: z.string().optional(), imageUrls: z.array(z.string().url()).max(4).optional(), stickerId: z.string().optional(), surface: z.enum(["web", "mobile"]).default("web") })).mutation(async ({ input, ctx }) => {
      const credentials = requireBrowserChatConfig(ctx);
      await assertChatPageEnabled(input.pageId, credentials, input.surface ?? "web");
      const text3 = input.text?.trim() || "";
      const imageUrl = input.imageUrl?.trim() || "";
      const imageSendUrl = input.imageSendUrl?.trim() || imageUrl;
      const imageUrls = (input.imageUrls ?? []).map((url) => url.trim()).filter(Boolean).slice(0, 4);
      const imagesToSend = imageUrls.length ? imageUrls : imageSendUrl ? [imageSendUrl] : [];
      const outgoing = [];
      if (text3) outgoing.push({ text: text3 });
      imagesToSend.forEach((url) => outgoing.push({ imageUrl: url }));
      if (!outgoing.length) outgoing.push({ stickerId: input.stickerId });
      let finalResult;
      for (const item of outgoing) {
        try {
          const result2 = await sendMetaMessage({ pageId: input.pageId, recipientId: input.recipientId, text: item.text, imageUrl: item.imageUrl, stickerId: item.stickerId }, credentials);
          item.result = result2;
          finalResult = result2;
        } catch (error) {
          if (outgoing.some((sent) => sent.result)) {
            throw new Error(`\u0E2A\u0E48\u0E07\u0E02\u0E49\u0E2D\u0E04\u0E27\u0E32\u0E21\u0E41\u0E25\u0E49\u0E27 \u0E41\u0E15\u0E48\u0E2A\u0E48\u0E07\u0E23\u0E39\u0E1B\u0E44\u0E21\u0E48\u0E2A\u0E33\u0E40\u0E23\u0E47\u0E08: ${error instanceof Error ? error.message : String(error)}`);
          }
          throw error;
        }
        const result = finalResult;
        if (!result) throw new Error("Meta did not return a message result");
        void persistOutgoingChatBestEffort({ portalKey: input.portalKey, chatLinkKey: input.chatLinkKey, pageId: input.pageId, pageName: input.pageName, threadId: input.threadId, recipientId: input.recipientId, messageId: result.message_id, text: item.text || (item.imageUrl ? "\u{1F4F7} \u0E2A\u0E48\u0E07\u0E23\u0E39\u0E1B\u0E20\u0E32\u0E1E" : void 0) }, credentials);
        void persistLocalChatBestEffort({ pageId: input.pageId, threadId: input.threadId, senderId: input.pageId, senderType: "page", direction: "outbound", text: item.text, attachments: item.imageUrl ? [{ url: item.imageUrl }] : void 0, adminUserId: ctx.user?.id, providerMessageId: result.message_id });
        void createAuditLog({ actorUserId: ctx.user.id, actorName: ctx.user.name, action: "CHAT_REPLY_SENT", entityType: "chat_message", entityId: result.message_id, pageId: input.pageId, threadId: input.threadId, metadata: { deviceId: ctx.adminDeviceId || null, userAgent: ctx.userAgent || null, hasText: Boolean(item.text), hasImage: Boolean(item.imageUrl) } });
      }
      if (!finalResult) throw new Error("\u0E44\u0E21\u0E48\u0E21\u0E35\u0E02\u0E49\u0E2D\u0E04\u0E27\u0E32\u0E21\u0E2B\u0E23\u0E37\u0E2D\u0E23\u0E39\u0E1B\u0E20\u0E32\u0E1E\u0E2A\u0E33\u0E2B\u0E23\u0E31\u0E1A\u0E2A\u0E48\u0E07");
      return finalResult;
    })
  }),
  line: router({
    status: protectedProcedure.input(z.object({ oaId: z.string().optional() }).optional()).query(({ input, ctx }) => checkLineConnection(input?.oaId, requireBrowserChatConfig(ctx))),
    conversations: protectedProcedure.query(({ ctx }) => fetchLineConversations(requireBrowserChatConfig(ctx))),
    messages: protectedProcedure.input(z.object({ conversationId: z.string().min(1), lineUserId: z.string().min(1), oaId: z.string().optional() })).query(({ input, ctx }) => fetchLineMessages(input.conversationId, input.lineUserId, input.oaId ?? "", requireBrowserChatConfig(ctx))),
    send: protectedProcedure.input(z.object({ lineUserId: z.string().min(1), oaId: z.string().optional(), text: z.string().trim().min(1).max(5e3) })).mutation(({ input, ctx }) => sendLineText(input.lineUserId, input.text, input.oaId, requireBrowserChatConfig(ctx)))
  }),
  parcels: router({
    mappingQueue: adminProcedure.input(z.object({ status: z.enum(["all", "ready", "over24", "over48", "sent"]).default("all"), limit: z.number().int().min(1).max(500).default(300) })).query(({ input }) => fetchParcelMappingQueue({ status: input.status === "sent" ? "sent" : "all", limit: input.limit })),
    purgeExpired: adminProcedure.input(z.object({ confirmation: z.literal("DELETE_PARCELS_OLDER_THAN_3_DAYS") })).mutation(() => purgeOldParcels()),
    sendTracking: adminProcedure.input(z.object({
      pageId: z.string().min(1),
      threadId: z.string().min(1),
      recipientId: z.string().min(1),
      text: z.string().trim().min(1).max(2e3)
    })).mutation(async ({ input, ctx }) => {
      const result = await sendMetaMessage(input, requireBrowserChatConfig(ctx));
      await saveChatMessage({
        pageId: input.pageId,
        threadId: input.threadId,
        senderId: input.recipientId,
        senderType: "admin",
        direction: "outbound",
        text: input.text,
        adminUserId: ctx.user.id
      });
      return result;
    })
  }),
  vault: router({
    verifyAccessCode: publicProcedure.input(z.object({ code: z.string() })).mutation(({ input }) => ({ ok: Boolean(process.env.VAULT_ACCESS_CODE && input.code === process.env.VAULT_ACCESS_CODE) })),
    projects: adminProcedure.query(({ ctx }) => listVaultProjects(ownerId(ctx))),
    stats: adminProcedure.query(({ ctx }) => getVaultStats(ownerId(ctx))),
    files: adminProcedure.input(z.object({ projectId: z.number(), search: z.string().optional() })).query(({ ctx, input }) => listVaultFiles(ownerId(ctx), input.projectId, input.search)),
    file: adminProcedure.input(z.object({ fileId: z.number() })).query(({ ctx, input }) => getVaultFile(ownerId(ctx), input.fileId)),
    createProject: adminProcedure.input(z.object({ name: z.string(), description: z.string().optional(), category: z.string().optional() })).mutation(({ ctx, input }) => createVaultProject(ownerId(ctx), input)),
    createFile: adminProcedure.input(z.object({ projectId: z.number(), path: z.string(), title: z.string(), language: z.string(), kind, content: z.string() })).mutation(({ ctx, input }) => createVaultFile(ownerId(ctx), input)),
    updateFile: adminProcedure.input(z.object({ fileId: z.number(), projectId: z.number(), path: z.string(), title: z.string(), language: z.string(), kind, content: z.string(), isFavorite: z.boolean().optional() })).mutation(({ ctx, input: { fileId, ...input } }) => updateVaultFile(ownerId(ctx), fileId, input))
  }),
  ai: router({ chat: publicProcedure.input(z.object({ messages: z.array(z.unknown()) })).mutation(() => ({ text: "AI endpoint is not configured" })) }),
  delivery: router({
    pending: publicProcedure.input(z.object({ roomKey: z.string().optional() }).optional()).query(async ({ input }) => {
      const filter = input?.roomKey ? `&room_key=eq.${encodeURIComponent(input.roomKey)}` : "";
      return supabaseGet(`vw_trial_label_delivery_queue?select=*${filter}&order=created_at.asc&limit=100`);
    }),
    claim: publicProcedure.input(z.object({ roomKey: z.string(), worker: z.string().default("vercel") })).mutation(({ input }) => supabasePost("rpc/claim_view_order", { p_order_id: Number(input.roomKey) }))
  })
});

// shared/presentation.ts
var PRESENTATION_MODE = true;
var PRESENTATION_USER = {
  id: 1,
  openId: "presentation-demo-user",
  name: "NIGHTOPS Presentation",
  email: "presentation@nightops.local",
  loginMethod: "presentation",
  role: "admin",
  createdAt: /* @__PURE__ */ new Date(0),
  updatedAt: /* @__PURE__ */ new Date(0),
  lastSignedIn: /* @__PURE__ */ new Date()
};

// server/_core/context.ts
function headerValue(value) {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
}
async function createContext(opts) {
  let user = null;
  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (error) {
    user = null;
  }
  const chatUrl = headerValue(opts.req.headers["x-chat-supabase-url"]);
  const chatServiceRoleKey = headerValue(opts.req.headers["x-chat-supabase-service-role-key"]);
  const configuredChatUrl = chatUrl || process.env.CHAT_SUPABASE_URL?.trim() || "";
  const configuredChatServiceRoleKey = chatServiceRoleKey || process.env.CHAT_SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  const adminDeviceId = headerValue(opts.req.headers["x-admin-device-id"]).slice(0, 160);
  const userAgent = headerValue(opts.req.headers["user-agent"]).slice(0, 500);
  return {
    req: opts.req,
    res: opts.res,
    user: user ?? (PRESENTATION_MODE ? PRESENTATION_USER : null),
    adminDeviceId,
    userAgent,
    chatSupabaseCredentials: configuredChatUrl || configuredChatServiceRoleKey ? { url: configuredChatUrl, serviceRoleKey: configuredChatServiceRoleKey } : void 0
  };
}

// server/_core/vite.ts
import express from "express";
import fs2 from "fs";
import { nanoid } from "nanoid";
import path2 from "path";
import { createServer as createViteServer } from "vite";

// vite.config.ts
import { jsxLocPlugin } from "@builder.io/vite-plugin-jsx-loc";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import { vitePluginManusRuntime } from "vite-plugin-manus-runtime";
var PROJECT_ROOT = import.meta.dirname;
var LOG_DIR = path.join(PROJECT_ROOT, ".manus-logs");
var MAX_LOG_SIZE_BYTES = 1 * 1024 * 1024;
var TRIM_TARGET_BYTES = Math.floor(MAX_LOG_SIZE_BYTES * 0.6);
function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}
function trimLogFile(logPath, maxSize) {
  try {
    if (!fs.existsSync(logPath) || fs.statSync(logPath).size <= maxSize) {
      return;
    }
    const lines = fs.readFileSync(logPath, "utf-8").split("\n");
    const keptLines = [];
    let keptBytes = 0;
    const targetSize = TRIM_TARGET_BYTES;
    for (let i = lines.length - 1; i >= 0; i--) {
      const lineBytes = Buffer.byteLength(`${lines[i]}
`, "utf-8");
      if (keptBytes + lineBytes > targetSize) break;
      keptLines.unshift(lines[i]);
      keptBytes += lineBytes;
    }
    fs.writeFileSync(logPath, keptLines.join("\n"), "utf-8");
  } catch {
  }
}
function writeToLogFile(source, entries) {
  if (entries.length === 0) return;
  ensureLogDir();
  const logPath = path.join(LOG_DIR, `${source}.log`);
  const lines = entries.map((entry) => {
    const ts = (/* @__PURE__ */ new Date()).toISOString();
    return `[${ts}] ${JSON.stringify(entry)}`;
  });
  fs.appendFileSync(logPath, `${lines.join("\n")}
`, "utf-8");
  trimLogFile(logPath, MAX_LOG_SIZE_BYTES);
}
function vitePluginManusDebugCollector() {
  return {
    name: "manus-debug-collector",
    transformIndexHtml(html) {
      if (process.env.NODE_ENV === "production") {
        return html;
      }
      return {
        html,
        tags: [
          {
            tag: "script",
            attrs: {
              src: "/__manus__/debug-collector.js",
              defer: true
            },
            injectTo: "head"
          }
        ]
      };
    },
    configureServer(server) {
      server.middlewares.use("/__manus__/logs", (req, res, next) => {
        if (req.method !== "POST") {
          return next();
        }
        const handlePayload = (payload) => {
          if (payload.consoleLogs?.length > 0) {
            writeToLogFile("browserConsole", payload.consoleLogs);
          }
          if (payload.networkRequests?.length > 0) {
            writeToLogFile("networkRequests", payload.networkRequests);
          }
          if (payload.sessionEvents?.length > 0) {
            writeToLogFile("sessionReplay", payload.sessionEvents);
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true }));
        };
        const reqBody = req.body;
        if (reqBody && typeof reqBody === "object") {
          try {
            handlePayload(reqBody);
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: String(e) }));
          }
          return;
        }
        let body = "";
        req.on("data", (chunk) => {
          body += chunk.toString();
        });
        req.on("end", () => {
          try {
            const payload = JSON.parse(body);
            handlePayload(payload);
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: String(e) }));
          }
        });
      });
    }
  };
}
var plugins = [react(), tailwindcss(), jsxLocPlugin(), vitePluginManusRuntime(), vitePluginManusDebugCollector()];
var vite_config_default = defineConfig({
  plugins,
  resolve: {
    extensions: [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx", ".json"],
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets")
    }
  },
  envDir: path.resolve(import.meta.dirname),
  root: path.resolve(import.meta.dirname, "client"),
  publicDir: path.resolve(import.meta.dirname, "client", "public"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true
  },
  server: {
    host: true,
    allowedHosts: [
      ".manuspre.computer",
      ".manus.computer",
      ".manus-asia.computer",
      ".manuscomputer.ai",
      ".manusvm.computer",
      "localhost",
      "127.0.0.1"
    ],
    fs: {
      strict: true,
      deny: ["**/.*"]
    }
  }
});

// server/_core/vite.ts
async function setupVite(app, server) {
  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true
  };
  const vite = await createViteServer({
    ...vite_config_default,
    configFile: false,
    server: serverOptions,
    appType: "custom"
  });
  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;
    try {
      const clientTemplate = path2.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );
      let template = await fs2.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      res.status(200).set({ "Content-Type": "text/html" }).end(page);
    } catch (e) {
      vite.ssrFixStacktrace(e);
      next(e);
    }
  });
}
function serveStatic(app) {
  const distPath = process.env.NODE_ENV === "development" ? path2.resolve(import.meta.dirname, "../..", "dist", "public") : path2.resolve(import.meta.dirname, "public");
  if (!fs2.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }
  app.use(express.static(distPath));
  app.use("*", (_req, res) => {
    res.sendFile(path2.resolve(distPath, "index.html"));
  });
}

// server/_core/index.ts
dotenv.config({ path: ".env.development.local" });
dotenv.config({ path: ".env.local" });
dotenv.config();
function isPortAvailable(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}
async function findAvailablePort(startPort = 3e3) {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}
async function startServer() {
  const app = express2();
  const server = createServer(app);
  app.use(express2.json({ limit: "50mb", verify: (req, _res, buffer) => {
    req.rawBody = buffer.toString("utf8");
  } }));
  app.use(express2.urlencoded({ limit: "50mb", extended: true }));
  registerStorageProxy(app);
  registerOAuthRoutes(app);
  app.get("/api/meta/webhook", (req, res) => {
    const mode = String(req.query["hub.mode"] ?? "");
    const token = String(req.query["hub.verify_token"] ?? "");
    const challenge = String(req.query["hub.challenge"] ?? "");
    if (mode === "subscribe" && token && token === process.env.META_WEBHOOK_VERIFY_TOKEN) return res.status(200).send(challenge);
    return res.sendStatus(403);
  });
  app.post("/api/meta/webhook", async (req, res) => {
    const signature = req.header("x-hub-signature-256");
    const rawBody = req.rawBody ?? JSON.stringify(req.body);
    if (!verifyMetaSignature(rawBody, signature)) return res.sendStatus(403);
    try {
      const events = extractMetaMessages(req.body);
      for (const event of events) {
        await saveChatMessage({ ...event, senderType: "customer", direction: "inbound" });
        await createAuditLog({ action: "message_received", entityType: "chat_message", entityId: event.providerMessageId, pageId: event.pageId, threadId: event.threadId, metadata: { provider: "meta", hasText: Boolean(event.text), attachmentCount: event.attachments?.length ?? 0 } });
      }
      return res.status(200).send("EVENT_RECEIVED");
    } catch (error) {
      console.error("[Meta Webhook] ingestion failed:", error instanceof Error ? error.message : "unknown error");
      return res.sendStatus(500);
    }
  });
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext
    })
  );
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }
  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);
  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }
  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
  });
}
startServer().catch(console.error);
