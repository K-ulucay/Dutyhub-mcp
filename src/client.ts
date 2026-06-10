/**
 * DutyHub API client.
 * - Email/şifre ile login olur, 7 günlük JWT'yi bellekte tutar.
 * - 401 alınca otomatik bir kez yeniden login dener (token süresi dolmuşsa).
 * - Tüm istekler Authorization: Bearer <token> ile gider.
 */

const DEFAULT_BASE_URL = "https://api.dutyhub.net/api";

export interface DutyHubConfig {
  baseUrl: string;
  email: string;
  password: string;
  deviceId: string;
  deviceInfo: string;
}

export function loadConfig(): DutyHubConfig {
  const email = process.env.DUTYHUB_EMAIL;
  const password = process.env.DUTYHUB_PASSWORD;
  if (!email || !password) {
    throw new Error(
      "DUTYHUB_EMAIL ve DUTYHUB_PASSWORD environment değişkenleri zorunludur. " +
        "MCP config'inizde 'env' altında tanımlayın."
    );
  }
  return {
    baseUrl: (process.env.DUTYHUB_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, ""),
    email,
    password,
    deviceId: process.env.DUTYHUB_DEVICE_ID || "mcp-server-1",
    deviceInfo: process.env.DUTYHUB_DEVICE_INFO || "Claude MCP",
  };
}

export class DutyHubError extends Error {
  status: number;
  body: unknown;
  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "DutyHubError";
    this.status = status;
    this.body = body;
  }
}

export class DutyHubClient {
  private token: string | null = null;
  private tokenExpiresAt = 0; // epoch ms
  private loginPromise: Promise<void> | null = null;

  constructor(private cfg: DutyHubConfig) {}

  private async login(): Promise<void> {
    const url = `${this.cfg.baseUrl}/auth/login`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        Email: this.cfg.email,
        Password: this.cfg.password,
        DeviceId: this.cfg.deviceId,
        DeviceInfo: this.cfg.deviceInfo,
      }),
    });
    if (!res.ok) {
      const body = await safeJson(res);
      throw new DutyHubError(
        `Login başarısız (${res.status}). Email/şifre veya sunucu erişimini kontrol edin.`,
        res.status,
        body
      );
    }
    const data = (await res.json()) as {
      accessToken: string;
      expiresIn?: number;
    };
    this.token = data.accessToken;
    const ttl = (data.expiresIn ?? 604800) * 1000;
    // Süre dolmadan 5 dk önce yenilemek için pay bırak.
    this.tokenExpiresAt = Date.now() + ttl - 5 * 60 * 1000;
  }

  private async ensureToken(): Promise<void> {
    if (this.token && Date.now() < this.tokenExpiresAt) return;
    // Aynı anda birden çok istek login tetiklemesin.
    if (!this.loginPromise) {
      this.loginPromise = this.login().finally(() => {
        this.loginPromise = null;
      });
    }
    await this.loginPromise;
  }

  /**
   * Genel istek. path "/task" gibi baştan slash'lı verilir.
   * 401 alınırsa token'ı düşürüp bir kez daha dener.
   */
  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    _retried = false
  ): Promise<T> {
    await this.ensureToken();
    const url = `${this.cfg.baseUrl}${path}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
    };
    let payload: string | undefined;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }

    const res = await fetch(url, { method, headers, body: payload });

    if (res.status === 401 && !_retried) {
      // Token süresi dolmuş olabilir; sıfırla ve bir kez daha dene.
      this.token = null;
      this.tokenExpiresAt = 0;
      return this.request<T>(method, path, body, true);
    }

    if (!res.ok) {
      const errBody = await safeJson(res);
      throw new DutyHubError(
        `${method} ${path} → ${res.status}: ${describeError(errBody)}`,
        res.status,
        errBody
      );
    }

    if (res.status === 204) return undefined as T;
    const text = await res.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as unknown as T;
    }
  }

  get<T = unknown>(path: string) {
    return this.request<T>("GET", path);
  }
  post<T = unknown>(path: string, body?: unknown) {
    return this.request<T>("POST", path, body);
  }
  put<T = unknown>(path: string, body?: unknown) {
    return this.request<T>("PUT", path, body);
  }
  delete<T = unknown>(path: string) {
    return this.request<T>("DELETE", path);
  }
}

async function safeJson(res: Response): Promise<unknown> {
  try {
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } catch {
    return null;
  }
}

function describeError(body: unknown): string {
  if (body == null) return "(boş gövde)";
  if (typeof body === "string") return body;
  if (typeof body === "object") {
    const o = body as Record<string, unknown>;
    return (o.error as string) || (o.message as string) || JSON.stringify(o);
  }
  return String(body);
}
