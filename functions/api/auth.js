import { handleAuth, jsonResponse } from "../_lib/notes-service.js";

export async function onRequestPost(context) {
  try {
    return await handleAuth(context.request, context.env);
  } catch (error) {
    return jsonResponse({ error: error?.message || "验证失败" }, 500);
  }
}
