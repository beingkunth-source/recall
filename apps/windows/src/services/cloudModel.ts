type GeminiModel = { name: string; supportedGenerationMethods?: string[] };

async function extractCloudError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: { message?: string } };
    const msg = data?.error?.message?.trim();
    if (msg) return msg.split('\n')[0];
  } catch {
    /* ignore */
  }
  return `HTTP ${response.status}`;
}

export async function discoverCloudModel(provider: 'openai' | 'gemini', key: string): Promise<string> {
  const apiKey = key.trim();
  if (!apiKey) throw new Error('Enter an API key.');
  const names: string[] = [];
  const signal = AbortSignal.timeout(15000);

  if (provider === 'gemini') {
    const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
    url.searchParams.set('pageSize', '1000');
    let nextPage: string | undefined;
    do {
      if (nextPage) url.searchParams.set('pageToken', nextPage);
      const response = await fetch(url, { headers: { 'x-goog-api-key': apiKey }, signal });
      if (!response.ok) {
        const msg = await extractCloudError(response);
        throw new Error(`Gemini key error (${response.status}): ${msg}`);
      }
      const page: { models?: GeminiModel[]; nextPageToken?: string } = await response.json();
      for (const model of page.models ?? []) {
        const id = model.name.replace(/^models\//, '');
        if (
          model.supportedGenerationMethods?.includes('generateContent') &&
          /^gemini-(?:[\d.]+-)?(?:flash|pro)(?:-lite)?(?:-latest|-\d{3}|-preview(?:-[\d-]+)?)?$/.test(id)
        ) {
          names.push(id);
        }
      }
      nextPage = page.nextPageToken;
    } while (nextPage);
  } else {
    const response = await fetch('https://api.openai.com/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
    });
    if (!response.ok) {
      const msg = await extractCloudError(response);
      throw new Error(`OpenAI key error (${response.status}): ${msg}`);
    }
    const page: { data?: { id: string }[] } = await response.json();
    for (const { id } of page.data ?? []) {
      if (/^gpt-(?:\d+(?:\.\d+)?o?(?:-mini|-nano|-turbo|-chat-latest)?(?:-\d{4}-\d{2}-\d{2})?)$/.test(id)) {
        names.push(id);
      }
    }
  }

  if (!names.length) throw new Error('This key has no supported chat model.');

  // Prefer Flash / Mini models strongly over Pro (Pro often has 0 free-tier quota -> HTTP 429)
  const rank = (id: string) =>
    (/pro/i.test(id) && !/flash/i.test(id) ? 20 : 0) +
    (/mini|flash/i.test(id) ? 0 : 10) +
    (id.includes('preview') ? 4 : 0) +
    (id.includes('-latest') ? 2 : 0) +
    (/\d{3}$/.test(id) ? 1 : 0);

  const sorted = [...new Set(names)].sort(
    (a, b) => rank(a) - rank(b) || b.localeCompare(a, 'en', { numeric: true })
  );

  // Probe top candidates so we don't persist a 0-quota or deprecated model (e.g., 429/404)
  for (const candidate of sorted.slice(0, 4)) {
    try {
      if (provider === 'gemini') {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:generateContent`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: 'ok' }] }],
              generationConfig: { maxOutputTokens: 4 },
            }),
            signal: AbortSignal.timeout(8000),
          }
        );
        if (res.ok) return candidate;
        if (res.status === 401 || res.status === 403) {
          throw new Error(`Gemini key error (${res.status}): ${await extractCloudError(res)}`);
        }
      } else {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model: candidate,
            messages: [{ role: 'user', content: 'ok' }],
            max_tokens: 4,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (res.ok) return candidate;
        if (res.status === 401 || res.status === 403) {
          throw new Error(`OpenAI key error (${res.status}): ${await extractCloudError(res)}`);
        }
      }
    } catch (err) {
      if (err instanceof Error && /(401|403)/.test(err.message)) throw err;
    }
  }

  return sorted[0];
}
