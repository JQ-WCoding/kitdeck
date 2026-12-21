#!/usr/bin/env node
// kitdeck-db: a small MCP server (stdio, newline-delimited JSON-RPC) for one Oracle or PostgreSQL
// connection. "kitdeck db run <name>" starts it with the connection in KITDECK_DB_CONFIG (JSON, no
// password) and the password in KITDECK_DB_PASSWORD, read from the OS credential store.
// Read-only unless the connection was added with write allowed: queries must be one SELECT/WITH
// statement and run in a read-only transaction that is rolled back.
"use strict";

const VERSION = require("./package.json").version;
const MAX_ROWS = 1000;
const TIMEOUT_MS = 30000;

// ---------- SQL guard ----------

// The SQL with comments and quoted text blanked, so keywords and semicolons can be checked.
function blank(sql) {
  let out = "";
  for (let i = 0; i < sql.length; ) {
    const c = sql[i], n = sql[i + 1];
    if (c === "-" && n === "-") { const e = sql.indexOf("\n", i); i = e < 0 ? sql.length : e; out += " "; continue; }
    if (c === "/" && n === "*") { const e = sql.indexOf("*/", i + 2); i = e < 0 ? sql.length : e + 2; out += " "; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1;
      for (; j < sql.length; j++) { if (sql[j] === c) { if (sql[j + 1] === c) { j++; continue; } break; } }
      i = j + 1; out += " x "; continue;
    }
    if (c === "$") { // PostgreSQL dollar quoting: $$...$$ or $tag$...$tag$
      const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i));
      if (m) { const e = sql.indexOf(m[0], i + m[0].length); i = e < 0 ? sql.length : e + m[0].length; out += " x "; continue; }
    }
    out += c; i++;
  }
  return out;
}

// One statement without its trailing semicolon, or an error for several statements.
function single(sql) {
  const b = blank(sql).trim().replace(/;\s*$/, "");
  if (!b) return { error: "empty SQL" };
  if (b.includes(";")) return { error: "one statement at a time" };
  return { sql: sql.trim().replace(/;\s*$/, ""), blanked: b };
}

// Words that name a table or a write. Column names like "comment" or "set" stay allowed; the read-only
// transaction stops what this list misses.
const WRITE_WORDS = /\b(insert|update|delete|merge|upsert|create|alter|drop|truncate|grant|revoke|into)\b/i;

