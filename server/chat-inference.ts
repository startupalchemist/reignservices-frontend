import { createChatGate } from "./chat-gate";
import OpenAI from "openai";
import { isPrivateInferenceUrl } from "./private-inference-url";

export function chatModel() {
  const model = process.env.REIGN_LOCAL_CHAT_MODEL?.trim() || "llama-3.2-1b-records";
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
    timeout: 35000,
    maxRetries: 0,
    fetch: (input, init) => fetch(input, { ...init, redirect: "error" }),
  });
  return client;
}

const gate=createChatGate();
export function localCompletion(inference:typeof getChatInference,params:OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming) {
  return gate(()=>inference().chat.completions.create(params,{signal:AbortSignal.timeout(35000),timeout:35000,maxRetries:0}));
}
