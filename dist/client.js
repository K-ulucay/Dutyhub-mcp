/**
 * DutyHub API client.
 * - Email/şifre ile login olur, 7 günlük JWT'yi bellekte tutar.
 * - 401 alınca otomatik bir kez yeniden login dener (token süresi dolmuşsa).
 * - Tüm istekler Authorization: Bearer <token> ile gider.
 */
const DEFAULT_BASE_URL = "https://api.dutyhub.net/api";
export function loadConfig() {
    const email = process.env.DUTYHUB_EMAIL;
    const password = process.env.DUTYHUB_PASSWORD;
    if (!email || !password) {
        throw new Error("DUTYHUB_EMAIL ve DUTYHUB_PASSWORD environment değişkenleri zorunludur. " +
            "MCP config'inizde 'env' altında tanımlayın.");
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
    status;
    body;
    constructor(message, status, body) {
        super(message);
        this.name = "DutyHubError";
        this.status = status;
        this.body = body;
    }
}
export class DutyHubClient {
    cfg;
    token = null;
    tokenExpiresAt = 0; // epoch ms
    loginPromise = null;
    constructor(cfg) {
        this.cfg = cfg;
    }
    async login() {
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
            throw new DutyHubError(`Login başarısız (${res.status}). Email/şifre veya sunucu erişimini kontrol edin.`, res.status, body);
        }
        const data = (await res.json());
        this.token = data.accessToken;
        const ttl = (data.expiresIn ?? 604800) * 1000;
        // Süre dolmadan 5 dk önce yenilemek için pay bırak.
        this.tokenExpiresAt = Date.now() + ttl - 5 * 60 * 1000;
    }
    async ensureToken() {
        if (this.token && Date.now() < this.tokenExpiresAt)
            return;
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
    async request(method, path, body, _retried = false) {
        await this.ensureToken();
        const url = `${this.cfg.baseUrl}${path}`;
        const headers = {
            Authorization: `Bearer ${this.token}`,
        };
        let payload;
        if (body !== undefined) {
            headers["Content-Type"] = "application/json";
            payload = JSON.stringify(body);
        }
        const res = await fetch(url, { method, headers, body: payload });
        if (res.status === 401 && !_retried) {
            // Token süresi dolmuş olabilir; sıfırla ve bir kez daha dene.
            this.token = null;
            this.tokenExpiresAt = 0;
            return this.request(method, path, body, true);
        }
        if (!res.ok) {
            const errBody = await safeJson(res);
            throw new DutyHubError(`${method} ${path} → ${res.status}: ${describeError(errBody)}`, res.status, errBody);
        }
        if (res.status === 204)
            return undefined;
        const text = await res.text();
        if (!text)
            return undefined;
        try {
            return JSON.parse(text);
        }
        catch {
            return text;
        }
    }
    get(path) {
        return this.request("GET", path);
    }
    post(path, body) {
        return this.request("POST", path, body);
    }
    put(path, body) {
        return this.request("PUT", path, body);
    }
    delete(path) {
        return this.request("DELETE", path);
    }
}
async function safeJson(res) {
    try {
        const text = await res.text();
        if (!text)
            return null;
        try {
            return JSON.parse(text);
        }
        catch {
            return text;
        }
    }
    catch {
        return null;
    }
}
function describeError(body) {
    if (body == null)
        return "(boş gövde)";
    if (typeof body === "string")
        return body;
    if (typeof body === "object") {
        const o = body;
        return o.error || o.message || JSON.stringify(o);
    }
    return String(body);
}