// A read-only query: one statement that starts with SELECT or WITH and names no writing keyword
// outside quotes (a WITH can hold an INSERT in PostgreSQL; SELECT ... INTO creates a table).
function readOnly(sql) {
  const s = single(sql);
  if (s.error) return s;
  if (!/^\s*\(*\s*(select|with)\b/i.test(s.blanked)) return { error: "only SELECT or WITH queries are allowed here" };
  const w = WRITE_WORDS.exec(s.blanked);
  if (w) return { error: "the query contains '" + w[1] + "'; only reading is allowed here" };
  if (/\bfor\s+update\b/i.test(s.blanked)) return { error: "FOR UPDATE locks rows; only reading is allowed here" };
  return s;
}

// ---------- databases ----------

function config() {
  const c = JSON.parse(process.env.KITDECK_DB_CONFIG || "{}");
  c.password = process.env.KITDECK_DB_PASSWORD || "";
  return c;
}

const clamp = (n) => Math.max(1, Math.min(MAX_ROWS, Number.isFinite(+n) && +n > 0 ? Math.floor(+n) : 200));

function postgres(c) {
  const { Client } = require("pg");
  const open = async () => {
    const cl = new Client({ host: c.host, port: c.port || 5432, database: c.database, user: c.user, password: c.password,
      ssl: c.ssl ? { rejectUnauthorized: false } : undefined, connectionTimeoutMillis: 10000, application_name: "kitdeck-db" });
    await cl.connect();
    return cl;
  };
  // Runs fn in a transaction: read-only and rolled back, or committed when write is true.
  const tx = async (write, fn) => {
    const cl = await open();
    try {
      await cl.query(write ? "BEGIN" : "BEGIN READ ONLY");
      await cl.query("SET LOCAL statement_timeout = " + TIMEOUT_MS);
      const r = await fn(cl);
      await cl.query(write ? "COMMIT" : "ROLLBACK");
      return r;
    } catch (e) { await cl.query("ROLLBACK").catch(() => {}); throw e; }
    finally { await cl.end().catch(() => {}); }
  };
  const rows = async (sql, params) => tx(false, async (cl) => (await cl.query(sql, params)).rows);
  return {
    check: () => rows("select version() as version").then((r) => r[0].version),
    schemas: () => rows("select schema_name as schema from information_schema.schemata where schema_name not in ('pg_catalog','information_schema') and schema_name not like 'pg_toast%' and schema_name not like 'pg_temp%' order by 1"),
    tables: (schema) => rows("select c.relname as name, case c.relkind when 'v' then 'view' when 'm' then 'materialized view' else 'table' end as type, obj_description(c.oid, 'pg_class') as comment from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = coalesce($1, current_schema()) and c.relkind in ('r','p','v','m') order by 1", [schema || null]),
    describe: async (table, schema) => {
      const cols = await rows("select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, not a.attnotnull as nullable, pg_get_expr(d.adbin, d.adrelid) as default, col_description(c.oid, a.attnum) as comment, coalesce(a.attnum = any(i.indkey), false) as primary_key from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum left join pg_index i on i.indrelid = c.oid and i.indisprimary where n.nspname = coalesce($2, current_schema()) and c.relname = $1 order by a.attnum", [table, schema || null]);
      return cols;
    },
    query: async (sql, max) => tx(false, async (cl) => {
      const r = await cl.query("select * from (" + sql + ") kitdeck_q limit " + (max + 1));
      return r.rows;
    }),
    execute: async (sql) => tx(true, async (cl) => { const r = await cl.query(sql); return { command: r.command, rows_affected: r.rowCount, rows: (r.rows || []).slice(0, MAX_ROWS) }; }),
  };
}

function oracle(c) {
  const oracledb = require("oracledb"); // Thin mode: no Oracle Instant Client needed (Oracle 12.1 and later).
  oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
  oracledb.fetchAsString = [oracledb.CLOB, oracledb.NCLOB];
  const open = async () => {
    const cn = await oracledb.getConnection({ user: c.user, password: c.password, connectString: c.host + ":" + (c.port || 1521) + "/" + c.database });
    cn.callTimeout = TIMEOUT_MS;
    return cn;
  };
  const tx = async (write, fn) => {
    const cn = await open();
    try {
      if (!write) await cn.execute("SET TRANSACTION READ ONLY");
      const r = await fn(cn);
      if (write) await cn.commit(); else await cn.rollback();
      return r;
    } catch (e) { await cn.rollback().catch(() => {}); throw e; }
    finally { await cn.close().catch(() => {}); }
  };
  // Binds are named: node-oracledb fills positional binds in the order they appear, not by number.
  const rows = async (sql, binds, opts) => tx(false, async (cn) => (await cn.execute(sql, binds || {}, opts || {})).rows);
  return {
    check: () => rows("select banner as version from v$version where rownum = 1").then((r) => r[0] && r[0].VERSION).catch(() => rows("select 'Oracle' as version from dual").then((r) => r[0].VERSION)),
    schemas: () => rows("select username as schema from all_users where oracle_maintained = 'N' order by 1"),
    tables: (schema) => rows("select o.object_name as name, lower(o.object_type) as type, c.comments as \"COMMENT\" from all_objects o left join all_tab_comments c on c.owner = o.owner and c.table_name = o.object_name where o.owner = nvl(upper(:owner), sys_context('USERENV','CURRENT_SCHEMA')) and o.object_type in ('TABLE','VIEW','MATERIALIZED VIEW') order by 1", { owner: schema || null }),
    describe: (table, schema) => rows("select t.column_name as name, t.data_type || case when t.data_type in ('VARCHAR2','NVARCHAR2','CHAR','NCHAR','RAW') then '(' || t.char_length || ')' when t.data_type = 'NUMBER' and t.data_precision is not null then '(' || t.data_precision || ',' || t.data_scale || ')' end as type, case t.nullable when 'Y' then 1 else 0 end as nullable, t.data_default as \"DEFAULT\", c.comments as \"COMMENT\", case when exists (select 1 from all_constraints k join all_cons_columns kc on kc.owner = k.owner and kc.constraint_name = k.constraint_name where k.owner = t.owner and k.table_name = t.table_name and k.constraint_type = 'P' and kc.column_name = t.column_name) then 1 else 0 end as primary_key from all_tab_columns t left join all_col_comments c on c.owner = t.owner and c.table_name = t.table_name and c.column_name = t.column_name where t.owner = nvl(upper(:owner), sys_context('USERENV','CURRENT_SCHEMA')) and t.table_name = upper(:tbl) order by t.column_id", { tbl: table, owner: schema || null }),
    query: (sql, max) => rows(sql, [], { maxRows: max + 1 }),
    execute: (sql) => tx(true, async (cn) => { const r = await cn.execute(sql); return { rows_affected: r.rowsAffected ?? null, rows: (r.rows || []).slice(0, MAX_ROWS) }; }),
  };
}

const lower = (rows) => rows.map((r) => { const o = {}; for (const k of Object.keys(r)) o[k.toLowerCase()] = r[k]; return o; });

function db(c) {
  const d = c.kind === "oracle" ? oracle(c) : c.kind === "postgres" ? postgres(c) : null;
  if (!d) throw new Error("unknown kind " + c.kind);
  return d;
}

// ---------- MCP ----------

function toolList(c) {
  const what = (c.kind === "oracle" ? "Oracle" : "PostgreSQL") + " database '" + c.name + "' (" + c.user + "@" + c.host + "/" + c.database + ")";
  const t = [
    { name: "list_schemas", description: "Lists the schemas of the " + what + ".", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, openWorldHint: false } },
    { name: "list_tables", description: "Lists tables and views with their comments in a schema of the " + what + " (default: the user's current schema).", inputSchema: { type: "object", properties: { schema: { type: "string" } } }, annotations: { readOnlyHint: true, openWorldHint: false } },
    { name: "describe_table", description: "Columns of a table or view in the " + what + ": name, type, nullable, default, comment, primary key.", inputSchema: { type: "object", properties: { table: { type: "string" }, schema: { type: "string" } }, required: ["table"] }, annotations: { readOnlyHint: true, openWorldHint: false } },
    { name: "query", description: "Runs one read-only SELECT or WITH query on the " + what + " in a read-only transaction and returns up to max_rows rows (default 200, at most " + MAX_ROWS + ").", inputSchema: { type: "object", properties: { sql: { type: "string" }, max_rows: { type: "integer" } }, required: ["sql"] }, annotations: { readOnlyHint: true, openWorldHint: false } },
  ];
  if (c.write) t.push({ name: "execute", description: "Runs one writing statement (INSERT, UPDATE, DELETE, DDL) on the " + what + " and commits it. This connection allows writes; confirm with the user before changing data.", inputSchema: { type: "object", properties: { sql: { type: "string" } }, required: ["sql"] }, annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false } });
  return t;
}

