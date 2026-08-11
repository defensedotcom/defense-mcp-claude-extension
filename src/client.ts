import type { ApiResponse } from "./types.js";

export class DefenseClient {
  readonly baseUrl: string;
  private headers: Record<string, string>;
  private timeoutMs = 60_000;

  constructor(apiToken: string, baseUrl: string) {
    this.baseUrl = baseUrl;
    this.headers = {
      Authorization: `Bearer ${apiToken}`,
      Accept: "application/json",
      "User-Agent": "Defense-MCP-Server/1.0.0",
    };
  }

  async getThreats(
    filters?: Record<string, string>,
    getAllPages = false
  ): Promise<ApiResponse> {
    const url = new URL(`${this.baseUrl}/v1/threats`);

    const params = new URLSearchParams();
    if (filters) {
      for (const [k, v] of Object.entries(filters)) {
        if (k.startsWith("filter[")) {
          params.set(k, v);
        } else {
          params.set(`params[filter][${k}]`, v);
        }
      }
    }

    if (!getAllPages) {
      url.search = params.toString();
      const response = await this.fetchJson(url.toString());
      return response;
    }

    // Paginate through all results
    const allResults: Record<string, unknown>[] = [];
    let page = 1;
    let totalPages: number | null = null;

    while (true) {
      const pageParams = new URLSearchParams(params);
      pageParams.set("page", String(page));
      const pageUrl = `${url.origin}${url.pathname}?${pageParams.toString()}`;

      const data = await this.fetchJson(pageUrl);
      const pageResults = (data.results ?? []) as Record<string, unknown>[];
      allResults.push(...pageResults);

      if (totalPages === null) {
        totalPages = (data.total_pages as number) ?? 1;
      }

      if (page >= (totalPages ?? 1) || pageResults.length === 0) {
        break;
      }

      page++;
      if (page > 1000) break; // Safety limit
    }

    return {
      results: allResults,
      page: 1,
      per_page: allResults.length,
      total_pages: totalPages ?? 1,
      total_count: allResults.length,
    };
  }

  async getThreatById(
    threatId: string
  ): Promise<Record<string, unknown> | null> {
    const url = `${this.baseUrl}/v1/threats/${threatId}`;
    try {
      return await this.fetchJson(url);
    } catch (err: unknown) {
      if (err instanceof HttpError && err.status === 404) {
        return null;
      }
      throw err;
    }
  }

  async fetchSubResource(
    threatId: string,
    resource: string,
    page?: number
  ): Promise<Record<string, unknown>> {
    const pageParam = page ? `?page=${page}` : "";
    const url = `${this.baseUrl}/v1/threats/${threatId}/${resource}${pageParam}`;
    try {
      return await this.fetchJson(url);
    } catch {
      return { results: [] };
    }
  }

  private async fetchJson(url: string): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(url, {
        headers: this.headers,
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new HttpError(response.status, text);
      }

      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("application/json")) {
        throw new Error(`Expected JSON response, got ${contentType}`);
      }

      return (await response.json()) as Record<string, unknown>;
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        throw new Error("Defense API request timed out - please try again");
      }
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }
}

class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string
  ) {
    super(`HTTP ${status}: ${body}`);
    this.name = "HttpError";
  }
}

let clientInstance: DefenseClient | null = null;

export function getDefenseClient(): DefenseClient {
  if (clientInstance) return clientInstance;

  const apiToken = process.env.DEFENSE_API_TOKEN;
  const baseUrl =
    process.env.DEFENSE_API_BASE_URL || "https://api.defense.com";

  if (!apiToken) {
    throw new Error(
      "DEFENSE_API_TOKEN environment variable is required. Set it in Claude Desktop extension settings."
    );
  }

  clientInstance = new DefenseClient(apiToken, baseUrl);
  return clientInstance;
}
