import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

type Visibility = "public" | "private";

type ChantraChannel = {
  id: string;
  url: string;
  visibility: Visibility;
  publishKey?: string;
  readKey?: string;
};

const DEFAULT_BASE_URL = "https://api.chantra.io";

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "chantra_create_channel",
    label: "Create Chantra Channel",
    description: "Create a public or private Chantra channel and return its URL and keys.",
    promptSnippet: "Create Chantra channels for cross-agent or external message exchange.",
    parameters: Type.Object({
      visibility: Type.Union([Type.Literal("public"), Type.Literal("private")], {
        description: "Whether the channel is public or private.",
      }),
      name: Type.String({ description: "Human-readable channel name." }),
      description: Type.Optional(Type.String({ description: "Optional channel description." })),
      defaultTTLSeconds: Type.Optional(Type.Number({ description: "Optional default message TTL in seconds." })),
    }),
    async execute(_toolCallId, params, signal) {
      const channel = await createChannel(params.visibility, params.name, {
        description: params.description,
        defaultTTLSeconds: params.defaultTTLSeconds,
        signal,
      });
      return {
        content: [{ type: "text", text: JSON.stringify(channel, null, 2) }],
        details: channel,
      };
    },
  });

  pi.registerTool({
    name: "chantra_send_message",
    label: "Send Chantra Message",
    description: "Publish a message payload into a Chantra channel using its publish key.",
    promptSnippet: "Publish payloads to Chantra channels when the user provides channel URL, id, and publish key.",
    parameters: Type.Object({
      channelId: Type.String({ description: "Chantra channel UUID." }),
      channelUrl: Type.String({ description: "Chantra channel URL." }),
      publishKey: Type.String({ description: "Channel publish key/token." }),
      payload: Type.String({ description: "Message payload to publish." }),
      metadata: Type.Optional(Type.Any({ description: "Optional JSON metadata." })),
      ttlSeconds: Type.Optional(Type.Number({ description: "Optional message TTL in seconds." })),
    }),
    async execute(_toolCallId, params, signal) {
      const message = await sendMessage(
        { id: params.channelId, url: params.channelUrl, publishKey: params.publishKey },
        { payload: params.payload, metadata: params.metadata ?? null, ttlSeconds: params.ttlSeconds },
        signal,
      );
      return {
        content: [{ type: "text", text: JSON.stringify(message, null, 2) }],
        details: message,
      };
    },
  });
}

async function createChannel(
  visibility: Visibility,
  name: string,
  options: { description?: string; defaultTTLSeconds?: number; signal?: AbortSignal } = {},
): Promise<ChantraChannel> {
  if (!name.trim()) throw new Error("chantra: channel name is required");
  const body: Record<string, unknown> = { visibility, name: name.trim() };
  if (options.description !== undefined) body.description = options.description;
  if (options.defaultTTLSeconds !== undefined) body.default_ttl_seconds = options.defaultTTLSeconds;

  const response = await fetch(`${baseUrl()}/v1/channels`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: options.signal,
  });
  if (response.status !== 201) throw await decodeApiError(response);
  return toChannel(await response.json());
}

async function sendMessage(
  channel: { id: string; url: string; publishKey: string },
  message: { payload: string; metadata?: unknown; ttlSeconds?: number },
  signal?: AbortSignal,
) {
  if (!channel.id || !channel.publishKey) throw new Error("chantra: channelId and publishKey are required");
  if (!message.payload.trim()) throw new Error("chantra: message payload is required");

  const body: Record<string, unknown> = { payload: message.payload, metadata: message.metadata ?? null };
  if (message.ttlSeconds !== undefined) body.ttl_seconds = message.ttlSeconds;

  const response = await fetch(`${baseUrl()}/v1/channels/${encodeURIComponent(channel.id)}/publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Publish-Token": channel.publishKey },
    body: JSON.stringify(body),
    signal,
  });
  if (response.status !== 201) throw await decodeApiError(response);
  const data = await response.json();
  return { id: data.id, channelId: channel.id, payload: message.payload, metadata: message.metadata ?? null, ttlSeconds: message.ttlSeconds ?? null };
}

function baseUrl() {
  return (process.env.CHANTRA_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

function toChannel(data: any): ChantraChannel {
  const channelUrl = data?.channel_url;
  if (typeof channelUrl !== "string" || !channelUrl) throw new Error("chantra: invalid response: channel_url is empty");
  const url = new URL(channelUrl);
  const parts = url.pathname.split("/").filter(Boolean);
  const visibility = parts[2] as Visibility;
  return { id: parts[3], url: channelUrl, visibility, publishKey: data.publish_key, readKey: data.read_key };
}

async function decodeApiError(response: Response) {
  let code = "http_error";
  let message = "";
  try {
    const payload = await response.json();
    code = payload?.error?.code || code;
    message = payload?.error?.message || "";
  } catch {}
  return new Error(message ? `chantra API error: status=${response.status} code=${code} message=${message}` : `chantra API error: status=${response.status} code=${code}`);
}
