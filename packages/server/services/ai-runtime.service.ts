import { fetchWithTimeout } from "../utils/outbound-request";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import packageJson from "../../../package.json" with { type: "json" };
import { isOpenCodeTarget } from "./ai-provider";

// Process-local salt keeps routing sessions opaque without retaining a report map.
const sessionSalt = randomBytes(32);

export type AiRuntimeMessage = {
  role: "system" | "user" | "assistant";
  content: string | Array<Record<string, unknown>>;
};

export type AiRuntimeConfig = {
  provider: string;
  providerKey?: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  headers?: Record<string, string>;
};

export function aiRuntimeHeaders(config: Pick<AiRuntimeConfig, "provider" | "providerKey" | "apiKey" | "headers"> & Partial<Pick<AiRuntimeConfig, "baseUrl">>, sessionKey?: string): Record<string, string> {
  const sessionId = isOpenCodeTarget(config.providerKey || config.provider, config.baseUrl)
    ? sessionKey ? createHmac("sha256", sessionSalt).update(sessionKey).digest("hex") : randomUUID()
    : null;
  const headers = new Headers({
    ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
    ...(sessionId ? {
      "user-agent": `${packageJson.name}/${packageJson.version}`,
      "x-opencode-session": sessionId
    } : {})
  });
  for (const [name, value] of Object.entries(config.headers || {})) headers.set(name, value);
  return Object.fromEntries(headers.entries());
}

export type AiRuntimeRequest = {
  sessionKey?: string;
  messages: AiRuntimeMessage[];
  maxOutputTokens: number;
  transcription?: boolean;
  // Shared by all HTTP attempts for a direct-read page (or one reserved band).
  imageBudget?: { remaining: number; checkPermission: () => void };
  temperature?: number;
  responseFormat?: "text" | "json_object";
  timeoutMs: number;
  timeoutCode?: string;
  timeoutMessage?: string;
  networkCode?: string;
  networkMessage?: string;
};

export type AiRuntimeResponse = {
  provider: string;
  model: string;
  content: string;
  reasoningContent: string | null;
  finishReason: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  elapsedMs: number;
};

