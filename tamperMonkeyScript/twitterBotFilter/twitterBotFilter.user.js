// ==UserScript==
// @name         Twitter Bot Filter
// @namespace    https://github.com/ballban/ballbanTools
// @version      1.0.14
// @description  过滤 X/Twitter 推文内容和作者，一键拉黑用户
// @author       ballban
// @icon         https://abs.twimg.com/favicons/twitter.3.ico
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        window.onurlchange
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==

(function () {
  "use strict";

  // ============================================================
  // 1. 存储管理模块
  // ============================================================

  const STORAGE_KEYS = {
    contentFilters: "tbf_contentFilters",
    authorFilters: "tbf_authorFilters",
  };

  const SINGLE_EMOJI_PATTERN = "^\\s*(?:"
    + "\\p{Regional_Indicator}{2}|"
    + "[0-9#*]\\uFE0F?\\u20E3|"
    + "\\u{1F3F4}[\\u{E0030}-\\u{E0039}\\u{E0061}-\\u{E007A}]+\\u{E007F}|"
    + "\\p{Extended_Pictographic}\\uFE0F?\\p{Emoji_Modifier}?"
    + "(?:\\u200D\\p{Extended_Pictographic}\\uFE0F?\\p{Emoji_Modifier}?)*"
    + ")\\s*$";

  function upgradeSingleEmojiRule(filter) {
    const legacyPattern =
      "^\\s*\\p{Extended_Pictographic}(\\uFE0F|\\u200D\\p{Extended_Pictographic}|\\p{Emoji_Modifier})*\\s*$";
    if (!filter.isRegex || filter.name !== "单个Emoji" || filter.pattern !== legacyPattern) {
      return false;
    }
    filter.pattern = SINGLE_EMOJI_PATTERN;
    return true;
  }

  function isValidFilter(filter) {
    return filter !== null
      && typeof filter === "object"
      && typeof filter.pattern === "string"
      && filter.pattern.trim().length > 0
      && typeof filter.isRegex === "boolean"
      && typeof filter.enabled === "boolean"
      && (filter.name === undefined || typeof filter.name === "string");
  }

  function loadFilters(key) {
    try {
      const filters = JSON.parse(GM_getValue(key, "[]"));
      if (!Array.isArray(filters)) return [];

      // Keep valid saved rules usable even if an older import stored malformed entries.
      let count = 0;
      for (const filter of filters) {
        if (isValidFilter(filter)) filters[count++] = filter;
      }
      filters.length = count;
      return filters;
    } catch {
      return [];
    }
  }

  function saveFilters(key, filters) {
    GM_setValue(key, JSON.stringify(filters));
  }

  function addFilter(key, pattern, isRegex, name) {
    const filters = loadFilters(key);
    // 如果是正则，先验证语法
    if (isRegex) {
      try {
        new RegExp(pattern, "iu");
      } catch (e) {
        alert("正则表达式语法错误: " + e.message);
        return false;
      }
    }
    filters.push({ pattern, isRegex, enabled: true, name: name || "" });
    saveFilters(key, filters);
    return true;
  }

  function updateFilter(key, index, pattern, isRegex, name) {
    const filters = loadFilters(key);
    if (!filters[index]) return false;
    if (isRegex) {
      try {
        new RegExp(pattern, "iu");
      } catch (e) {
        alert("正则表达式语法错误: " + e.message);
        return false;
      }
    }
    filters[index].pattern = pattern;
    filters[index].isRegex = isRegex;
    filters[index].name = name || "";
    saveFilters(key, filters);
    return true;
  }

  function removeFilter(key, index) {
    const filters = loadFilters(key);
    filters.splice(index, 1);
    saveFilters(key, filters);
  }

  function toggleFilter(key, index) {
    const filters = loadFilters(key);
    if (filters[index]) {
      filters[index].enabled = !filters[index].enabled;
      saveFilters(key, filters);
    }
  }

  function exportFiltersJSON() {
    const data = {
      contentFilters: loadFilters(STORAGE_KEYS.contentFilters),
      authorFilters: loadFilters(STORAGE_KEYS.authorFilters),
      exportedAt: new Date().toISOString(),
      version: "1.0.0",
    };
    return JSON.stringify(data, null, 2);
  }

  function importFiltersJSON(jsonStr) {
    try {
      const data = JSON.parse(jsonStr);
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("规则文件必须是 JSON 对象");
      }

      const types = Object.keys(STORAGE_KEYS).filter((type) =>
        Object.prototype.hasOwnProperty.call(data, type),
      );
      if (types.length === 0) {
        throw new Error("文件中没有内容规则或作者规则");
      }

      // Validate every supplied category before changing either saved list.
      for (const type of types) {
        const filters = data[type];
        if (!Array.isArray(filters) || filters.some((filter) => !isValidFilter(filter))) {
          throw new Error(`${type} 包含无效的规则结构`);
        }
        for (const filter of filters) {
          if (filter.isRegex) new RegExp(filter.pattern, "iu");
        }
      }

      for (const type of types) {
        if (type === "contentFilters") data[type].forEach(upgradeSingleEmojiRule);
        saveFilters(STORAGE_KEYS[type], data[type]);
      }
      return true;
    } catch (e) {
      alert("导入失败: " + e.message);
      return false;
    }
  }

  // ============================================================
  // 2. 过滤统计
  // ============================================================

  let filteredCount = 0;

  function isHomePage() {
    return window.location.pathname.startsWith("/home");
  }

  function renderFilteredCount() {
    const badge = document.getElementById("tbf-badge");
    if (badge) {
      const shouldShowBadge = !isHomePage() && filteredCount > 0;
      badge.textContent = shouldShowBadge ? filteredCount : "";
      badge.style.display = shouldShowBadge ? "flex" : "none";
    }
    const statsEl = document.getElementById("tbf-stats");
    if (statsEl) {
      statsEl.textContent = `已过滤 ${filteredCount} 条推文`;
    }
  }

  function updateFilteredCount(delta) {
    filteredCount += delta;
    renderFilteredCount();
  }

  function resetFilteredCount() {
    filteredCount = 0;
    renderFilteredCount();
  }

  // ============================================================
  // 3. CSS 样式注入
  // ============================================================

  GM_addStyle(`
    /* ---- 悬浮按钮 ---- */
    #tbf-float-btn {
      width: 48px;
      height: 48px;
      border-radius: 50%;
      border: none;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 22px;
      background: rgba(29, 155, 240, 0.85);
      color: #fff;
      box-shadow: 0 4px 16px rgba(29, 155, 240, 0.35);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      /* Animate only hover/press feedback so the button tracks the pointer while dragged. */
      transition-property: transform, box-shadow, background;
      transition-duration: 0.25s;
      transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1);
      position: fixed;
      z-index: 10000;
      left: 18px;
      bottom: 82px;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
    }
    #tbf-float-btn:hover {
      transform: scale(1.1);
      box-shadow: 0 6px 24px rgba(29, 155, 240, 0.5);
      background: rgba(29, 155, 240, 1);
    }
    #tbf-float-btn:active {
      transform: scale(0.95);
    }
    #tbf-float-btn.tbf-dragging {
      cursor: grabbing;
    }

    /* 徽章 */
    #tbf-badge {
      position: absolute;
      top: -4px;
      right: -4px;
      min-width: 18px;
      height: 18px;
      border-radius: 9px;
      background: #f4212e;
      color: #fff;
      font-size: 11px;
      font-weight: 700;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 0 5px;
      line-height: 1;
    }

    /* ---- 设置面板 ---- */
    #tbf-panel-overlay {
      position: fixed;
      inset: 0;
      background: transparent;
      z-index: 10001;
      display: none;
      pointer-events: none;
    }
    #tbf-panel-overlay.tbf-visible {
      display: block;
    }

    #tbf-panel {
      position: fixed;
      width: 500px;
      max-width: calc(100vw - 32px);
      max-height: 75vh;
      background: rgba(22, 24, 28, 0.95);
      backdrop-filter: blur(24px) saturate(1.4);
      -webkit-backdrop-filter: blur(24px) saturate(1.4);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 16px;
      box-shadow: 0 16px 48px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255,255,255,0.05) inset;
      color: #e7e9ea;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      pointer-events: auto;
      animation: tbf-slideUp 0.25s cubic-bezier(0.16, 1, 0.3, 1);
    }

    /* 面板头部 */
    .tbf-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 18px 22px 14px;
      border-bottom: 1px solid rgba(255,255,255,0.06);
    }
    .tbf-header h2 {
      margin: 0;
      font-size: 18px;
      font-weight: 700;
      background: linear-gradient(135deg, #1d9bf0, #8b5cf6);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      background-clip: text;
    }
    .tbf-close-btn {
      width: 34px;
      height: 34px;
      border-radius: 50%;
      border: none;
      background: rgba(255,255,255,0.06);
      color: #8899a6;
      font-size: 18px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.2s;
    }
    .tbf-close-btn:hover {
      background: rgba(244, 33, 46, 0.15);
      color: #f4212e;
    }

    /* Tab 栏 */
    .tbf-tabs {
      display: flex;
      padding: 0 22px;
      gap: 4px;
      border-bottom: 1px solid rgba(255,255,255,0.06);
    }
    .tbf-tab {
      flex: 1;
      padding: 12px 0;
      border: none;
      background: none;
      color: #8899a6;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      position: relative;
      transition: color 0.2s;
    }
    .tbf-tab:hover {
      color: #e7e9ea;
    }
    .tbf-tab.tbf-active {
      color: #1d9bf0;
    }
    .tbf-tab.tbf-active::after {
      content: '';
      position: absolute;
      bottom: -1px;
      left: 20%;
      right: 20%;
      height: 3px;
      background: #1d9bf0;
      border-radius: 3px 3px 0 0;
    }

    /* Tab 内容 */
    .tbf-tab-content {
      display: none;
      flex-direction: column;
      padding: 16px 22px;
      overflow-y: auto;
      flex: 1;
    }
    .tbf-tab-content.tbf-active {
      display: flex;
    }

    /* 添加规则区 */
    .tbf-add-row {
      display: flex;
      gap: 6px;
      margin-bottom: 14px;
      align-items: center;
      width: 100%;
      box-sizing: border-box;
    }
    .tbf-add-row input[type="text"],
    .tbf-add-row textarea {
      padding: 8px 10px;
      border-radius: 10px;
      border: 1px solid rgba(255,255,255,0.1);
      background: rgba(255,255,255,0.05);
      color: #e7e9ea;
      font-size: 13px;
      outline: none;
      transition: border-color 0.2s, box-shadow 0.2s;
      min-width: 0;
      box-sizing: border-box;
    }
    .tbf-input-name {
      flex: 1;
      max-width: 120px;
    }
    .tbf-input-pattern {
      flex: 2;
    }
    .tbf-add-row textarea.tbf-input-pattern {
      min-height: 64px;
      line-height: 1.4;
      resize: vertical;
      font-family: inherit;
    }
    .tbf-add-row input[type="text"]:focus,
    .tbf-add-row textarea:focus {
      border-color: rgba(29, 155, 240, 0.5);
      box-shadow: 0 0 0 3px rgba(29, 155, 240, 0.12);
    }
    .tbf-add-row input[type="text"]::placeholder,
    .tbf-add-row textarea::placeholder {
      color: #555e68;
    }

    /* 类型切换按钮 */
    .tbf-type-toggle {
      padding: 8px 12px;
      border-radius: 10px;
      border: 1px solid rgba(255,255,255,0.1);
      background: rgba(255,255,255,0.05);
      color: #8899a6;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: all 0.2s;
      min-width: 56px;
      text-align: center;
    }
    .tbf-type-toggle.tbf-regex {
      background: rgba(139, 92, 246, 0.15);
      color: #a78bfa;
      border-color: rgba(139, 92, 246, 0.3);
    }

    /* 添加按钮 */
    .tbf-add-btn {
      padding: 8px 16px;
      border-radius: 10px;
      border: none;
      background: linear-gradient(135deg, #1d9bf0, #1a8cd8);
      color: #fff;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s;
      white-space: nowrap;
    }
    .tbf-add-btn:hover {
      background: linear-gradient(135deg, #1aa3f5, #1d9bf0);
      box-shadow: 0 4px 12px rgba(29, 155, 240, 0.35);
    }

    /* 规则列表 */
    .tbf-rules-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-bottom: 14px;
    }
    .tbf-rule-empty {
      text-align: center;
      color: #555e68;
      padding: 32px 0;
      font-size: 14px;
    }
    .tbf-rule-item {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 8px 12px;
      border-radius: 10px;
      background: rgba(255,255,255,0.03);
      border: 1px solid rgba(255,255,255,0.05);
      transition: background 0.15s;
    }
    .tbf-rule-item:hover {
      background: rgba(255,255,255,0.06);
    }
    .tbf-rule-details {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .tbf-rule-name-display {
      font-size: 12px;
      font-weight: 700;
      color: #1d9bf0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .tbf-rule-pattern {
      font-size: 12px;
      font-family: 'SF Mono', 'Fira Code', 'Consolas', monospace;
      word-break: break-all;
      color: #c4c9ce;
    }
    .tbf-rule-tag {
      font-size: 10px;
      font-weight: 700;
      padding: 2px 6px;
      border-radius: 4px;
      text-transform: uppercase;
      flex-shrink: 0;
    }
    .tbf-rule-tag.tbf-tag-str {
      background: rgba(29, 155, 240, 0.15);
      color: #1d9bf0;
    }
    .tbf-rule-tag.tbf-tag-regex {
      background: rgba(139, 92, 246, 0.15);
      color: #a78bfa;
    }

    /* 规则开关 */
    .tbf-toggle-switch {
      position: relative;
      width: 36px;
      height: 20px;
      flex-shrink: 0;
    }
    .tbf-toggle-switch input {
      opacity: 0;
      width: 0;
      height: 0;
    }
    .tbf-toggle-slider {
      position: absolute;
      inset: 0;
      border-radius: 20px;
      background: rgba(255,255,255,0.12);
      cursor: pointer;
      transition: background 0.25s;
    }
    .tbf-toggle-slider::after {
      content: '';
      position: absolute;
      top: 2px;
      left: 2px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: #fff;
      transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1);
    }
    .tbf-toggle-switch input:checked + .tbf-toggle-slider {
      background: #1d9bf0;
    }
    .tbf-toggle-switch input:checked + .tbf-toggle-slider::after {
      transform: translateX(16px);
    }

    /* 编辑 & 删除按钮 */
    .tbf-edit-btn, .tbf-delete-btn {
      width: 26px;
      height: 26px;
      border-radius: 6px;
      border: none;
      background: transparent;
      color: #8899a6;
      font-size: 13px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s;
      flex-shrink: 0;
    }
    .tbf-edit-btn:hover {
      background: rgba(29, 155, 240, 0.15);
      color: #1d9bf0;
    }
    .tbf-delete-btn:hover {
      background: rgba(244, 33, 46, 0.12);
      color: #f4212e;
    }

    /* 底部工具栏 */
    .tbf-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 14px 22px;
      border-top: 1px solid rgba(255,255,255,0.06);
      gap: 10px;
    }
    .tbf-stats {
      font-size: 12px;
      color: #555e68;
    }
    .tbf-footer-actions {
      display: flex;
      gap: 8px;
    }
    .tbf-footer-btn {
      padding: 7px 14px;
      border-radius: 10px;
      border: 1px solid rgba(255,255,255,0.1);
      background: rgba(255,255,255,0.04);
      color: #8899a6;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s;
    }
    .tbf-footer-btn:hover {
      background: rgba(255,255,255,0.1);
      color: #e7e9ea;
    }

    /* ---- 推文折叠提示 ---- */
    .tbf-collapsed-hint {
      padding: 5px 12px;
      margin: 2px 0;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.03);
      border: 1px dashed rgba(255, 255, 255, 0.08);
      color: #555e68;
      font-size: 12px;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 6px;
      transition: all 0.2s;
      user-select: none;
    }
    .tbf-collapsed-hint:hover {
      background: rgba(255, 255, 255, 0.06);
      color: #8899a6;
      border-color: rgba(255, 255, 255, 0.12);
    }
    .tbf-collapsed-hint .tbf-hint-icon {
      font-size: 12px;
      flex-shrink: 0;
    }
    .tbf-collapsed-hint .tbf-hint-expand {
      margin-left: auto;
      font-size: 10px;
      opacity: 0;
      transition: opacity 0.2s;
    }
    .tbf-collapsed-hint:hover .tbf-hint-expand {
      opacity: 1;
    }

    /* ---- 推文拉黑按钮 ---- */
    .tbf-block-btn {
      width: 20px;
      height: 20px;
      border-radius: 50%;
      border: none;
      background: transparent;
      color: #71767b;
      font-size: 15px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.2s;
      flex-shrink: 0;
      margin-left: 4px;
      margin-right: 4px;
    }
    .tbf-block-btn:hover {
      background: rgba(244, 33, 46, 0.1);
      color: #f4212e;
    }
    .tbf-block-btn.tbf-blocking {
      pointer-events: none;
      opacity: 0.5;
      animation: tbf-spin 0.8s linear infinite;
    }
    @keyframes tbf-spin {
      from { transform: rotate(0deg); }
      to   { transform: rotate(360deg); }
    }

    /* ---- Toast 通知 ---- */
    .tbf-toast {
      position: fixed;
      bottom: 24px;
      left: 50%;
      transform: translateX(-50%) translateY(20px);
      background: rgba(22, 24, 28, 0.95);
      backdrop-filter: blur(12px);
      color: #e7e9ea;
      padding: 12px 24px;
      border-radius: 12px;
      font-size: 14px;
      font-weight: 500;
      z-index: 10010;
      opacity: 0;
      transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
      box-shadow: 0 8px 32px rgba(0,0,0,0.4);
      border: 1px solid rgba(255,255,255,0.08);
      pointer-events: none;
    }
    .tbf-toast.tbf-show {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }

    /* 隐藏文件输入 */
    #tbf-import-input {
      display: none;
    }
  `);

  // ============================================================
  // 4. UI 模块
  // ============================================================

  // ---- 4a. Toast 通知 ----
  function showToast(msg, duration = 2500) {
    let toast = document.getElementById("tbf-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "tbf-toast";
      toast.className = "tbf-toast";
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    // 强制重排触发动画
    toast.classList.remove("tbf-show");
    void toast.offsetWidth;
    toast.classList.add("tbf-show");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.classList.remove("tbf-show");
    }, duration);
  }

  // ---- 4b. 悬浮按钮 ----
  const FLOAT_BUTTON_POSITION_KEY = "tbf_floatButtonPosition";
  const FLOAT_BUTTON_EDGE_MARGIN = 4;
  const FLOAT_BUTTON_DRAG_THRESHOLD = 5;

  let floatButtonPosition = loadFloatButtonPosition();
  let floatButtonDrag = null;
  let suppressDragClick = false;

  function loadFloatButtonPosition() {
    const position = GM_getValue(FLOAT_BUTTON_POSITION_KEY, null);
    const isValid = position !== null
      && typeof position === "object"
      && (position.anchorX === "left" || position.anchorX === "right")
      && (position.anchorY === "top" || position.anchorY === "bottom")
      && Number.isFinite(position.offsetX)
      && Number.isFinite(position.offsetY);
    return isValid ? position : null;
  }

  function createFloatButton() {
    const btn = document.createElement("button");
    btn.id = "tbf-float-btn";
    btn.innerHTML = "🛡️";
    btn.title = "Twitter Bot Filter 设置";

    const badge = document.createElement("span");
    badge.id = "tbf-badge";
    btn.appendChild(badge);

    btn.addEventListener("click", togglePanel);
    enableFloatButtonDrag(btn);
    document.body.appendChild(btn);

    positionFloatButton();
  }

  function getViewportSize() {
    // Fixed elements are laid out in the viewport without its scrollbars.
    const root = document.documentElement;
    return { width: root.clientWidth, height: root.clientHeight };
  }

  function placeFloatButton(btn, left, top) {
    const { width, height } = getViewportSize();
    const maxLeft = width - btn.offsetWidth - FLOAT_BUTTON_EDGE_MARGIN;
    const maxTop = height - btn.offsetHeight - FLOAT_BUTTON_EDGE_MARGIN;
    btn.style.left = Math.max(FLOAT_BUTTON_EDGE_MARGIN, Math.min(left, maxLeft)) + "px";
    btn.style.top = Math.max(FLOAT_BUTTON_EDGE_MARGIN, Math.min(top, maxTop)) + "px";
    btn.style.bottom = "auto";
  }

  function saveFloatButtonPosition(btn) {
    const { width, height } = getViewportSize();
    const left = parseFloat(btn.style.left);
    const top = parseFloat(btn.style.top);
    const right = width - left - btn.offsetWidth;
    const bottom = height - top - btn.offsetHeight;
    // Keep the distance to the nearest edges so the button stays in its corner after resizing or zooming.
    floatButtonPosition = {
      anchorX: left <= right ? "left" : "right",
      offsetX: Math.round(Math.min(left, right)),
      anchorY: top <= bottom ? "top" : "bottom",
      offsetY: Math.round(Math.min(top, bottom)),
    };
    GM_setValue(FLOAT_BUTTON_POSITION_KEY, floatButtonPosition);
  }

  function enableFloatButtonDrag(btn) {
    btn.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      const rect = btn.getBoundingClientRect();
      floatButtonDrag = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        // Hover/press scaling is centered, so the rect center still matches the untransformed box.
        left: rect.left + (rect.width - btn.offsetWidth) / 2,
        top: rect.top + (rect.height - btn.offsetHeight) / 2,
        moved: false,
      };
      btn.setPointerCapture(e.pointerId);
    });

    btn.addEventListener("pointermove", (e) => {
      const drag = floatButtonDrag;
      if (!drag || e.pointerId !== drag.pointerId) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < FLOAT_BUTTON_DRAG_THRESHOLD) return;
        drag.moved = true;
        btn.classList.add("tbf-dragging");
      }
      placeFloatButton(btn, drag.left + dx, drag.top + dy);
      if (panelOpen) positionPanel();
    });

    const endDrag = (e) => {
      const drag = floatButtonDrag;
      if (!drag || e.pointerId !== drag.pointerId) return;
      floatButtonDrag = null;
      if (!drag.moved) return;
      btn.classList.remove("tbf-dragging");
      saveFloatButtonPosition(btn);
      // A mouse drag still ends with a click, which must not toggle the panel.
      suppressDragClick = true;
    };
    btn.addEventListener("pointerup", endDrag);
    btn.addEventListener("pointercancel", endDrag);
    // Capture can be lost without a pointerup (e.g. window switch); end the drag so hovering does not move the button.
    btn.addEventListener("lostpointercapture", endDrag);

    // Browsers target the drag-ending click at the button or at a common ancestor, so filter it at the window.
    // Touch drags produce no click, so the next press clears the flag instead.
    window.addEventListener("pointerdown", () => {
      suppressDragClick = false;
    }, true);
    window.addEventListener("click", (e) => {
      if (!suppressDragClick) return;
      suppressDragClick = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
  }

  function positionFloatButton() {
    const btn = document.getElementById("tbf-float-btn");
    if (!btn || floatButtonDrag) return;

    if (floatButtonPosition) {
      const { width, height } = getViewportSize();
      const { anchorX, offsetX, anchorY, offsetY } = floatButtonPosition;
      placeFloatButton(
        btn,
        anchorX === "left" ? offsetX : width - btn.offsetWidth - offsetX,
        anchorY === "top" ? offsetY : height - btn.offsetHeight - offsetY
      );
      return;
    }

    // 未拖拽保存位置时，保持 CSS 默认的 fixed 定位
  }

  // ---- 4c. 设置面板 ----
  let panelOpen = false;
  let editingState = null; // { type: 'content' | 'author', idx: number }

  function setRuleFormType(type, isRegex) {
    const typeToggle = document.getElementById(`tbf-${type}-type`);
    if (!typeToggle) return;
    typeToggle.dataset.regex = String(isRegex);
    typeToggle.textContent = isRegex ? "正则" : "字符串";
    typeToggle.classList.toggle("tbf-regex", isRegex);
  }

  function setRuleFormMode(type, isEditing) {
    const actionButton = document.getElementById(`tbf-${type}-add`);
    if (!actionButton) return;
    actionButton.textContent = isEditing ? "修改" : "添加";
    actionButton.dataset.mode = isEditing ? "edit" : "add";
  }

  function resetRuleForm(type) {
    const nameInput = document.getElementById(`tbf-${type}-name`);
    const patternInput = document.getElementById(`tbf-${type}-input`);
    if (!nameInput || !patternInput) return;

    nameInput.value = "";
    patternInput.value = "";
    setRuleFormType(type, false);
    setRuleFormMode(type, false);
  }

  function beginEdit(type, idx) {
    const key = type === "content" ? STORAGE_KEYS.contentFilters : STORAGE_KEYS.authorFilters;
    const filter = loadFilters(key)[idx];
    const nameInput = document.getElementById(`tbf-${type}-name`);
    const patternInput = document.getElementById(`tbf-${type}-input`);
    if (!filter || !nameInput || !patternInput) return;

    editingState = { type, idx };
    nameInput.value = filter.name || "";
    patternInput.value = filter.pattern || "";
    setRuleFormType(type, Boolean(filter.isRegex));
    setRuleFormMode(type, true);
    patternInput.focus();
  }

  function positionPanel() {
    const btn = document.getElementById("tbf-float-btn");
    const panel = document.getElementById("tbf-panel");
    if (!btn || !panel) return;

    const btnRect = btn.getBoundingClientRect();
    const panelWidth = panel.offsetWidth || 500;
    const panelHeight = panel.offsetHeight || 420;

    let left = btnRect.left;
    let top = "auto";
    let bottom = window.innerHeight - btnRect.top + 10 + "px";

    if (left + panelWidth > window.innerWidth - 16) {
      left = window.innerWidth - panelWidth - 16;
    }
    if (btnRect.top - panelHeight - 10 < 10) {
      bottom = "auto";
      if (btnRect.bottom + 10 + panelHeight <= window.innerHeight - 10) {
        // The button may be dragged near the top, so open below it.
        top = btnRect.bottom + 10 + "px";
      } else {
        // Neither above nor below fits (button dragged to mid-height): open beside it so it stays clickable.
        left = btnRect.right + 10 + panelWidth <= window.innerWidth - 16
          ? btnRect.right + 10
          : btnRect.left - 10 - panelWidth;
        const centeredTop = btnRect.top + btnRect.height / 2 - panelHeight / 2;
        top = Math.max(10, Math.min(centeredTop, window.innerHeight - panelHeight - 10)) + "px";
      }
    }

    panel.style.position = "fixed";
    panel.style.left = Math.max(12, left) + "px";
    panel.style.top = top;
    panel.style.bottom = bottom;
  }

  function togglePanel() {
    panelOpen = !panelOpen;
    let overlay = document.getElementById("tbf-panel-overlay");

    if (!overlay) {
      overlay = createPanel();
    }

    if (panelOpen) {
      editingState = null;
      resetRuleForm("content");
      resetRuleForm("author");
      refreshRulesList("content");
      refreshRulesList("author");
      updateFilteredCount(0);
      overlay.classList.add("tbf-visible");
      setTimeout(positionPanel, 0);
    } else {
      overlay.classList.remove("tbf-visible");
    }
  }

  function createPanel() {
    const overlay = document.createElement("div");
    overlay.id = "tbf-panel-overlay";
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) togglePanel();
    });

    overlay.innerHTML = `
      <div id="tbf-panel">
        <div class="tbf-header">
          <h2>🛡️ Twitter Bot Filter</h2>
          <button class="tbf-close-btn" id="tbf-close">✕</button>
        </div>

        <div class="tbf-tabs">
          <button class="tbf-tab tbf-active" data-tab="content">📝 内容过滤</button>
          <button class="tbf-tab" data-tab="author">👤 作者过滤</button>
        </div>

        <div class="tbf-tab-content tbf-active" data-tab-content="content">
          <div class="tbf-add-row">
            <input type="text" id="tbf-content-name" class="tbf-input-name" placeholder="名称(可选)" />
            <textarea id="tbf-content-input" class="tbf-input-pattern" rows="3" placeholder="过滤文字或正则..."></textarea>
            <button class="tbf-type-toggle" id="tbf-content-type" data-regex="false">字符串</button>
            <button class="tbf-add-btn" id="tbf-content-add">添加</button>
          </div>
          <div class="tbf-rules-list" id="tbf-content-rules"></div>
        </div>

        <div class="tbf-tab-content" data-tab-content="author">
          <div class="tbf-add-row">
            <input type="text" id="tbf-author-name" class="tbf-input-name" placeholder="名称(可选)" />
            <input type="text" id="tbf-author-input" class="tbf-input-pattern" placeholder="作者 ID 或显示名称..." />
            <button class="tbf-type-toggle" id="tbf-author-type" data-regex="false">字符串</button>
            <button class="tbf-add-btn" id="tbf-author-add">添加</button>
          </div>
          <div class="tbf-rules-list" id="tbf-author-rules"></div>
        </div>

        <div class="tbf-footer">
          <span class="tbf-stats" id="tbf-stats">已过滤 0 条推文</span>
          <div class="tbf-footer-actions">
            <button class="tbf-footer-btn" id="tbf-import-btn">📥 导入</button>
            <button class="tbf-footer-btn" id="tbf-export-btn">📤 导出</button>
          </div>
        </div>
      </div>
      <input type="file" id="tbf-import-input" accept=".json" />
    `;

    document.body.appendChild(overlay);

    // Rule edits change the panel height; re-anchor it so it stays on screen wherever the button sits.
    new ResizeObserver(() => {
      if (panelOpen) positionPanel();
    }).observe(overlay.querySelector("#tbf-panel"));

    // 事件绑定
    overlay.querySelector("#tbf-close").addEventListener("click", togglePanel);

    // Tab 切换
    overlay.querySelectorAll(".tbf-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        if (editingState) {
          resetRuleForm(editingState.type);
          editingState = null;
        }
        overlay.querySelectorAll(".tbf-tab").forEach((t) => t.classList.remove("tbf-active"));
        overlay
          .querySelectorAll(".tbf-tab-content")
          .forEach((c) => c.classList.remove("tbf-active"));
        tab.classList.add("tbf-active");
        overlay
          .querySelector(`[data-tab-content="${tab.dataset.tab}"]`)
          .classList.add("tbf-active");
      });
    });

    // 类型切换
    ["content", "author"].forEach((type) => {
      const toggle = overlay.querySelector(`#tbf-${type}-type`);
      toggle.addEventListener("click", () => {
        const isRegex = toggle.dataset.regex === "true";
        toggle.dataset.regex = String(!isRegex);
        toggle.textContent = isRegex ? "字符串" : "正则";
        toggle.classList.toggle("tbf-regex", !isRegex);
      });
    });

    // 添加规则
    ["content", "author"].forEach((type) => {
      const key = type === "content" ? STORAGE_KEYS.contentFilters : STORAGE_KEYS.authorFilters;
      const addBtn = overlay.querySelector(`#tbf-${type}-add`);
      const input = overlay.querySelector(`#tbf-${type}-input`);
      const typeToggle = overlay.querySelector(`#tbf-${type}-type`);

      const nameInput = overlay.querySelector(`#tbf-${type}-name`);

      const doAdd = () => {
        const pattern = input.value.trim();
        if (!pattern) return;
        const isRegex = typeToggle.dataset.regex === "true";
        const name = nameInput.value.trim();
        const currentEdit = editingState && editingState.type === type ? editingState : null;
        const saved = currentEdit
          ? updateFilter(key, currentEdit.idx, pattern, isRegex, name)
          : addFilter(key, pattern, isRegex, name);

        if (saved) {
          if (currentEdit) {
            editingState = null;
            showToast("✅ 规则已更新");
          }
          resetRuleForm(type);
          refreshRulesList(type);
          reprocessAllTweets();
        }
      };

      addBtn.addEventListener("click", doAdd);
      input.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        if (input.tagName === "TEXTAREA" && !e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        doAdd();
      });
    });

    // 导出
    overlay.querySelector("#tbf-export-btn").addEventListener("click", () => {
      const json = exportFiltersJSON();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `twitter-bot-filter-rules-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("✅ 规则已导出");
    });

    // 导入
    const importInput = overlay.querySelector("#tbf-import-input");
    overlay.querySelector("#tbf-import-btn").addEventListener("click", () => {
      importInput.click();
    });
    importInput.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        if (importFiltersJSON(ev.target.result)) {
          if (editingState) {
            resetRuleForm(editingState.type);
            editingState = null;
          }
          refreshRulesList("content");
          refreshRulesList("author");
          reprocessAllTweets();
          showToast("✅ 规则已导入");
        }
      };
      reader.readAsText(file);
      importInput.value = ""; // 重置以允许重复导入相同文件
    });

    return overlay;
  }

  function refreshRulesList(type) {
    const key = type === "content" ? STORAGE_KEYS.contentFilters : STORAGE_KEYS.authorFilters;
    const container = document.getElementById(`tbf-${type}-rules`);
    if (!container) return;

    const filters = loadFilters(key);

    if (filters.length === 0) {
      container.innerHTML = `<div class="tbf-rule-empty">暂无过滤规则，添加一条试试吧 ✨</div>`;
      return;
    }

    container.innerHTML = filters
      .map((f, i) => {
        return `
          <div class="tbf-rule-item">
            <label class="tbf-toggle-switch">
              <input type="checkbox" ${f.enabled ? "checked" : ""} data-idx="${i}" data-action="toggle" />
              <span class="tbf-toggle-slider"></span>
            </label>
            <span class="tbf-rule-tag ${f.isRegex ? "tbf-tag-regex" : "tbf-tag-str"}">
              ${f.isRegex ? "正则" : "文本"}
            </span>
            <div class="tbf-rule-details">
              ${f.name ? `<div class="tbf-rule-name-display">${escapeHtml(f.name)}</div>` : ""}
              <div class="tbf-rule-pattern">${escapeHtml(f.pattern)}</div>
            </div>
            <button class="tbf-edit-btn" data-idx="${i}" data-action="edit" title="编辑规则">✏️</button>
            <button class="tbf-delete-btn" data-idx="${i}" data-action="delete" title="删除规则">🗑️</button>
          </div>
        `;
      })
      .join("");

    // 绑定事件
    container.querySelectorAll("[data-action]").forEach((el) => {
      const action = el.dataset.action;
      const idx = parseInt(el.dataset.idx);

      if (action === "toggle") {
        el.addEventListener("change", (e) => {
          e.stopPropagation();
          toggleFilter(key, idx);
          reprocessAllTweets();
        });
      } else if (action === "delete") {
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          removeFilter(key, idx);
          if (editingState && editingState.type === type) {
            if (editingState.idx === idx) {
              resetRuleForm(type);
              editingState = null;
            } else if (editingState.idx > idx) {
              editingState.idx--;
            }
          }
          refreshRulesList(type);
          reprocessAllTweets();
        });
      } else if (action === "edit") {
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          beginEdit(type, idx);
        });
      }
    });
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  // ============================================================
  // 5. 推文处理模块
  // ============================================================

  const REGULAR_TWEET_SELECTOR = 'div[role="article"][data-href*="/status/"]';
  const TWEET_SELECTOR = `${REGULAR_TWEET_SELECTOR}, article`;
  const EMBEDDED_TWEET_SELECTOR = '[data-slot="embedded-tweet-frame"]';
  const EXCLUDED_MAIN_POST_SCOPE = `${EMBEDDED_TWEET_SELECTOR}, [data-composer]`;
  const STATUS_PATH_PATTERN = /^\/(?:[A-Za-z0-9_]+|i(?:\/web)?)\/status\/\d+$/;
  const BLOCK_MENU_ITEM_SELECTOR = '[role="menuitem"][data-slot="xds-menu-item"]';
  const BLOCK_DIALOG_SELECTOR = '[role="dialog"], [role="alertdialog"]';
  const BLOCK_CONFIRM_BUTTON_SELECTOR = '[role="dialog"] button, [role="alertdialog"] button';
  const BLOCK_CONFIRM_LABEL_PATTERN = /^(?:block|ブロック|屏蔽|封鎖|차단)$/i;
  const COLLAPSED_ATTR = "data-tbf-collapsed";
  const tweetStates = new WeakMap();
  let blockInProgress = false;

  function extractTweetUrl(tweetEl) {
    const directUrl = tweetEl.getAttribute("data-href")
      || getTweetSection(tweetEl, "-time")?.getAttribute("href");
    if (directUrl) return directUrl;
    const currentLink = tweetEl.querySelector('a[aria-current="page"][href*="/status/"]');
    if (currentLink && !currentLink.closest(EXCLUDED_MAIN_POST_SCOPE)) {
      const href = currentLink.getAttribute("href");
      if (href && STATUS_PATH_PATTERN.test(href)) return href;
    }
    for (const link of tweetEl.querySelectorAll('a[href*="/status/"]')) {
      if (link.closest(EXCLUDED_MAIN_POST_SCOPE)) continue;
      const href = link.getAttribute("href");
      if (href && STATUS_PATH_PATTERN.test(href)) return href;
    }
    return null;
  }

  function isMainPostElement(el) {
    return el.matches("article")
      && !el.closest(EMBEDDED_TWEET_SELECTOR)
      && !el.parentElement?.closest(TWEET_SELECTOR)
      && Boolean(extractTweetUrl(el));
  }

  function isSupportedTweet(el) {
    return el.isConnected
      && (el.matches(REGULAR_TWEET_SELECTOR) || isMainPostElement(el));
  }

  function getTweetSection(tweetEl, suffix) {
    const labelledBy = tweetEl.getAttribute("aria-labelledby");
    if (labelledBy) {
      const sectionId = labelledBy.split(/\s+/).find((id) => id.endsWith(suffix));
      if (sectionId) {
        const section = document.getElementById(sectionId);
        if (section && tweetEl.contains(section)) return section;
      }
    }
    for (const el of tweetEl.querySelectorAll(`[id$="${suffix}"]`)) {
      if (!el.closest(EMBEDDED_TWEET_SELECTOR)) return el;
    }
    return null;
  }

  function findMoreMenuButton(tweetEl) {
    const buttons = tweetEl.querySelectorAll('button[data-slot="xds-menu-trigger"]');
    for (const button of buttons) {
      if (button.closest(EXCLUDED_MAIN_POST_SCOPE)) continue;
      if (button.querySelector('use[href="#icon-more-dots-hor"], use[xlink\\:href="#icon-more-dots-hor"], svg[data-icon="icon-more-dots-hor"]')) {
        return button;
      }
    }
    return null;
  }

  function getAuthorContainer(tweetEl) {
    const authorEl = getTweetSection(tweetEl, "-author");
    if (authorEl) return authorEl;
    if (!isMainPostElement(tweetEl)) return null;
    const moreBtn = findMoreMenuButton(tweetEl);
    const headerRow = moreBtn?.parentElement?.parentElement;
    if (headerRow && tweetEl.contains(headerRow)) {
      return headerRow.querySelector("[data-anchor-to-hovered-child]") || headerRow;
    }
    return null;
  }

  function matchesFilter(text, filters) {
    if (!text) return null;
    for (const f of filters) {
      if (!f.enabled) continue;
      try {
        if (f.isRegex) {
          if (new RegExp(f.pattern, "iu").test(text)) return f;
        } else {
          if (text.toLowerCase().includes(f.pattern.toLowerCase())) return f;
        }
      } catch {
        // 正则语法错误，跳过
      }
    }
    return null;
  }

  function extractAuthorHandle(tweetEl) {
    const authorEl = getAuthorContainer(tweetEl);
    if (!authorEl) return null;
    // 查找 @handle 链接
    const links = authorEl.querySelectorAll("a[href]");
    for (const link of links) {
      const href = link.getAttribute("href");
      // 格式: /username
      const match = href?.match(/^\/([A-Za-z0-9_]+)$/);
      if (match) return match[1];
    }
    // fallback: 查找以 @ 开头的文本
    const spans = authorEl.querySelectorAll("span");
    for (const span of spans) {
      const text = span.textContent.trim();
      if (text.startsWith("@")) return text.slice(1);
    }
    return null;
  }

  /**
   * 提取作者显示名称（含 emoji）。
   * 显示名称中的 emoji 同样被渲染为 <img alt="emoji">，需要用 extractTextWithEmoji。
   */
  function extractAuthorDisplayName(tweetEl) {
    const authorEl = getAuthorContainer(tweetEl);
    if (!authorEl) return null;
    // 跳过头像链接，读取第一个显示名称链接
    for (const link of authorEl.querySelectorAll("a[href]")) {
      if (link.querySelector(".x-avatar")) continue;
      return extractTextWithEmoji(link);
    }
    return null;
  }

  /**
   * 提取推文文本内容。
   * Twitter 会将 emoji 渲染为 <img alt="emoji"> 标签，
   * innerText 无法读取 img 的 alt 属性，所以需要递归遍历 DOM 节点。
   */
  function extractTextWithEmoji(el) {
    let result = "";
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        result += node.textContent;
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.tagName === "IMG" && node.alt) {
          result += node.alt;
        } else {
          result += extractTextWithEmoji(node);
        }
      }
    }
    return result;
  }

  function extractTweetText(tweetEl) {
    const textEl = getTweetSection(tweetEl, "-text");
    if (textEl) return extractTextWithEmoji(textEl);
    if (!isMainPostElement(tweetEl)) return "";
    for (const el of tweetEl.querySelectorAll("div.letterforms-chirp.whitespace-pre-wrap")) {
      if (el.closest(EXCLUDED_MAIN_POST_SCOPE)) continue;
      return extractTextWithEmoji(el);
    }
    return "";
  }

  function processTweet(tweetEl) {
    if (!isSupportedTweet(tweetEl)) return;

    const home = isHomePage();
    const mainPost = isMainPostElement(tweetEl);
    const tweetText = extractTweetText(tweetEl);
    const authorHandle = extractAuthorHandle(tweetEl);
    const authorDisplayName = extractAuthorDisplayName(tweetEl);
    const tweetUrl = extractTweetUrl(tweetEl);
    const previous = tweetStates.get(tweetEl);

    if (previous
      && previous.home === home
      && previous.mainPost === mainPost
      && previous.tweetText === tweetText
      && previous.authorHandle === authorHandle
      && previous.authorDisplayName === authorDisplayName
      && previous.tweetUrl === tweetUrl) {
      if (previous.hint) {
        if (previous.hint.parentNode !== tweetEl.parentNode
          || previous.hint.nextElementSibling !== tweetEl) {
          tweetEl.before(previous.hint);
        }
      } else {
        injectBlockButton(tweetEl);
      }
      return;
    }

    resetTweet(tweetEl);
    tweetStates.set(tweetEl, {
      home, mainPost, tweetText, authorHandle, authorDisplayName, tweetUrl, hint: null,
    });

    // 首页与帖子详情页主贴仅提供拉黑按钮（主贴 <article> 内还包含回复输入框与排序栏）。
    if (!home && !mainPost) {
      const contentMatch = matchesFilter(tweetText, loadFilters(STORAGE_KEYS.contentFilters));
      if (contentMatch) {
        collapseTweet(tweetEl, "内容规则", contentMatch);
        return;
      }

      const authorFilters = loadFilters(STORAGE_KEYS.authorFilters);
      const authorMatch =
        matchesFilter(authorHandle, authorFilters) ||
        matchesFilter(authorDisplayName, authorFilters);
      if (authorMatch) {
        collapseTweet(tweetEl, "作者规则", authorMatch);
        return;
      }
    }

    injectBlockButton(tweetEl);
  }

  function collapseTweet(tweetEl, ruleType, matchedFilter) {
    const state = tweetStates.get(tweetEl);
    if (!state || state.hint) return;
    tweetEl.setAttribute(COLLAPSED_ATTR, "1");

    // 规则显示名：优先用自定义名称，否则回退到 "规则类型: 匹配模式"
    const ruleName = matchedFilter.name
      ? matchedFilter.name
      : `${ruleType}: ${truncate(matchedFilter.pattern, 30)}`;

    // 隐藏推文原有内容
    const originalDisplay = tweetEl.style.display;
    state.originalDisplay = originalDisplay;
    tweetEl.style.display = "none";

    // 创建折叠提示
    const hint = document.createElement("div");
    hint.className = "tbf-collapsed-hint";
    hint.innerHTML = `
      <span class="tbf-hint-icon">🛡️</span>
      <span>此推文已被过滤 — ${escapeHtml(ruleName)}</span>
      <span class="tbf-hint-expand">点击展开 ▼</span>
    `;

    let expanded = false;
    hint.addEventListener("click", () => {
      expanded = !expanded;
      if (expanded) {
        tweetEl.style.display = originalDisplay || "";
        hint.querySelector(".tbf-hint-expand").textContent = "点击折叠 ▲";
        hint.style.borderColor = "rgba(29, 155, 240, 0.3)";
      } else {
        tweetEl.style.display = "none";
        hint.querySelector(".tbf-hint-expand").textContent = "点击展开 ▼";
        hint.style.borderColor = "rgba(255, 255, 255, 0.08)";
      }
    });

    tweetEl.parentNode.insertBefore(hint, tweetEl);
    state.hint = hint;
    updateFilteredCount(1);
  }

  function truncate(str, maxLen) {
    return str.length > maxLen ? str.slice(0, maxLen) + "…" : str;
  }

  function resetTweet(tweetEl) {
    const state = tweetStates.get(tweetEl);
    if (state?.hint) {
      state.hint.remove();
      tweetEl.style.display = state.originalDisplay;
      tweetEl.removeAttribute(COLLAPSED_ATTR);
      updateFilteredCount(-1);
    }
    if (state?.blockPresentation) {
      if (tweetEl.style.opacity === "0.3") {
        tweetEl.style.opacity = state.blockPresentation.opacity;
      }
      if (tweetEl.style.transition === "opacity 0.5s") {
        tweetEl.style.transition = state.blockPresentation.transition;
      }
    }
    tweetEl.querySelectorAll(".tbf-block-btn").forEach((button) => button.remove());
    tweetStates.delete(tweetEl);
  }

  function reprocessAllTweets() {
    const tweets = document.querySelectorAll(TWEET_SELECTOR);
    tweets.forEach(resetTweet);
    resetFilteredCount();
    tweets.forEach(processTweet);
  }

  // ---- 拉黑按钮 ----
  function injectBlockButton(tweetEl) {
    // 避免重复注入
    if (tweetEl.querySelector(".tbf-block-btn")) return true;

    const moreBtn = findMoreMenuButton(tweetEl);
    if (!moreBtn || !moreBtn.parentElement) return false;

    const btn = document.createElement("button");
    btn.className = "tbf-block-btn";
    btn.innerHTML = "🚫";
    btn.title = "快速拉黑此用户";

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      performBlock(tweetEl, btn);
    });

    moreBtn.parentElement.insertBefore(btn, moreBtn);
    return true;
  }


  async function performBlock(tweetEl, blockBtn) {
    if (blockInProgress) {
      showToast("上一次拉黑尚未结束，请稍后再试");
      return;
    }

    blockInProgress = true;
    clearTimeout(blockBtn._resetTimer);
    blockBtn.disabled = true;
    blockBtn.classList.add("tbf-blocking");
    blockBtn.title = "正在等待 X 确认拉黑结果";
    blockBtn.textContent = "\u23F3";
    let succeeded = false;
    let unconfirmed = false;

    try {
      const targetState = tweetStates.get(tweetEl);
      const authorHandle = extractAuthorHandle(tweetEl);
      if (!targetState || !authorHandle || !/^[A-Za-z0-9_]+$/.test(authorHandle)) {
        throw new Error("无法确定推文作者");
      }
      const authorPattern = new RegExp(`@${authorHandle}(?![A-Za-z0-9_])`, "i");
      const assertCurrentTarget = () => {
        if (!tweetEl.isConnected || tweetStates.get(tweetEl) !== targetState
          || extractAuthorHandle(tweetEl) !== authorHandle) {
          throw new Error("推文已变化，已取消拉黑");
        }
      };
      if (findVisibleElement(`${BLOCK_DIALOG_SELECTOR}, [role="menu"], ${BLOCK_MENU_ITEM_SELECTOR}`)) {
        throw new Error("请先关闭当前菜单或确认框");
      }

      assertCurrentTarget();
      const moreBtn = findMoreMenuButton(tweetEl);
      if (!moreBtn) throw new Error("找不到推文菜单按钮");
      moreBtn.click();

      const blockMenuItem = await waitForElement(
        BLOCK_MENU_ITEM_SELECTOR, 2000,
        (element) =>
          Boolean(element.querySelector('svg[data-icon="icon-block"], use[href="#icon-block"]'))
          && authorPattern.test(element.textContent),
      );
      assertCurrentTarget();
      if (!blockMenuItem?.isConnected) throw new Error("找不到该作者的拉黑选项");
      blockMenuItem.click();

      const confirmBtn = await waitForElement(
        BLOCK_CONFIRM_BUTTON_SELECTOR, 2000,
        (element) => {
          const dialog = element.closest(BLOCK_DIALOG_SELECTOR);
          return Boolean(dialog)
            && authorPattern.test(dialog.textContent)
            && BLOCK_CONFIRM_LABEL_PATTERN.test(element.textContent.trim());
        },
      );
      assertCurrentTarget();
      if (!confirmBtn?.isConnected) throw new Error("找不到该作者的确认框");
      await confirmBlockWithResponse(confirmBtn, authorHandle);

      succeeded = true;
      if (tweetStates.get(tweetEl) === targetState && blockBtn.isConnected) {
        blockBtn.textContent = "\u2705";
        blockBtn.title = `已拉黑 @${authorHandle}`;
        targetState.blockPresentation = {
          opacity: tweetEl.style.opacity,
          transition: tweetEl.style.transition,
        };
        tweetEl.style.transition = "opacity 0.5s";
        tweetEl.style.opacity = "0.3";
      }
      showToast(`已拉黑 @${authorHandle}`);
    } catch (err) {
      unconfirmed = err.name === "BlockResultUnknownError";
      blockBtn.textContent = unconfirmed ? "?" : "\u274C";
      blockBtn.title = err.message;
      showToast(unconfirmed ? err.message : "拉黑失败: " + err.message);
      if (!unconfirmed) {
        blockBtn._resetTimer = setTimeout(() => {
          blockBtn.textContent = "\u{1F6AB}";
          blockBtn.title = "快速拉黑此用户";
        }, 2000);
      }
    } finally {
      blockInProgress = false;
      blockBtn.disabled = succeeded || unconfirmed;
      blockBtn.classList.remove("tbf-blocking");
    }
  }

  function confirmBlockWithResponse(confirmButton, authorHandle) {
    const xhrPrototype = unsafeWindow.XMLHttpRequest.prototype;
    const originalOpen = xhrPrototype.open;
    const expectedHandle = authorHandle.toLowerCase();

    return new Promise((resolve, reject) => {
      const requests = new Set();
      let finished = false;
      let timer;
      const unknownResult = () => {
        const error = new Error("未能确认拉黑结果，请在 X 中核对后刷新页面");
        error.name = "BlockResultUnknownError";
        return error;
      };
      const finish = (error) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (xhrPrototype.open === observeOpen) xhrPrototype.open = originalOpen;
        for (const request of requests) request.removeEventListener("loadend", handleResult);
        requests.clear();
        if (error) reject(error);
        else resolve();
      };
      const handleResult = (event) => {
        const request = event.currentTarget;
        requests.delete(request);
        if (finished) return;
        if (request.status === 0) {
          finish(unknownResult());
          return;
        }
        if (request.status < 200 || request.status >= 300) {
          finish(new Error(`X 拒绝了拉黑请求（HTTP ${request.status}）`));
          return;
        }

        let user;
        try {
          user = request.responseType === "json"
            ? request.response
            : JSON.parse(request.responseText);
        } catch {
          finish(unknownResult());
          return;
        }
        if (Array.isArray(user?.errors) && user.errors.length) {
          finish(new Error("X 返回了拉黑错误"));
          return;
        }
        if (typeof user?.screen_name !== "string") {
          finish(unknownResult());
          return;
        }
        if (user.screen_name.toLowerCase() !== expectedHandle) return;

        // The REST block endpoint returns the affected user, not a UI click acknowledgement.
        if ("blocking" in user && user.blocking !== true) {
          finish(new Error("X 未确认该用户已被拉黑"));
          return;
        }
        finish();
      };
      function observeOpen(method, url) {
        const result = Reflect.apply(originalOpen, this, arguments);
        if (finished || String(method).toUpperCase() !== "POST"
          || !String(url).includes("blocks/create")) return result;

        let endpoint;
        try {
          endpoint = new URL(String(url), window.location.href);
        } catch {
          return result;
        }
        if (endpoint.origin !== window.location.origin
          && endpoint.hostname !== "api.x.com"
          && endpoint.hostname !== "api.twitter.com") return result;
        if (!/\/blocks\/create(?:\.json)?$/.test(endpoint.pathname)) return result;

        requests.add(this);
        this.addEventListener("loadend", handleResult, { once: true });
        return result;
      }

      // X's native client uses XHR. Observe only this operation; send no additional requests.
      timer = setTimeout(() => finish(unknownResult()), 10000);
      try {
        xhrPrototype.open = observeOpen;
        confirmButton.click();
      } catch (error) {
        finish(error);
      }
    });
  }

  function findVisibleElement(selector, accept) {
    for (const element of document.querySelectorAll(selector)) {
      if (element.getClientRects().length === 0
        || window.getComputedStyle(element).visibility === "hidden"
        || element.closest('[hidden], [aria-hidden="true"]')) continue;
      if (!accept || accept(element)) return element;
    }
    return null;
  }

  function waitForElement(selector, timeout = 2000, accept) {
    const isReady = (element) =>
      !element.matches(':disabled, [aria-disabled="true"]') && (!accept || accept(element));
    return new Promise((resolve) => {
      const el = findVisibleElement(selector, isReady);
      if (el) {
        resolve(el);
        return;
      }

      const observer = new MutationObserver(() => {
        const el = findVisibleElement(selector, isReady);
        if (el) {
          observer.disconnect();
          clearTimeout(timer);
          resolve(el);
        }
      });

      observer.observe(document.body, {
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["class", "style", "hidden", "aria-hidden", "disabled", "aria-disabled"],
        subtree: true,
      });

      const timer = setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, timeout);
    });
  }

  // ============================================================
  // 6. MutationObserver — 核心监听
  // ============================================================

  function startObserver() {
    const pendingTweets = new Set();
    const collectTweets = (node) => {
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.matches(TWEET_SELECTOR)) pendingTweets.add(node);
      for (const tweet of node.querySelectorAll(TWEET_SELECTOR)) {
        pendingTweets.add(tweet);
      }
    };

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const target = mutation.target.nodeType === Node.ELEMENT_NODE
          ? mutation.target
          : mutation.target.parentElement;
        const owner = target?.closest(TWEET_SELECTOR);
        if (owner) pendingTweets.add(owner);
        else if (target && tweetStates.has(target)) pendingTweets.add(target);

        for (const node of mutation.addedNodes) collectTweets(node);
        for (const node of mutation.removedNodes) {
          if (node.nodeType !== Node.ELEMENT_NODE || node.isConnected) continue;
          if (tweetStates.has(node)) resetTweet(node);
          for (const tweet of node.querySelectorAll(TWEET_SELECTOR)) resetTweet(tweet);
        }
      }

      for (const tweet of pendingTweets) {
        if (tweet.isConnected && tweet.matches(TWEET_SELECTOR)) processTweet(tweet);
        else resetTweet(tweet);
      }
      pendingTweets.clear();
    });

    observer.observe(document.body, {
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["href", "alt", "data-href", "aria-labelledby"],
      subtree: true,
    });
  }

  function startRouteObserver() {
    let currentLocation = window.location.href;

    const handleRouteChange = () => {
      const nextLocation = window.location.href;
      if (nextLocation === currentLocation) return;

      currentLocation = nextLocation;
      reprocessAllTweets();
    };

    window.addEventListener("urlchange", handleRouteChange);
    window.addEventListener("popstate", handleRouteChange);
    window.addEventListener("hashchange", handleRouteChange);
    renderFilteredCount();
  }

  // ============================================================
  // 7. 初始化
  // ============================================================

  // ---- 首次初始化，以及未自定义的内置规则升级 ----
  function initDefaultRules() {
    const DEFAULTS_KEY = "tbf_defaultsInitialized";
    const initialized = GM_getValue(DEFAULTS_KEY, false);
    const filters = loadFilters(STORAGE_KEYS.contentFilters);
    let changed = false;

    for (const filter of filters) {
      if (upgradeSingleEmojiRule(filter)) changed = true;
    }
    if (!initialized && filters.length === 0) {
      filters.push({
        pattern: SINGLE_EMOJI_PATTERN,
        isRegex: true,
        enabled: true,
        name: "单个Emoji",
      });
      changed = true;
    }

    if (changed) saveFilters(STORAGE_KEYS.contentFilters, filters);
    if (!initialized) GM_setValue(DEFAULTS_KEY, true);
  }

  function init() {
    // 初始化或升级内置规则，不重新添加用户已删除的规则
    initDefaultRules();

    // 创建悬浮按钮
    createFloatButton();

    // 处理页面上已有的推文
    document.querySelectorAll(TWEET_SELECTOR).forEach(processTweet);

    // 启动 MutationObserver
    startObserver();

    // 监听 X 的单页路由切换，避免首页显示其他页面遗留的过滤统计
    startRouteObserver();

    // 监听窗口大小变化，重新定位按钮与面板
    window.addEventListener("resize", () => {
      positionFloatButton();
      if (panelOpen) positionPanel();
    });

    // 点击外部区域自动关闭设置面板
    document.addEventListener("click", (e) => {
      if (!panelOpen) return;
      // 如果点击的目标元素已经被从 DOM 树中离线/移除，忽略该点击
      if (e.target && !e.target.isConnected) return;

      const panel = document.getElementById("tbf-panel");
      const btn = document.getElementById("tbf-float-btn");
      if (panel && !panel.contains(e.target) && btn && !btn.contains(e.target)) {
        togglePanel();
      }
    });

    console.log("[Twitter Bot Filter] ✅ 脚本已加载");
  }

  // 等待 body 就绪后初始化
  if (document.body) {
    init();
  } else {
    document.addEventListener("DOMContentLoaded", init);
  }
})();
