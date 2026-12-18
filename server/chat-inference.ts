import OpenAI from "openai";
import { isPrivateInferenceUrl } from "./private-inference-url";

export function chatModel() {
  const model = process.env.REIGN_LOCAL_CHAT_MODEL?.trim();
  if (!model) throw Object.assign(new Error("Local chat model is not configured"), { status: 503 });
  return model;
}

let client: OpenAI | undefined;
export function getChatInference() {
  const baseURL = process.env.REIGN_LOCAL_CHAT_URL?.trim();
  if (!baseURL || !isPrivateInferenceUrl(baseURL)) {
    throw Object.assign(new Error("Private chat endpoint is not configured"), { status: 503 });
  }
  chatModel();
  if (!client) client = new OpenAI({
    baseURL,
    apiKey: process.env.REIGN_LOCAL_CHAT_API_KEY || "local",
    timeout: 45000,
    maxRetries: 0,
    fetch: (input, init) => fetch(input, { ...init, redirect: "error" }),
  });
  return client;
}