async function callTool(c, name, args) {
  args = args || {};
  const d = db(c);
  if (name === "list_schemas") return lower(await d.schemas());
  if (name === "list_tables") return lower(await d.tables(args.schema));
  if (name === "describe_table") {
    if (!args.table) throw new Error("table is required");
    const cols = lower(await d.describe(args.table, args.schema));
    if (!cols.length) throw new Error("no table or view named " + args.table + " that this user can see");
    return cols.map((x) => ({ ...x, nullable: !!x.nullable, primary_key: !!x.primary_key }));
  }
  if (name === "query") {
    const g = readOnly(String(args.sql || ""));
    if (g.error) throw new Error(g.error);
    const max = clamp(args.max_rows);
    const rows = lower(await d.query(g.sql, max));
    return { rows: rows.slice(0, max), truncated: rows.length > max };
  }
  if (name === "execute" && c.write) {
    const s = single(String(args.sql || ""));
    if (s.error) throw new Error(s.error);
    return await d.execute(s.sql);
  }
  throw new Error("unknown tool " + name);
}

const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : Buffer.isBuffer(x) ? x.toString("hex") : x), 1);

async function handle(c, msg) {
  const { id, method, params } = msg;
  if (method === "initialize") {
    return { protocolVersion: (params && params.protocolVersion) || "2025-06-18", capabilities: { tools: {} },
      serverInfo: { name: "kitdeck-db", version: VERSION },
      instructions: "Database '" + c.name + "' (" + c.kind + (c.write ? ", writes allowed" : ", read-only") + "). Look at list_tables and describe_table before writing a query." };
  }
  if (method === "ping") return {};
  if (method === "tools/list") return { tools: toolList(c) };
  if (method === "tools/call") {
    try {
      const out = await callTool(c, params.name, params.arguments);
      return { content: [{ type: "text", text: json(out) }] };
    } catch (e) {
      return { content: [{ type: "text", text: String((e && e.message) || e) }], isError: true };
    }
  }
  if (id === undefined) return undefined; // a notification
  throw Object.assign(new Error("method not found: " + method), { code: -32601 });
}

function serve() {
  const c = config();
  let buf = "";
  const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (_e) { send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }); continue; }
      handle(c, msg).then((result) => {
        if (msg.id !== undefined && result !== undefined) send({ jsonrpc: "2.0", id: msg.id, result });
      }, (e) => { if (msg.id !== undefined) send({ jsonrpc: "2.0", id: msg.id, error: { code: e.code || -32603, message: String(e.message || e) } }); });
    }
  });
  process.stdin.on("end", () => process.exit(0));
}

// "--check": connect once and print {ok, version} or {ok:false, error}; used by "kitdeck db test".
async function check() {
  try {
    const version = await db(config()).check();
    process.stdout.write(JSON.stringify({ ok: true, version: version || null }) + "\n");
  } catch (e) {
    process.stdout.write(JSON.stringify({ ok: false, error: String((e && e.message) || e) }) + "\n");
    process.exitCode = 1;
  }
}

if (require.main === module) { if (process.argv.includes("--check")) check(); else serve(); }
module.exports = { blank, single, readOnly, toolList, handle };
