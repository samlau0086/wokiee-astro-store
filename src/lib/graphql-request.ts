class GraphqlHttpError extends Error {
  status: number;
  constructor(status: number) {
    super(`WordPress request failed (${status}).`);
    this.status = status;
  }
}

function isTransientError(error: unknown) {
  if (error instanceof GraphqlHttpError) return [502, 503, 504].includes(error.status);
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError') return true;
  const cause = error.cause as { code?: string } | undefined;
  return ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(cause?.code || '');
}

export async function requestGraphql(
  endpoint: string,
  headers: Record<string, string>,
  body: string,
  retryPublicRead = false,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(20000),
        cache: 'no-store',
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new GraphqlHttpError(response.status);
      }
      const result = await response.json();
      return { response, result };
    } catch (error) {
      if (!retryPublicRead || attempt > 0 || !isTransientError(error)) throw error;
      // 仅由明确启用的公开只读查询重试，短暂断连后重新建立请求。
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}
