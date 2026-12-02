import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

import {
  handleAuth,
  handleCreateNote,
  handleDeleteNote,
  handleListNotes,
  handleStatus,
  handleUpdateNote,
  timingSafeEqualStrings,
  validateNoteInput,
} from "../../../functions/_lib/notes-service.js";

const clientContext = { console, URLSearchParams };
clientContext.globalThis = clientContext;
vm.runInNewContext(
  readFileSync(new URL("../notes-client.js", import.meta.url), "utf8"),
  clientContext,
);
const {
  createApiClient,
  filterAndSortNotes,
  formatTimestamp,
  getDisplayTitle,
} = clientContext.CloudNotepadClient;

/**
 * Minimal in-memory mock of Cloudflare D1 Database.
 */
function createMockD1() {
  let tableCreated = false;
  const rows = new Map();

  return {
    get tableCreated() {
      return tableCreated;
    },
    prepare(sql) {
      let params = [];
      const statement = {
        bind(...args) {
          params = args;
          return statement;
        },
        async run() {
          if (sql.includes("CREATE TABLE IF NOT EXISTS notes")) {
            tableCreated = true;
            return { success: true, meta: { changes: 0 } };
          }
          if (sql.includes("CREATE INDEX IF NOT EXISTS")) {
            return { success: true, meta: { changes: 0 } };
          }
          if (!tableCreated) {
            throw new Error("no such table: notes");
          }
          if (sql.startsWith("INSERT INTO notes")) {
            const [id, title, content, pinned, createdAt, updatedAt] = params;
            rows.set(id, {
              id,
              title,
              content,
              pinned,
              created_at: createdAt,
              updated_at: updatedAt,
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith("UPDATE notes SET")) {
            const [title, content, pinned, updatedAt, id] = params;
            const existing = rows.get(id);
            if (!existing) {
              return { success: true, meta: { changes: 0 } };
            }
            rows.set(id, {
              ...existing,
              title,
              content,
              pinned,
              updated_at: updatedAt,
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith("DELETE FROM notes WHERE id = ?")) {
            const [id] = params;
            const existed = rows.delete(id);
            return { success: true, meta: { changes: existed ? 1 : 0 } };
          }
          throw new Error(`Unsupported SQL in mock run(): ${sql}`);
        },
        async first() {
          if (!tableCreated) {
            throw new Error("no such table: notes");
          }
          if (sql.includes("WHERE id = ?")) {
            return rows.get(params[0]) || null;
          }
          throw new Error(`Unsupported SQL in mock first(): ${sql}`);
        },
        async all() {
          if (!tableCreated) {
            throw new Error("no such table: notes");
          }
          const sorted = Array.from(rows.values()).sort((a, b) => {
            if (b.pinned !== a.pinned) {
              return b.pinned - a.pinned;
            }
            return b.updated_at - a.updated_at;
          });
          return { results: sorted, success: true };
        },
      };
      return statement;
    },
  };
}

test("timingSafeEqualStrings matches identical strings and rejects mismatches", async () => {
  assert.equal(await timingSafeEqualStrings("secret-123", "secret-123"), true);
  assert.equal(await timingSafeEqualStrings("secret-123", "secret-124"), false);
  assert.equal(await timingSafeEqualStrings("secret", "secret-longer"), false);
  assert.equal(await timingSafeEqualStrings("secret", null), false);
});

test("handleStatus reports D1 and PASSCODE readiness without exposing secrets", async () => {
  const res = await handleStatus({ DB: createMockD1(), PASSCODE: "top-secret" });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, {
    ok: true,
    dbBound: true,
    passcodeConfigured: true,
  });
});

test("notes endpoints enforce PASSCODE configuration, DB binding, and auth", async () => {
  const noPasscodeRes = await handleListNotes(new Request("https://example.com/api/notes"), {
    DB: createMockD1(),
  });
  assert.equal(noPasscodeRes.status, 503);

  const noDbRes = await handleListNotes(
    new Request("https://example.com/api/notes", {
      headers: { "X-Passcode": "abc" },
    }),
    { PASSCODE: "abc" },
  );
  assert.equal(noDbRes.status, 503);

  const badAuthRes = await handleListNotes(
    new Request("https://example.com/api/notes", {
      headers: { "X-Passcode": "wrong" },
    }),
    { DB: createMockD1(), PASSCODE: "abc" },
  );
  assert.equal(badAuthRes.status, 401);

  const authOkRes = await handleAuth(
    new Request("https://example.com/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "abc" }),
    }),
    { DB: createMockD1(), PASSCODE: "abc" },
  );
  assert.equal(authOkRes.status, 200);
});

test("CRUD lifecycle auto-initializes schema and supports create, list, update, delete", async () => {
  const env = { DB: createMockD1(), PASSCODE: "my-pass" };
  const headers = {
    "Content-Type": "application/json",
    "X-Passcode": "my-pass",
  };

  let clock = 1000;
  let seq = 0;
  const opts = {
    generateId: () => `note-${++seq}`,
    now: () => (clock += 100),
  };

  const create1 = await handleCreateNote(
    new Request("https://example.com/api/notes", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "  First  ", content: "hello world", pinned: false }),
    }),
    env,
    opts,
  );
  assert.equal(create1.status, 201);
  assert.equal(env.DB.tableCreated, true);
  const created1 = (await create1.json()).note;
  assert.equal(created1.id, "note-1");
  assert.equal(created1.title, "First");
  assert.equal(created1.pinned, false);

  const create2 = await handleCreateNote(
    new Request("https://example.com/api/notes", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "", content: "pinned text", pinned: true }),
    }),
    env,
    opts,
  );
  assert.equal(create2.status, 201);

  const listRes = await handleListNotes(
    new Request("https://example.com/api/notes", { headers: { Authorization: "Bearer my-pass" } }),
    env,
  );
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json();
  assert.deepEqual(
    listBody.notes.map((n) => n.id),
    ["note-2", "note-1"],
  );

  const updateRes = await handleUpdateNote(
    new Request("https://example.com/api/notes/note-1", {
      method: "PUT",
      headers,
      body: JSON.stringify({ content: "updated string", pinned: true }),
    }),
    env,
    "note-1",
    opts,
  );
  assert.equal(updateRes.status, 200);
  const updated = (await updateRes.json()).note;
  assert.equal(updated.title, "First");
  assert.equal(updated.content, "updated string");
  assert.equal(updated.pinned, true);

  const deleteRes = await handleDeleteNote(
    new Request("https://example.com/api/notes/note-2", {
      method: "DELETE",
      headers: { "X-Passcode": "my-pass" },
    }),
    env,
    "note-2",
  );
  assert.equal(deleteRes.status, 200);

  const deleteMissingRes = await handleDeleteNote(
    new Request("https://example.com/api/notes/note-2", {
      method: "DELETE",
      headers: { "X-Passcode": "my-pass" },
    }),
    env,
    "note-2",
  );
  assert.equal(deleteMissingRes.status, 404);
});

