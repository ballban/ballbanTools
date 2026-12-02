(function initCloudNotepadApp() {
  "use strict";

  const {
    STORAGE_KEY_PASSCODE,
    STORAGE_KEY_REMEMBER,
    createApiClient,
    filterAndSortNotes,
    formatTimestamp,
    getDisplayTitle,
  } = globalThis.CloudNotepadClient;

  const state = {
    passcode: "",
    rememberPasscode: true,
    unlocked: false,
    notes: [],
    query: "",
    pinnedOnly: false,
    editingId: null,
    confirmDeleteId: null,
    expandedIds: new Set(),
    busy: false,
  };

  const els = {
    sessionActions: document.getElementById("session-actions"),
    syncStatus: document.getElementById("sync-status"),
    refreshBtn: document.getElementById("refresh-btn"),
    exportBtn: document.getElementById("export-btn"),
    lockBtn: document.getElementById("lock-btn"),
    toast: document.getElementById("toast"),
    setupBanner: document.getElementById("setup-banner"),
    setupSummary: document.getElementById("setup-summary"),
    setupChecklist: document.getElementById("setup-checklist"),
    lockSection: document.getElementById("lock-section"),
    unlockForm: document.getElementById("unlock-form"),
    passcodeInput: document.getElementById("passcode-input"),
    togglePasscodeBtn: document.getElementById("toggle-passcode-btn"),
    rememberCheckbox: document.getElementById("remember-checkbox"),
    lockError: document.getElementById("lock-error"),
    unlockBtn: document.getElementById("unlock-btn"),
    workspaceSection: document.getElementById("workspace-section"),
    createForm: document.getElementById("create-form"),
    createTitle: document.getElementById("create-title"),
    createContent: document.getElementById("create-content"),
    createPinned: document.getElementById("create-pinned"),
    createCharCount: document.getElementById("create-char-count"),
    createSubmitBtn: document.getElementById("create-submit-btn"),
    searchInput: document.getElementById("search-input"),
    filterAllBtn: document.getElementById("filter-all-btn"),
    filterPinnedBtn: document.getElementById("filter-pinned-btn"),
    notesCount: document.getElementById("notes-count"),
    notesList: document.getElementById("notes-list"),
  };

  const api = createApiClient({
    baseUrl: "/api",
    getPasscode: () => state.passcode,
  });

  let toastTimer = null;

  function showToast(message, type = "ok") {
    if (toastTimer) {
      clearTimeout(toastTimer);
    }
    els.toast.textContent = message;
    els.toast.className = `toast is-${type}`;
    els.toast.hidden = false;
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 3200);
  }

  function setSyncStatus(text, mode = "ok") {
    els.syncStatus.textContent = text;
    els.syncStatus.className = "sync-pill";
    if (mode === "busy") {
      els.syncStatus.classList.add("is-busy");
    } else if (mode === "error") {
      els.syncStatus.classList.add("is-error");
    }
  }

  function savePasscodePreference(passcode, remember) {
    try {
      localStorage.setItem(STORAGE_KEY_REMEMBER, remember ? "1" : "0");
      if (remember && passcode) {
        localStorage.setItem(STORAGE_KEY_PASSCODE, passcode);
      } else {
        localStorage.removeItem(STORAGE_KEY_PASSCODE);
      }
    } catch {
      // Ignore storage access errors in restricted browsing contexts.
    }
  }

  function loadPasscodePreference() {
    try {
      const rememberRaw = localStorage.getItem(STORAGE_KEY_REMEMBER);
      state.rememberPasscode = rememberRaw !== "0";
      els.rememberCheckbox.checked = state.rememberPasscode;
      const saved = state.rememberPasscode ? localStorage.getItem(STORAGE_KEY_PASSCODE) || "" : "";
      return saved;
    } catch {
      return "";
    }
  }

  function renderSetupBanner({ dbBound, passcodeConfigured, unreachableReason }) {
    const items = [];
    if (unreachableReason) {
      els.setupSummary.textContent =
        "未能连接到 /api/status。如果你正在直接双击打开本地 HTML，这是正常现象——Functions 需要在 Cloudflare Pages 或 wrangler pages dev 环境中运行。";
      items.push(`检测详情：${unreachableReason}`);
    } else {
      els.setupSummary.textContent =
        "已检测到 Pages Functions，但 Cloudflare 后台还有以下配置未完成：";
      if (!dbBound) {
        items.push("在 Cloudflare Pages -> Settings -> Bindings 添加 D1 database 绑定，变量名填写 DB。");
      }
      if (!passcodeConfigured) {
        items.push(
          "在 Cloudflare Pages -> Settings -> Environment variables 添加 PASSCODE（设为你的解锁口令）并重新部署。",
        );
      }
    }

    if (items.length === 0) {
      els.setupBanner.hidden = true;
      return;
    }

    els.setupChecklist.replaceChildren(
      ...items.map((text) => {
        const li = document.createElement("li");
        li.textContent = text;
        return li;
      }),
    );
    els.setupBanner.hidden = false;
  }

  function setUnlocked(unlocked) {
    state.unlocked = unlocked;
    els.lockSection.hidden = unlocked;
    els.workspaceSection.hidden = !unlocked;
    els.sessionActions.hidden = !unlocked;
    if (!unlocked) {
      state.notes = [];
      state.editingId = null;
      state.confirmDeleteId = null;
      els.notesList.replaceChildren();
    }
  }

  function handleUnauthorized(message = "口令已失效或不正确，请重新输入") {
    state.passcode = "";
    savePasscodePreference("", state.rememberPasscode);
    setUnlocked(false);
    els.lockError.textContent = message;
    els.lockError.hidden = false;
    els.passcodeInput.focus();
  }

  async function refreshNotes({ silent = false } = {}) {
    setSyncStatus("同步中...", "busy");
    try {
      const data = await api.listNotes();
      state.notes = Array.isArray(data.notes) ? data.notes : [];
      setSyncStatus("已同步", "ok");
      renderNotes();
      if (!silent) {
        showToast("已从云端刷新笔记", "ok");
      }
    } catch (error) {
      setSyncStatus("同步失败", "error");
      if (error.status === 401) {
        handleUnauthorized(error.message);
        return;
      }
      showToast(error.message || "加载笔记失败", "error");
    }
  }

  async function unlockWithPasscode(passcode, { remember, silentError = false } = {}) {
    els.lockError.hidden = true;
    els.unlockBtn.disabled = true;
    els.unlockBtn.textContent = "验证中...";

    try {
      const authResult = await api.verifyPasscode(passcode);
      if (authResult.dbBound === false) {
        renderSetupBanner({ dbBound: false, passcodeConfigured: true });
        throw new Error("口令正确，但尚未绑定 Cloudflare D1 数据库（DB）");
      }

      state.passcode = passcode;
      state.rememberPasscode = Boolean(remember);
      savePasscodePreference(passcode, state.rememberPasscode);
      setUnlocked(true);
      await refreshNotes({ silent: true });
    } catch (error) {
      if (!silentError) {
        els.lockError.textContent = error.message || "解锁失败";
        els.lockError.hidden = false;
      }
      if (error.status === 401) {
        savePasscodePreference("", state.rememberPasscode);
      }
    } finally {
      els.unlockBtn.disabled = false;
      els.unlockBtn.textContent = "解锁并加载笔记";
    }
  }

  async function copyText(text, triggerButton) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const helper = document.createElement("textarea");
        helper.value = text;
        helper.setAttribute("readonly", "");
        helper.style.position = "fixed";
        helper.style.opacity = "0";
        document.body.appendChild(helper);
        helper.select();
        document.execCommand("copy");
        document.body.removeChild(helper);
      }
      const original = triggerButton.textContent;
      triggerButton.textContent = "已复制 ✓";
      setTimeout(() => {
        triggerButton.textContent = original;
      }, 1500);
    } catch {
      showToast("复制失败，请手动选中复制", "error");
    }
  }

  function createButton(label, className, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  function renderNoteCard(note) {
    const card = document.createElement("article");
    card.className = `panel note-card${note.pinned ? " is-pinned" : ""}`;
    card.dataset.noteId = note.id;

    if (state.editingId === note.id) {
      const form = document.createElement("form");
      form.className = "note-edit-form";

      const titleInput = document.createElement("input");
      titleInput.type = "text";
      titleInput.maxLength = 200;
      titleInput.value = note.title || "";
      titleInput.placeholder = "标题（可选）";
      titleInput.setAttribute("aria-label", "编辑标题");

      const contentTextarea = document.createElement("textarea");
      contentTextarea.rows = Math.min(14, Math.max(4, note.content.split(/\r?\n/).length + 1));
      contentTextarea.maxLength = 100000;
      contentTextarea.value = note.content;
      contentTextarea.required = true;
      contentTextarea.setAttribute("aria-label", "编辑内容");

      const footer = document.createElement("div");
      footer.className = "note-edit-footer";

      const pinLabel = document.createElement("label");
      pinLabel.className = "checkbox-row";
      const pinCheckbox = document.createElement("input");
      pinCheckbox.type = "checkbox";
      pinCheckbox.checked = Boolean(note.pinned);
      const pinText = document.createElement("span");
      pinText.textContent = "置顶";
      pinLabel.append(pinCheckbox, pinText);

      const buttons = document.createElement("div");
      buttons.className = "note-edit-buttons";
      const cancelBtn = createButton("取消", "btn btn-ghost btn-sm", () => {
        state.editingId = null;
        renderNotes();
      });
      const saveBtn = document.createElement("button");
      saveBtn.type = "submit";
      saveBtn.className = "btn btn-primary btn-sm";
      saveBtn.textContent = "保存修改";
      buttons.append(cancelBtn, saveBtn);

      footer.append(pinLabel, buttons);
      form.append(titleInput, contentTextarea, footer);

      const submitEdit = async (event) => {
        if (event) {
          event.preventDefault();
        }
        if (!contentTextarea.value) {
          showToast("内容不能为空", "error");
          contentTextarea.focus();
          return;
        }
        saveBtn.disabled = true;
        saveBtn.textContent = "保存中...";
        setSyncStatus("保存中...", "busy");
        try {
          const result = await api.updateNote(note.id, {
            title: titleInput.value,
            content: contentTextarea.value,
            pinned: pinCheckbox.checked,
          });
          state.notes = state.notes.map((item) => (item.id === note.id ? result.note : item));
          state.editingId = null;
          setSyncStatus("已同步", "ok");
          renderNotes();
          showToast("笔记已更新", "ok");
        } catch (error) {
          setSyncStatus("同步失败", "error");
          if (error.status === 401) {
            handleUnauthorized(error.message);
            return;
          }
          showToast(error.message || "更新失败", "error");
          saveBtn.disabled = false;
          saveBtn.textContent = "保存修改";
        }
      };

      form.addEventListener("submit", submitEdit);
      contentTextarea.addEventListener("keydown", (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          submitEdit(event);
        } else if (event.key === "Escape") {
          state.editingId = null;
          renderNotes();
        }
      });

      card.appendChild(form);
      return card;
    }

    const header = document.createElement("div");
    header.className = "note-card-header";

    const titleBlock = document.createElement("div");
    titleBlock.className = "note-title-block";

    const titleLine = document.createElement("div");
    titleLine.className = "note-title-line";
    if (note.pinned) {
      const pinTag = document.createElement("span");
      pinTag.className = "pin-tag";
      pinTag.textContent = "置顶";
      titleLine.appendChild(pinTag);
    }
    const titleEl = document.createElement("h3");
    titleEl.className = "note-title";
    titleEl.textContent = getDisplayTitle(note);
    titleLine.appendChild(titleEl);

    const metaEl = document.createElement("div");
    metaEl.className = "note-meta";
    const updatedLabel = formatTimestamp(note.updatedAt);
    metaEl.textContent = `${updatedLabel ? `更新于 ${updatedLabel} · ` : ""}${note.content.length} 字符`;

    titleBlock.append(titleLine, metaEl);

    const actions = document.createElement("div");
    actions.className = "note-actions";

    const copyBtn = createButton("复制", "btn btn-secondary btn-sm", () => {
      copyText(note.content, copyBtn);
    });
    const pinBtn = createButton(
      note.pinned ? "取消置顶" : "置顶",
      "btn btn-ghost btn-sm",
      async () => {
        pinBtn.disabled = true;
        setSyncStatus("同步中...", "busy");
        try {
          const result = await api.updateNote(note.id, { pinned: !note.pinned });
          state.notes = state.notes.map((item) => (item.id === note.id ? result.note : item));
          setSyncStatus("已同步", "ok");
          renderNotes();
        } catch (error) {
          setSyncStatus("同步失败", "error");
          if (error.status === 401) {
            handleUnauthorized(error.message);
            return;
          }
          showToast(error.message || "更新置顶状态失败", "error");
          pinBtn.disabled = false;
        }
      },
    );
    const editBtn = createButton("编辑", "btn btn-ghost btn-sm", () => {
      state.confirmDeleteId = null;
      state.editingId = note.id;
      renderNotes();
    });

    actions.append(copyBtn, pinBtn, editBtn);

    if (state.confirmDeleteId === note.id) {
      const confirmBtn = createButton("确认删除", "btn btn-danger btn-sm", async () => {
        confirmBtn.disabled = true;
        confirmBtn.textContent = "删除中...";
        setSyncStatus("删除中...", "busy");
        try {
          await api.deleteNote(note.id);
          state.notes = state.notes.filter((item) => item.id !== note.id);
          state.confirmDeleteId = null;
          setSyncStatus("已同步", "ok");
          renderNotes();
          showToast("笔记已删除", "ok");
        } catch (error) {
          setSyncStatus("同步失败", "error");
          if (error.status === 401) {
            handleUnauthorized(error.message);
            return;
          }
          showToast(error.message || "删除失败", "error");
          confirmBtn.disabled = false;
          confirmBtn.textContent = "确认删除";
        }
      });
      const cancelDeleteBtn = createButton("取消", "btn btn-ghost btn-sm", () => {
        state.confirmDeleteId = null;
        renderNotes();
      });
      actions.append(confirmBtn, cancelDeleteBtn);
    } else {
      const deleteBtn = createButton("删除", "btn btn-danger btn-sm", () => {
        state.confirmDeleteId = note.id;
        renderNotes();
      });
      actions.appendChild(deleteBtn);
    }

    header.append(titleBlock, actions);

    const isLong = note.content.length > 500 || note.content.split(/\r?\n/).length > 10;
    const isExpanded = state.expandedIds.has(note.id);

    const contentEl = document.createElement("pre");
    contentEl.className = `note-content${isLong && !isExpanded ? " is-collapsed" : ""}`;
    contentEl.textContent = note.content;

    card.append(header, contentEl);

    if (isLong) {
      const expandBtn = createButton(
        isExpanded ? "收起内容" : "展开全部内容",
        "btn btn-ghost btn-sm expand-btn",
        () => {
          if (state.expandedIds.has(note.id)) {
            state.expandedIds.delete(note.id);
          } else {
            state.expandedIds.add(note.id);
          }
          renderNotes();
        },
      );
      card.appendChild(expandBtn);
    }

    return card;
  }

  function renderNotes() {
    const filtered = filterAndSortNotes(state.notes, {
      query: state.query,
      pinnedOnly: state.pinnedOnly,
    });

    els.notesCount.textContent =
      filtered.length === state.notes.length
        ? `共 ${state.notes.length} 条`
        : `显示 ${filtered.length} / ${state.notes.length} 条`;

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent =
        state.notes.length === 0
          ? "还没有保存任何字符串，在上方输入内容并点击「保存到云端」吧。"
          : "没有匹配的笔记，试试换个关键词或筛选条件。";
      els.notesList.replaceChildren(empty);
      return;
    }

    els.notesList.replaceChildren(...filtered.map(renderNoteCard));
  }

  async function handleCreateSubmit(event) {
    event.preventDefault();
    const content = els.createContent.value;
    if (!content) {
      showToast("请先输入要保存的内容", "error");
      els.createContent.focus();
      return;
    }

    els.createSubmitBtn.disabled = true;
    els.createSubmitBtn.textContent = "保存中...";
    setSyncStatus("保存中...", "busy");

    try {
      const result = await api.createNote({
        title: els.createTitle.value,
        content,
        pinned: els.createPinned.checked,
      });
      state.notes = [result.note, ...state.notes];
      els.createForm.reset();
      els.createCharCount.textContent = "0 字符";
      setSyncStatus("已同步", "ok");
      renderNotes();
      showToast("已保存到云端", "ok");
    } catch (error) {
      setSyncStatus("同步失败", "error");
      if (error.status === 401) {
        handleUnauthorized(error.message);
        return;
      }
      showToast(error.message || "保存失败", "error");
    } finally {
      els.createSubmitBtn.disabled = false;
      els.createSubmitBtn.textContent = "保存到云端";
    }
  }

  function exportNotesAsJson() {
    const payload = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        notes: state.notes,
      },
      null,
      2,
    );
    const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cloud-notepad-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast("已导出 JSON 备份", "ok");
  }

  function bindEvents() {
    els.togglePasscodeBtn.addEventListener("click", () => {
      const hidden = els.passcodeInput.type === "password";
      els.passcodeInput.type = hidden ? "text" : "password";
      els.togglePasscodeBtn.textContent = hidden ? "隐藏" : "显示";
    });

    els.unlockForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const passcode = els.passcodeInput.value;
      if (!passcode) {
        els.lockError.textContent = "请输入访问口令";
        els.lockError.hidden = false;
        return;
      }
      unlockWithPasscode(passcode, { remember: els.rememberCheckbox.checked });
    });

    els.lockBtn.addEventListener("click", () => {
      state.passcode = "";
      savePasscodePreference("", false);
      els.passcodeInput.value = "";
      els.lockError.hidden = true;
      setUnlocked(false);
      showToast("已锁定记事本", "ok");
    });

    els.refreshBtn.addEventListener("click", () => refreshNotes());
    els.exportBtn.addEventListener("click", exportNotesAsJson);

    els.createContent.addEventListener("input", () => {
      els.createCharCount.textContent = `${els.createContent.value.length} 字符`;
    });

    els.createContent.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        handleCreateSubmit(event);
      }
    });

    els.createForm.addEventListener("submit", handleCreateSubmit);

    els.searchInput.addEventListener("input", () => {
      state.query = els.searchInput.value;
      renderNotes();
    });

    els.filterAllBtn.addEventListener("click", () => {
      state.pinnedOnly = false;
      els.filterAllBtn.classList.add("is-active");
      els.filterPinnedBtn.classList.remove("is-active");
      els.filterAllBtn.setAttribute("aria-pressed", "true");
      els.filterPinnedBtn.setAttribute("aria-pressed", "false");
      renderNotes();
    });

    els.filterPinnedBtn.addEventListener("click", () => {
      state.pinnedOnly = true;
      els.filterPinnedBtn.classList.add("is-active");
      els.filterAllBtn.classList.remove("is-active");
      els.filterPinnedBtn.setAttribute("aria-pressed", "true");
      els.filterAllBtn.setAttribute("aria-pressed", "false");
      renderNotes();
    });
  }

  async function bootstrap() {
    bindEvents();
    const savedPasscode = loadPasscodePreference();

    try {
      const status = await api.getStatus();
      renderSetupBanner({
        dbBound: status.dbBound,
        passcodeConfigured: status.passcodeConfigured,
      });

      if (savedPasscode && status.passcodeConfigured && status.dbBound) {
        els.passcodeInput.value = savedPasscode;
        await unlockWithPasscode(savedPasscode, {
          remember: state.rememberPasscode,
          silentError: true,
        });
      }
    } catch (error) {
      renderSetupBanner({
        dbBound: false,
        passcodeConfigured: false,
        unreachableReason: error.message,
      });
    }
  }

  bootstrap();
})();
