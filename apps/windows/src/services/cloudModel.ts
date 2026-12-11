type GeminiModel = { name: string; supportedGenerationMethods?: string[] };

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
      if (!response.ok) throw new Error(`Gemini model lookup returned HTTP ${response.status}.`);
      const page: { models?: GeminiModel[]; nextPageToken?: string } = await response.json();
      for (const model of page.models ?? []) {
        const id = model.name.replace(/^models\//, '');
        if (model.supportedGenerationMethods?.includes('generateContent') &&
            /^gemini-(?:[\d.]+-)?(?:flash|pro)(?:-lite)?(?:-latest|-\d{3}|-preview(?:-[\d-]+)?)?$/.test(id)) {
          names.push(id);
        }
      }
      nextPage = page.nextPageToken;
    } while (nextPage);
  } else {
    const response = await fetch('https://api.openai.com/v1/models', {
      headers: { Authorization: `Bearer ${apiKey}` }, signal,
    });
    if (!response.ok) throw new Error(`OpenAI model lookup returned HTTP ${response.status}.`);
    const page: { data?: { id: string }[] } = await response.json();
    for (const { id } of page.data ?? []) {
      if (/^gpt-(?:\d+(?:\.\d+)?o?(?:-mini|-nano|-turbo|-chat-latest)?(?:-\d{4}-\d{2}-\d{2})?)$/.test(id)) {
        names.push(id);
      }
    }
  }
  if (!names.length) throw new Error('This key has no supported chat model.');
  const rank = (id: string) =>
    (id.includes('preview') ? 4 : 0) + (/mini|flash/.test(id) ? 0 : 2) + (/\d{3}$/.test(id) ? 1 : 0);
  return names.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a, 'en', { numeric: true }))[0];
}
