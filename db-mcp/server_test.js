// node --test db-mcp/server_test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { readOnly, single, blank, toolList } = require("./server.js");

test("plain SELECT and WITH pass", () => {
  assert.ok(!readOnly("select * from dual").error);
  assert.ok(!readOnly("  SELECT 1;  ").error);
  assert.ok(!readOnly("with a as (select 1 x) select * from a").error);
  assert.ok(!readOnly("(select 1) union (select 2)").error);
  assert.equal(readOnly("select 1;").sql, "select 1");
});
test("column names like comment or set pass", () => {
  assert.ok(!readOnly("select comment, set_id from t").error);
});
test("writes and several statements are refused", () => {
  for (const s of ["insert into t values (1)", "update t set a = 1", "delete from t", "drop table t",
    "select 1; delete from t", "with x as (delete from t returning *) select * from x",
    "select * into newt from t", "select * from t for update", "begin; select 1", ""])
    assert.ok(readOnly(s).error, s);
});
test("keywords inside quotes or comments do not count", () => {
  assert.ok(!readOnly("select 'delete from t; drop' as x from dual").error);
  assert.ok(!readOnly("select 1 -- delete\n from dual").error);
  assert.ok(!readOnly("select /* drop; */ 1 from dual").error);
  assert.ok(!readOnly("select $$ insert; $$ as x").error);
  assert.ok(!readOnly('select "into" from t').error);
  assert.ok(readOnly("select 'it''s' ; drop table t").error);
});
test("single keeps one statement", () => {
  assert.ok(single("a; b").error);
  assert.equal(single("update t set a = ';'").sql, "update t set a = ';'");
  assert.equal(blank("a 'b' c").includes("b"), false);
});
test("execute is offered only with write", () => {
  const c = { name: "n", kind: "postgres", user: "u", host: "h", database: "d" };
  assert.ok(!toolList(c).some((t) => t.name === "execute"));
  const ex = toolList({ ...c, write: true }).find((t) => t.name === "execute");
  assert.ok(ex && ex.annotations.destructiveHint === true && ex.annotations.readOnlyHint === false);
});
test("speaks MCP over stdio without connecting", async () => {
  const p = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    env: { ...process.env, KITDECK_DB_CONFIG: JSON.stringify({ name: "t", kind: "postgres", host: "127.0.0.1", port: 1, database: "d", user: "u" }), KITDECK_DB_PASSWORD: "x" } });
  let out = "";
  p.stdout.on("data", (d) => { out += d; });
  const send = (o) => p.stdin.write(JSON.stringify(o) + "\n");
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "query", arguments: { sql: "delete from t" } } });
  await new Promise((r) => setTimeout(r, 800));
  p.stdin.end();
  await new Promise((r) => p.on("close", r));
  const msgs = out.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(msgs.find((m) => m.id === 1).result.serverInfo.name, "kitdeck-db");
  const tools = msgs.find((m) => m.id === 2).result.tools;
  assert.deepEqual(tools.map((t) => t.name), ["list_schemas", "list_tables", "describe_table", "query"]);
  // Codex runs read-only tools without asking only when they say so.
  assert.ok(tools.every((t) => t.annotations && t.annotations.readOnlyHint === true));
  const r3 = msgs.find((m) => m.id === 3).result;
  assert.equal(r3.isError, true);
  assert.match(r3.content[0].text, /only SELECT or WITH/);
});
