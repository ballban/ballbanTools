import { handleStatus, jsonResponse } from "../_lib/notes-service.js";

export async function onRequestGet(context) {
  try {
    return await handleStatus(context.env);
  } catch (error) {
    return jsonResponse({ error: error?.message || "服务异常" }, 500);
  }
}
