import { parseTripScore, validTripId } from './score-contract';

type AuthenticatedRequest = (url: string, init: RequestInit, expectedAccountId: string) => Promise<Response>;
export function createScoreApi(request: AuthenticatedRequest, baseUrl: string, accountId: string, tripId: string) {
  const url = `${baseUrl}/trips/${encodeURIComponent(tripId)}/score`;
  async function send(action: 'retry' | 'rescore' | null, signal: AbortSignal) {
    if (!validTripId(tripId) || !accountId) throw new Error('A saved trip and signed-in account are required.');
    const response = await request(url + (action ? `/${action}` : ''), { method: action ? 'POST' : 'GET', signal }, accountId);
    if (response.status === 404) throw Object.assign(new Error('Trip not found.'), { kind: 'not-found' });
    if (response.status === 429) {
      const raw = response.headers.get('Retry-After');
      const seconds = raw && /^\d+$/.test(raw) ? Number(raw) : raw ? (Date.parse(raw) - Date.now()) / 1000 : 60;
      throw Object.assign(new Error('Please wait before requesting scoring again.'), {
        kind: 'cooldown', retryMs: Number.isFinite(seconds) ? Math.min(86400, Math.max(1, seconds)) * 1000 : 60000,
      });
    }
    if (response.status === 409) throw Object.assign(new Error('This assessment cannot be retried or replaced.'), { kind: 'conflict' });
    if (!response.ok) throw new Error(action ? 'Scoring could not be requested. Refresh to check its status.' : 'Could not load the assessment. Check your connection.');
    // Bound bytes even for chunked or incorrectly labelled responses.
    const reader = response.body?.getReader();
    let text = '';
    if (reader) {
      const decoder = new TextDecoder(); let bytes = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break;
        bytes += part.value.byteLength; if (bytes > 3 * 1024 * 1024) throw new Error('Assessment response is too large.');
        text += decoder.decode(part.value, { stream: true });
      } text += decoder.decode(); } finally { await reader.cancel(); }
    } else { text = await response.text(); if (text.length > 3 * 1024 * 1024) throw new Error('Assessment response is too large.'); }
    const body: unknown = JSON.parse(text);
    if (action) {
      const data = body as { trip_id?: unknown; scoring_status?: unknown } | null;
      if (data?.trip_id !== tripId || (data.scoring_status !== 'pending' && data.scoring_status !== 'processing')) throw new Error('Invalid scoring acknowledgement.');
      return parseTripScore({ ...data, score: null }, tripId);
    }
    return parseTripScore(body, tripId);
  }
  return { load: (signal: AbortSignal) => send(null, signal), request: (action: 'retry' | 'rescore', signal: AbortSignal) => send(action, signal) };
}
