const MAX_TITLE_LENGTH = 200;
const MAX_CONTENT_LENGTH = 100000;

const CREATE_NOTES_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`;

const CREATE_NOTES_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_notes_pinned_updated
ON notes (pinned DESC, updated_at DESC)`;

const initializedDatabases = new WeakSet();

/**
 * Create a JSON Response with no-store cache headers.
 */
export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Normalize a D1 row into the API note shape.
 */
export function serializeNote(row) {
  return {
    id: String(row.id),
    title: typeof row.title === "string" ? row.title : "",
    content: typeof row.content === "string" ? row.content : "",
    pinned: Boolean(row.pinned),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

/**
 * Constant-time string comparison using SHA-256 digests so passcode length
 * and prefix matches do not leak via timing differences.
 */
export async function timingSafeEqualStrings(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

/**
 * Extract passcode from X-Passcode or Authorization: Bearer <passcode>.
 */
export function extractPasscode(request) {
  const headerPasscode = request.headers.get("X-Passcode");
  if (headerPasscode !== null) {
    return headerPasscode;
  }
  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : "";
}

/**
 * Verify server configuration and request passcode.
 * Returns null if authorized, or an error Response if rejected.
 */
export async function requireAuthorized(request, env, { requireDb = true } = {}) {
  const configuredPasscode = typeof env?.PASSCODE === "string" ? env.PASSCODE : "";
  if (!configuredPasscode) {
    return jsonResponse(
      {
        error: "服务端未配置访问口令（PASSCODE 环境变量缺失）",
        code: "PASSCODE_NOT_CONFIGURED",
      },
      503,
    );
  }

  if (requireDb && !env?.DB) {
    return jsonResponse(
      {
        error: "服务端未绑定 Cloudflare D1 数据库（变量名需为 DB）",
        code: "DB_NOT_BOUND",
      },
      503,
    );
  }

  const provided = extractPasscode(request);
  if (!provided || !(await timingSafeEqualStrings(provided, configuredPasscode))) {
    return jsonResponse(
      {
        error: "口令错误或未登录",
        code: "UNAUTHORIZED",
      },
      401,
    );
  }

  return null;
}

/**
 * Ensure the notes table and index exist in D1.
 */
export async function ensureSchema(db) {
  if (initializedDatabases.has(db)) {
    return;
  }
  await db.prepare(CREATE_NOTES_TABLE_SQL).run();
  await db.prepare(CREATE_NOTES_INDEX_SQL).run();
  initializedDatabases.add(db);
}

/**
 * Parse JSON request body safely.
 */
async function readJsonBody(request) {
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { error: jsonResponse({ error: "请求体必须是 JSON 对象" }, 400) };
    }
    return { body };
  } catch {
    return { error: jsonResponse({ error: "无效的 JSON 请求体" }, 400) };
  }
}

/**
 * Validate note payload for create or update.
 */
export function validateNoteInput(body, { partial = false } = {}) {
  const result = {};

  if (!partial || Object.hasOwn(body, "title")) {
    const rawTitle = body.title ?? "";
    if (typeof rawTitle !== "string") {
      return { error: "标题必须是字符串" };
    }
    const trimmedTitle = rawTitle.trim();
    if (trimmedTitle.length > MAX_TITLE_LENGTH) {
      return { error: `标题不能超过 ${MAX_TITLE_LENGTH} 个字符` };
    }
    result.title = trimmedTitle;
  }

  if (!partial || Object.hasOwn(body, "content")) {
    const rawContent = body.content;
    if (typeof rawContent !== "string" || rawContent.length === 0) {
      return { error: "内容不能为空" };
    }
    if (rawContent.length > MAX_CONTENT_LENGTH) {
      return { error: `内容不能超过 ${MAX_CONTENT_LENGTH} 个字符` };
    }
    result.content = rawContent;
  }

  if (!partial || Object.hasOwn(body, "pinned")) {
    if (body.pinned !== undefined && typeof body.pinned !== "boolean") {
      return { error: "pinned 必须是布尔值" };
    }
    result.pinned = Boolean(body.pinned);
  }

  if (partial && Object.keys(result).length === 0) {
    return { error: "没有提供需要更新的字段" };
  }

  return { data: result };
}

export async function handleStatus(env) {
  return jsonResponse({
    ok: true,
    dbBound: Boolean(env?.DB),
    passcodeConfigured: Boolean(typeof env?.PASSCODE === "string" && env.PASSCODE.length > 0),
  });
}

export async function handleAuth(request, env) {
  const configuredPasscode = typeof env?.PASSCODE === "string" ? env.PASSCODE : "";
  if (!configuredPasscode) {
    return jsonResponse(
      {
        error: "服务端未配置访问口令（PASSCODE 环境变量缺失）",
        code: "PASSCODE_NOT_CONFIGURED",
      },
      503,
    );
  }

  let provided = extractPasscode(request);
  if (!provided) {
    const parsed = await readJsonBody(request);
    if (parsed.error) {
      return parsed.error;
    }
    provided = typeof parsed.body.passcode === "string" ? parsed.body.passcode : "";
  }

  if (!provided || !(await timingSafeEqualStrings(provided, configuredPasscode))) {
    return jsonResponse({ error: "口令错误", code: "UNAUTHORIZED" }, 401);
  }

  return jsonResponse({
    ok: true,
    dbBound: Boolean(env?.DB),
  });
}

export async function handleListNotes(request, env) {
  const authError = await requireAuthorized(request, env);
  if (authError) {
    return authError;
  }

  await ensureSchema(env.DB);
  const { results } = await env.DB.prepare(
    "SELECT id, title, content, pinned, created_at, updated_at FROM notes ORDER BY pinned DESC, updated_at DESC",
  ).all();

  return jsonResponse({
    notes: (results || []).map(serializeNote),
  });
}

export async function handleCreateNote(request, env, { generateId = () => crypto.randomUUID(), now = () => Date.now() } = {}) {
  const authError = await requireAuthorized(request, env);
  if (authError) {
    return authError;
  }

  const parsed = await readJsonBody(request);
  if (parsed.error) {
    return parsed.error;
  }

  const validation = validateNoteInput(parsed.body, { partial: false });
  if (validation.error) {
    return jsonResponse({ error: validation.error }, 400);
  }

  await ensureSchema(env.DB);
  const timestamp = now();
  const id = generateId();
  const { title, content, pinned } = validation.data;

  await env.DB.prepare(
    "INSERT INTO notes (id, title, content, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(id, title, content, pinned ? 1 : 0, timestamp, timestamp)
    .run();

  return jsonResponse(
    {
      note: {
        id,
        title,
        content,
        pinned,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    },
    201,
  );
}

export async function handleUpdateNote(request, env, id, { now = () => Date.now() } = {}) {
  const authError = await requireAuthorized(request, env);
  if (authError) {
    return authError;
  }

  if (typeof id !== "string" || !id.trim()) {
    return jsonResponse({ error: "无效的笔记 ID" }, 400);
  }

  const parsed = await readJsonBody(request);
  if (parsed.error) {
    return parsed.error;
  }

  const validation = validateNoteInput(parsed.body, { partial: true });
  if (validation.error) {
    return jsonResponse({ error: validation.error }, 400);
  }

  await ensureSchema(env.DB);
  const existing = await env.DB.prepare(
    "SELECT id, title, content, pinned, created_at, updated_at FROM notes WHERE id = ?",
  )
    .bind(id)
    .first();

  if (!existing) {
    return jsonResponse({ error: "笔记不存在或已被删除" }, 404);
  }

  const nextTitle = Object.hasOwn(validation.data, "title") ? validation.data.title : existing.title;
  const nextContent = Object.hasOwn(validation.data, "content")
    ? validation.data.content
    : existing.content;
  const nextPinned = Object.hasOwn(validation.data, "pinned")
    ? validation.data.pinned
    : Boolean(existing.pinned);
  const timestamp = now();

  await env.DB.prepare(
    "UPDATE notes SET title = ?, content = ?, pinned = ?, updated_at = ? WHERE id = ?",
  )
    .bind(nextTitle, nextContent, nextPinned ? 1 : 0, timestamp, id)
    .run();

  return jsonResponse({
    note: {
      id: String(existing.id),
      title: nextTitle,
      content: nextContent,
      pinned: nextPinned,
      createdAt: Number(existing.created_at),
      updatedAt: timestamp,
    },
  });
}

export async function handleDeleteNote(request, env, id) {
  const authError = await requireAuthorized(request, env);
  if (authError) {
    return authError;
  }

  if (typeof id !== "string" || !id.trim()) {
    return jsonResponse({ error: "无效的笔记 ID" }, 400);
  }

  await ensureSchema(env.DB);
  const result = await env.DB.prepare("DELETE FROM notes WHERE id = ?").bind(id).run();
  const changes = Number(result?.meta?.changes ?? 0);
  if (changes === 0) {
    return jsonResponse({ error: "笔记不存在或已被删除" }, 404);
  }

  return jsonResponse({ ok: true, id });
}
