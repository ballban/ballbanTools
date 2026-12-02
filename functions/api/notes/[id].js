import { handleDeleteNote, handleUpdateNote, jsonResponse } from "../../_lib/notes-service.js";

export async function onRequestPut(context) {
  try {
    return await handleUpdateNote(context.request, context.env, context.params.id);
  } catch (error) {
    return jsonResponse({ error: error?.message || "更新笔记失败" }, 500);
  }
}

export async function onRequestDelete(context) {
  try {
    return await handleDeleteNote(context.request, context.env, context.params.id);
  } catch (error) {
    return jsonResponse({ error: error?.message || "删除笔记失败" }, 500);
  }
}
