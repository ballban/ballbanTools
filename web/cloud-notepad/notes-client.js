(function initCloudNotepadClient(root) {
  "use strict";

  const STORAGE_KEY_PASSCODE = "cloud-notepad:passcode";
  const STORAGE_KEY_REMEMBER = "cloud-notepad:remember";

  /**
   * Filter and sort notes: pinned first, then updatedAt descending.
   */
  function filterAndSortNotes(notes, { query = "", pinnedOnly = false } = {}) {
    const normalizedQuery = String(query || "").trim().toLowerCase();
    const list = Array.isArray(notes) ? notes : [];

    return list
      .filter((note) => {
        if (!note) {
          return false;
        }
        if (pinnedOnly && !note.pinned) {
          return false;
        }
        if (!normalizedQuery) {
          return true;
        }
        const title = String(note.title || "").toLowerCase();
        const content = String(note.content || "").toLowerCase();
        return title.includes(normalizedQuery) || content.includes(normalizedQuery);
      })
      .slice()
      .sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) {
          return pinDiff;
        }
        return Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
      });
  }

  /**
   * Format a unix millisecond timestamp into a compact local date-time string.
   */
  function formatTimestamp(ms) {
    const value = Number(ms);
    if (!Number.isFinite(value) || value <= 0) {
      return "";
    }
    const date = new Date(value);
    const pad = (n) => String(n).padStart(2, "0");
    return (
      `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
      `${pad(date.getHours())}:${pad(date.getMinutes())}`
    );
  }

  /**
   * Build display title when a note has an empty title.
   */
  function getDisplayTitle(note) {
    const title = String(note?.title || "").trim();
    if (title) {
      return title;
    }
    const firstLine = String(note?.content || "")
      .split(/\r?\n/)
      .find((line) => line.trim().length > 0);
    if (!firstLine) {
      return "未命名笔记";
    }
    const trimmed = firstLine.trim();
    return trimmed.length > 40 ? `${trimmed.slice(0, 40)}...` : trimmed;
  }

  /**
   * Parse JSON safely from a Fetch Response and raise a descriptive Error on non-2xx.
   */
  async function parseApiResponse(response) {
    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const error = new Error(
        data?.error || `请求失败（HTTP ${response.status}）`,
      );
      error.status = response.status;
      error.code = data?.code || "";
      throw error;
    }

    if (data === null) {
      throw new Error("服务器返回了无效的数据格式（确认已通过 Cloudflare Pages 部署 Functions）");
    }

    return data;
  }

  function createApiClient({ baseUrl = "/api", fetchImpl = root.fetch.bind(root), getPasscode }) {
    async function request(path, { method = "GET", body, passcode } = {}) {
      const headers = {};
      const activePasscode = passcode !== undefined ? passcode : getPasscode?.();
      if (activePasscode) {
        headers["X-Passcode"] = activePasscode;
      }
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
      }

      const response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return parseApiResponse(response);
    }

    return {
      getStatus: () => request("/status"),
      verifyPasscode: (passcode) =>
        request("/auth", { method: "POST", body: { passcode }, passcode }),
      listNotes: () => request("/notes"),
      createNote: (payload) => request("/notes", { method: "POST", body: payload }),
      updateNote: (id, payload) =>
        request(`/notes/${encodeURIComponent(id)}`, { method: "PUT", body: payload }),
      deleteNote: (id) =>
        request(`/notes/${encodeURIComponent(id)}`, { method: "DELETE" }),
    };
  }

  root.CloudNotepadClient = {
    STORAGE_KEY_PASSCODE,
    STORAGE_KEY_REMEMBER,
    createApiClient,
    filterAndSortNotes,
    formatTimestamp,
    getDisplayTitle,
    parseApiResponse,
  };
})(globalThis);
