import {
  boolean,
  int,
  json,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  varchar,
  index,
  uniqueIndex,
  type AnyMySqlColumn,
} from "drizzle-orm/mysql-core";
import { ENTITY_KINDS } from "../shared/ops";

/** Core OAuth user contract. Admission is separate from authentication. */
export const users = mysqlTable(
  "users",
  {
    id: int("id").autoincrement().primaryKey(),
    openId: varchar("openId", { length: 64 }).notNull().unique(),
    name: text("name"),
    email: varchar("email", { length: 320 }),
    loginMethod: varchar("loginMethod", { length: 64 }),
    role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
    active: boolean("active").default(false).notNull(),
    employeeId: varchar("employeeId", { length: 64 }).references(
      (): AnyMySqlColumn => opsRecords.id
    ),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
  },
  t => [uniqueIndex("users_employee_unique").on(t.employeeId)]
);
export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/** Independent employee credentials; never select these into user/API DTOs. */
export const opsLocalCredentials = mysqlTable("opsLocalCredentials", {
  userId: int("userId")
    .primaryKey()
    .references(() => users.id),
  normalizedEmail: varchar("normalizedEmail", { length: 320 })
    .notNull()
    .unique(),
  passwordHash: varchar("passwordHash", { length: 128 }).notNull(),
  salt: varchar("salt", { length: 64 }).notNull(),
  mustChangePassword: boolean("mustChangePassword").default(true).notNull(),
  failedAttempts: int("failedAttempts", { unsigned: true })
    .default(0)
    .notNull(),
  lockedUntil: timestamp("lockedUntil", { mode: "date" }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** Only SHA-256 token digests are persisted; raw 256-bit tokens live in cookies. */
export const opsLocalSessions = mysqlTable(
  "opsLocalSessions",
  {
    tokenHash: varchar("tokenHash", { length: 64 }).primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id),
    expiresAt: timestamp("expiresAt", { mode: "date" }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  t => [
    index("ops_local_sessions_user").on(t.userId),
    index("ops_local_sessions_expiry").on(t.expiresAt),
  ]
);

/** Typed entity envelope; operational links are real, restrictive foreign keys. */
export const opsRecords = mysqlTable(
  "opsRecords",
  {
    id: varchar("id", { length: 64 }).primaryKey(),
    kind: mysqlEnum("kind", ENTITY_KINDS).notNull(),
    name: varchar("name", { length: 500 }).notNull(),
    status: varchar("status", { length: 100 }).default("جديد").notNull(),
    priority: varchar("priority", { length: 40 }).default("عادي").notNull(),
    institutionId: varchar("institutionId", { length: 64 }).references(
      (): AnyMySqlColumn => opsRecords.id
    ),
    mosqueId: varchar("mosqueId", { length: 64 }).references(
      (): AnyMySqlColumn => opsRecords.id
    ),
    assigneeId: varchar("assigneeId", { length: 64 }).references(
      (): AnyMySqlColumn => opsRecords.id
    ),
    date: varchar("date", { length: 10 }),
    dueDate: varchar("dueDate", { length: 10 }),
    completedAt: timestamp("completedAt", { mode: "date" }),
    data: json("data").$type<Record<string, any>>().notNull(),
    /** Internal unique natural key: one balance per mosque/product, one generated visit per date. */
    uniqueKey: varchar("uniqueKey", { length: 191 }).unique(),
    /** Null only for script-seeded configuration (serialized as system actor 0), never synthetic users. */
    createdBy: int("createdBy").references(() => users.id),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    archivedAt: timestamp("archivedAt", { mode: "date" }),
  },
  t => [
    index("ops_kind_date").on(t.kind, t.date),
    index("ops_assignee_due").on(t.assigneeId, t.dueDate),
    index("ops_mosque_kind").on(t.mosqueId, t.kind),
  ]
);

export const opsAudit = mysqlTable(
  "opsAudit",
  {
    id: int("id").autoincrement().primaryKey(),
    recordId: varchar("recordId", { length: 64 })
      .notNull()
      .references(() => opsRecords.id),
    actorId: int("actorId")
      .notNull()
      .references(() => users.id),
    actorName: varchar("actorName", { length: 500 }).notNull(),
    action: varchar("action", { length: 100 }).notNull(),
    note: text("note"),
    before: json("before").$type<any>(),
    after: json("after").$type<any>(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  t => [index("ops_audit_record").on(t.recordId, t.createdAt)]
);

export const opsFiles = mysqlTable(
  "opsFiles",
  {
    id: varchar("id", { length: 64 }).primaryKey(),
    recordId: varchar("recordId", { length: 64 })
      .notNull()
      .references(() => opsRecords.id),
    fileName: varchar("fileName", { length: 500 }).notNull(),
    mimeType: varchar("mimeType", { length: 200 }).notNull(),
    size: int("size", { unsigned: true }).notNull(),
    storageKey: varchar("storageKey", { length: 1024 }).notNull(),
    encrypted: boolean("encrypted").default(false).notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  t => [index("ops_files_record").on(t.recordId)]
);

export const opsSettings = mysqlTable("opsSettings", {
  key: varchar("key", { length: 100 }).primaryKey(),
  value: json("value").$type<any>().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const opsJobs = mysqlTable("opsJobs", {
  id: varchar("id", { length: 64 }).primaryKey(),
  taskUid: varchar("taskUid", { length: 191 }).unique(),
  type: varchar("type", { length: 80 }).default("backup").notNull(),
  settings: json("settings")
    .$type<Record<string, any>>()
    .notNull()
    .$defaultFn(() => ({})),
  kind: varchar("kind", { length: 80 }).default("backup").notNull(),
  status: varchar("status", { length: 80 }).default("pending").notNull(),
  recordId: varchar("recordId", { length: 64 }).references(() => opsRecords.id),
  data: json("data")
    .$type<Record<string, any>>()
    .notNull()
    .$defaultFn(() => ({})),
  error: text("error"),
  storageKey: varchar("storageKey", { length: 1024 }),
  createdBy: int("createdBy").references(() => users.id),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const opsImportBatches = mysqlTable("opsImportBatches", {
  id: varchar("id", { length: 64 }).primaryKey(),
  source: varchar("source", { length: 500 }).notNull(),
  status: varchar("status", { length: 80 }).default("preview").notNull(),
  data: json("data").$type<Record<string, any>>().notNull(),
  importedRecords: int("importedRecords").default(0).notNull(),
  importedFiles: int("importedFiles").default(0).notNull(),
  createdBy: int("createdBy")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});