test("validateNoteInput enforces required content and field types", () => {
  assert.equal(validateNoteInput({ title: "t", content: "" }).error, "内容不能为空");
  assert.equal(
    validateNoteInput({ content: "ok", pinned: "yes" }).error,
    "pinned 必须是布尔值",
  );
  assert.equal(validateNoteInput({}, { partial: true }).error, "没有提供需要更新的字段");
});

test("client helpers filter, sort, format timestamps, and call API headers correctly", async () => {
  const notes = [
    { id: "1", title: "Docker", content: "docker ps", pinned: false, updatedAt: 300 },
    { id: "2", title: "", content: "git status\nline2", pinned: true, updatedAt: 100 },
    { id: "3", title: "SQL", content: "SELECT * FROM notes", pinned: false, updatedAt: 200 },
  ];

  assert.deepEqual(
    filterAndSortNotes(notes).map((n) => n.id),
    ["2", "1", "3"],
  );
  assert.deepEqual(
    filterAndSortNotes(notes, { query: "select" }).map((n) => n.id),
    ["3"],
  );
  assert.deepEqual(
    filterAndSortNotes(notes, { pinnedOnly: true }).map((n) => n.id),
    ["2"],
  );
  assert.equal(getDisplayTitle(notes[1]), "git status");
  assert.match(formatTimestamp(1700000000000), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

  const calls = [];
  const client = createApiClient({
    baseUrl: "/api",
    getPasscode: () => "pass-99",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ notes: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  await client.listNotes();
  assert.equal(calls[0].url, "/api/notes");
  assert.equal(calls[0].init.headers["X-Passcode"], "pass-99");
});
