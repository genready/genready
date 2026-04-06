/**
 * GenReady API client — thin fetch wrapper for the REST API v1.
 */

export interface ApiError {
  status: number;
  message: string;
  code?: string;
}

export class GenReadyApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "GenReadyApiError";
  }
}

export class GenReadyClient {
  constructor(
    private apiKey: string,
    private baseUrl: string,
  ) {
    // Strip trailing slash
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      "Content-Type": "application/json",
    };
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    timeoutMs = 10_000,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        method,
        headers: this.headers(),
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        let message = `API error ${res.status}`;
        let code: string | undefined;
        try {
          const json = JSON.parse(text);
          message = json.error?.message || json.message || message;
          code = json.error?.code || json.code;
        } catch {
          if (text) message = text;
        }
        throw new GenReadyApiError(res.status, message, code);
      }

      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof GenReadyApiError) throw err;
      if ((err as Error).name === "AbortError") {
        throw new GenReadyApiError(408, "Request timed out");
      }
      throw new GenReadyApiError(500, `Network error: ${(err as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async analyze(
    url: string,
    scope: string = "full",
    waitForCompletion: boolean = true,
  ): Promise<any> {
    return this.request(
      "POST",
      "/analyze",
      { url, scope, options: { waitForCompletion } },
      waitForCompletion ? 130_000 : 10_000, // 130s to allow 120s long-poll
    );
  }

  async getReport(reportId: string): Promise<any> {
    return this.request("GET", `/reports/${reportId}`);
  }

  async getStatus(reportId: string): Promise<any> {
    return this.request("GET", `/reports/${reportId}/status`);
  }

  async listReports(params: { page?: number; limit?: number; status?: string; url?: string } = {}): Promise<any> {
    const qs = new URLSearchParams();
    if (params.page) qs.set("page", String(params.page));
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.status) qs.set("status", params.status);
    if (params.url) qs.set("url", params.url);
    const query = qs.toString();
    return this.request("GET", `/reports${query ? `?${query}` : ""}`);
  }

  async getUsage(): Promise<any> {
    return this.request("GET", "/usage");
  }
}