function numericValue(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function upstreamError(response: Response) {
  let detail = "";
  try {
    const text = (await response.text()).trim();
    if (text) {
      try {
        const payload = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
        detail = String(
          typeof payload.error === "object" ? payload.error?.message || "" : payload.error || payload.message || ""
        ).trim();
      } catch {
        detail = text;
      }
    }
  } catch {
    // Status and provider are still sufficient for callers to classify the failure.
  }
  return detail.slice(0, 600);
}

export const aiUpstreamFailureKinds = [
  "timeout", "context_limit", "output_limit", "rate_limit",
  "authentication", "service_error", "request_error",
] as const;

function aiUpstreamError(status: number, detail: string, config: AiRuntimeConfig, elapsedMs: number) {
  let kind: typeof aiUpstreamFailureKinds[number];
  if (status === 401 || status === 403) kind = "authentication";
  else if (status === 429) kind = "rate_limit";
  else if (status === 504 || /(?:gateway|upstream|request|read|response|connect)(?:[\s_-]+\w+){0,3}[\s_-]+(?:timed?[\s_-]*out|timeout)|deadline exceeded|上游.{0,8}超时/i.test(detail)) kind = "timeout";
  else if (status === 413 || /context[_ ]length[_ ]exceeded|maximum context length|context (?:window|length).{0,40}(?:exceed|limit)|上下文.{0,8}(?:超出|超过)/i.test(detail)) kind = "context_limit";
  else if (/whole output spent on reasoning|(?:max_tokens|max_completion_tokens).{0,100}(?:at most|must be less|exceed|too (?:large|high))|(?:maximum|max) output tokens.{0,60}(?:exceed|limit)/i.test(detail)) kind = "output_limit";
  else kind = status >= 500 ? "service_error" : "request_error";
  const message = kind === "timeout" ? "AI 上游服务响应超时，请检查上游网关或服务状态"
    : kind === "context_limit" ? "AI 上游拒绝了超出上下文长度限制的请求"
    : kind === "output_limit" ? "AI 上游拒绝了超出输出长度限制的请求"
    : kind === "rate_limit" ? "AI 服务请求受限，请检查调用频率、额度或余额"
    : "AI 服务请求失败，请检查配置和服务状态";
  return Object.assign(new Error(message), {
    code: `AI_HTTP_${status}`, upstreamStatus: status, upstreamDetail: detail,
    upstreamFailureKind: kind, provider: config.provider, model: config.model, elapsedMs,
  });
}

export function buildAiChatCompletionRequestBody(config: AiRuntimeConfig, request: AiRuntimeRequest) {
  const isMiniMax = config.providerKey === "minimax" || config.provider === "minimax";
  /* DeepSeek v4 默认开启思考模式（effort=high），思维链与回答共享输出预算：
     结构化提取属于誊写型任务，思考开销大且会把 max_tokens 耗尽导致 JSON 截断，
     因此显式关闭；旧模型不认识该参数时由 400 降级逻辑兜底。 */
  const isDeepSeek = config.providerKey === "deepseek" ||
    ((config.providerKey === "custom" || config.provider === "custom") && request.responseFormat === "json_object" &&
      /(?:^|[/:])deepseek-v4(?:[.-]|$)/i.test(config.model));
  return {
    model: config.model,
    temperature: request.temperature ?? 0,
    ...(isMiniMax
      ? { max_completion_tokens: Math.min(2_048, request.maxOutputTokens), reasoning_split: true }
      : { max_tokens: request.maxOutputTokens }),
    ...(isDeepSeek || (request.transcription && config.providerKey === "kimi") ? { thinking: { type: "disabled" as const } } : {}),
    ...(!isMiniMax && request.responseFormat === "json_object"
      ? { response_format: { type: "json_object" as const } }
      : {}),
    messages: request.messages
  };
}

export async function executeAiChatCompletion(
  config: AiRuntimeConfig,
  request: AiRuntimeRequest
): Promise<AiRuntimeResponse> {
  const started = Date.now();
  const isMiniMax = config.providerKey === "minimax" || config.provider === "minimax";
  let requestBody = buildAiChatCompletionRequestBody(config, request);
  const endpoint = `${config.baseUrl}/chat/completions`;
  const headers = aiRuntimeHeaders(config, request.sessionKey);
  const requestOptions = {
    timeoutMs: request.timeoutMs,
    timeoutCode: request.timeoutCode || "AI_REQUEST_TIMEOUT",
    timeoutMessage: request.timeoutMessage || "AI 服务请求超时",
    networkCode: request.networkCode || "AI_NETWORK_ERROR",
    networkMessage: request.networkMessage || "无法连接 AI 服务"
  };
  const budget = request.transcription ? request.imageBudget ?? { remaining: 2, checkPermission: () => {} } : undefined;
  const send = (body: Record<string, unknown>) => {
    if (budget) {
      budget.checkPermission();
      if (budget.remaining <= 0) throw new Error("已达到本页原图发送上限");
      budget.remaining--;
    }
    return fetchWithTimeout(endpoint, {
      method: "POST",
      // A 307/308 redirect would otherwise resend the image outside the counter.
      ...(budget ? { redirect: "error" as const } : {}),
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body)
    }, requestOptions);
  };
  const canRetry = () => !budget || budget.remaining > 0;
  let response = await send(requestBody);

  if (!response.ok && response.status === 400 && canRetry() && "thinking" in requestBody) {
    const detail = await upstreamError(response);
    if (/thinking/i.test(detail)) {
      const { thinking: _unsupported, ...fallbackBody } = requestBody;
      requestBody = fallbackBody;
      response = await send(requestBody);
    } else {
      throw aiUpstreamError(response.status, detail, config, Date.now() - started);
    }
  }

  if (!response.ok && response.status === 400 && canRetry() && "response_format" in requestBody) {
    const detail = await upstreamError(response);
    if (/response[_ ]format|json[_ ]object/i.test(detail)) {
      const { response_format: _unsupported, ...fallbackBody } = requestBody;
      response = await send(fallbackBody);
    } else {
      throw aiUpstreamError(response.status, detail, config, Date.now() - started);
    }
  }

  if (!response.ok) {
    const detail = await upstreamError(response);
    throw aiUpstreamError(response.status, detail, config, Date.now() - started);
  }

  const payload = await response.json() as {
    model?: string;
    choices?: Array<{
      finish_reason?: string;
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
        reasoning_content?: string;
        reasoning_details?: Array<{ text?: string }>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const contentValue = payload.choices?.[0]?.message?.content;
  let content = typeof contentValue === "string"
    ? contentValue
    : Array.isArray(contentValue)
      ? contentValue.map((item) => item.text || "").join("")
      : "";
  const message = payload.choices?.[0]?.message;
  const inlineReasoning = isMiniMax
    ? [...content.matchAll(/<think>([\s\S]*?)<\/think>/gi)].map((match) => match[1]?.trim()).filter(Boolean).join("\n")
    : "";
  if (isMiniMax) content = content.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const reasoningContent = message?.reasoning_content
    || message?.reasoning_details?.map((item) => item.text || "").filter(Boolean).join("\n")
    || inlineReasoning
    || null;
  return {
    provider: config.provider,
    model: payload.model || config.model,
    content,
    reasoningContent,
    finishReason: payload.choices?.[0]?.finish_reason || null,
    promptTokens: numericValue(payload.usage?.prompt_tokens),
    completionTokens: numericValue(payload.usage?.completion_tokens),
    elapsedMs: Date.now() - started
  };
}
