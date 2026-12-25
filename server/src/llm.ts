// Works with any OpenAI-compatible API (Groq, OpenRouter, Gemini's OpenAI endpoint ...), chosen by env vars.
export const llmEnabled = () => !!process.env.LLM_API_KEY;

export async function llm(
  messages: { role: 'system' | 'user'; content: string }[],
  opts: { maxTokens?: number; timeoutMs?: number } = {},
): Promise<string> {
  const base = process.env.LLM_BASE_URL ?? 'https://openrouter.ai/api/v1';
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.LLM_API_KEY}` },
    body: JSON.stringify({
      model: process.env.LLM_MODEL ?? 'openrouter/free',
      messages, temperature: 0, max_tokens: opts.maxTokens ?? 100,
    }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 4000),
  });
  // if (!res.ok) throw new Error(`LLM returned ${res.status}`);
  if (!res.ok) {
  const errorBody = await res.text();

  console.error("LLM provider error:", {
    status: res.status,
    retryAfter: res.headers.get("retry-after"),
    body: errorBody.slice(0, 1500)
  });

  throw new Error(`LLM returned ${res.status}`);
}


  const data = await res.json();
  return String(data.choices?.[0]?.message?.content ?? '').trim();
}
