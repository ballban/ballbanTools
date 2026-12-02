import { handleCreateNote, handleListNotes, jsonResponse } from "../_lib/notes-service.js";

export async function onRequestGet(context) {
  try {
    return await handleListNotes(context.request, context.env);
  } catch (error) {
    return jsonResponse({ error: error?.message || "读取笔记失败" }, 500);
  }
}

export async function onRequestPost(context) {
  try {
    return await handleCreateNote(context.request, context.env);
  } catch (error) {
    return jsonResponse({ error: error?.message || "保存笔记失败" }, 500);
  }
}
