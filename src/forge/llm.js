// Forge LLM wrapper. Runs on Atlassian: the prompt never leaves the platform.
import { chat } from '@forge/llm';

export const MODEL = 'claude-haiku-5-5';

function toForge(messages) {
  return messages.map((m) => ({ role: m.role, content: [{ type: 'text', text: m.content }] }));
}

export async function forgeChat(messages, { maxTokens = 600 } = {}) {
  const res = await chat({
    model: MODEL,
    messages: toForge(messages),
    max_completion_tokens: maxTokens,
  });
  const parts = res?.choices?.[0]?.message?.content || [];
  const text = Array.isArray(parts) ? parts.map((p) => p.text || '').join('') : String(parts);
  return { text, usage: res?.usage || null };
}
