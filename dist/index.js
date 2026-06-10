#!/usr/bin/env node
/**
 * DutyHub MCP Server
 *
 * Claude'a DutyHub üzerinde proje/sprint/task yönetimi ve yorum bırakma
 * yeteneği kazandırır. stdio transport ile çalışır (Claude Desktop / Claude Code).
 *
 * Araçlar:
 *   - list_projects, create_project, get_project
 *   - list_sprints, create_sprint, start_sprint, complete_sprint
 *   - list_tasks, create_task, update_task_status, update_task, delete_task
 *   - add_comment, list_comments
 *   - list_project_members, list_users, assign_task
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { DutyHubClient, DutyHubError, loadConfig } from "./client.js";
import { normalizeTaskStatusForRead, normalizeTaskStatusForWrite, normalizePriorityForWrite, normalizeProjectStatusForWrite, normalizeSprintStatusForWrite, toUtcIso, TASK_STATUS_LABEL_TR, } from "./normalize.js";
const cfg = loadConfig();
const api = new DutyHubClient(cfg);
const server = new McpServer({
    name: "dutyhub-mcp",
    version: "1.0.0",
});
// ---- yardımcılar ----
function ok(data) {
    const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
    return { content: [{ type: "text", text }] };
}
function fail(err) {
    let msg;
    if (err instanceof DutyHubError) {
        msg = `DutyHub API hatası (HTTP ${err.status}): ${err.message}`;
        if (err.status === 401)
            msg += "\nİpucu: Servis hesabı email/şifresini kontrol edin.";
        if (err.status === 403)
            msg += "\nİpucu: Bu kullanıcının bu projeye/kaynağa erişimi yok.";
        if (err.status === 404)
            msg += "\nİpucu: ID yanlış olabilir veya kaynağa erişim yok.";
    }
    else if (err instanceof Error) {
        msg = err.message;
    }
    else {
        msg = String(err);
    }
    return { content: [{ type: "text", text: `❌ ${msg}` }], isError: true };
}
/** Task nesnesini okunabilir/normalize edilmiş forma indirger. */
function shapeTask(t) {
    const status = normalizeTaskStatusForRead(t.status);
    return {
        id: t.id,
        title: t.title,
        status,
        status_tr: TASK_STATUS_LABEL_TR[status],
        priority: t.priority ?? null,
        project_id: t.project_id,
        sprint_id: t.sprint_id ?? null,
        description: t.description ?? null,
        due_date: t.due_date ?? null,
        completed_at: t.completed_at ?? null,
        parent_task_id: t.parent_task_id ?? null,
        raw_status: t.status ?? null,
    };
}
// =========================================================================
// PROJELER
// =========================================================================
server.tool("list_projects", "Kullanıcının erişebildiği tüm DutyHub projelerini listeler. Task eklemeden önce doğru project_id'yi bulmak için kullanın.", {}, async () => {
    try {
        const projects = await api.get("/project");
        const slim = (projects ?? []).map((p) => ({
            id: p.id,
            name: p.name,
            status: p.status ?? null,
            description: p.description ?? null,
        }));
        return ok(slim);
    }
    catch (e) {
        return fail(e);
    }
});
server.tool("get_project", "Tek bir projenin detayını getirir.", { project_id: z.string().describe("Proje UUID") }, async ({ project_id }) => {
    try {
        return ok(await api.get(`/project/${project_id}`));
    }
    catch (e) {
        return fail(e);
    }
});
server.tool("create_project", "Yeni bir DutyHub projesi oluşturur (UI'daki 'New Project').", {
    name: z.string().describe("Proje adı"),
    description: z.string().optional().describe("Açıklama"),
    status: z
        .string()
        .optional()
        .describe("Durum (Active/On Hold/Completed/Planning). Varsayılan: Active"),
    start_date: z.string().optional().describe("Başlangıç tarihi (YYYY-MM-DD veya ISO)"),
    end_date: z.string().optional().describe("Bitiş tarihi (YYYY-MM-DD veya ISO)"),
    visibility: z
        .enum(["private", "project", "public", "custom"])
        .optional()
        .describe("Görünürlük. Varsayılan: private"),
}, async ({ name, description, status, start_date, end_date, visibility }) => {
    try {
        const body = {
            name,
            description: description ?? "",
            status: normalizeProjectStatusForWrite(status),
            start_date: toUtcIso(start_date) ?? toUtcIso(new Date().toISOString()),
            end_date: toUtcIso(end_date),
            visibility: visibility ?? "private",
        };
        const created = await api.post("/project", body);
        return ok({ message: "✅ Proje oluşturuldu", project: created });
    }
    catch (e) {
        return fail(e);
    }
});
// =========================================================================
// SPRINTLER
// =========================================================================
server.tool("list_sprints", "Bir projenin sprintlerini listeler.", { project_id: z.string().describe("Proje UUID") }, async ({ project_id }) => {
    try {
        return ok(await api.get(`/sprint/project/${project_id}`));
    }
    catch (e) {
        return fail(e);
    }
});
server.tool("create_sprint", "Bir projede yeni sprint oluşturur.", {
    project_id: z.string(),
    name: z.string(),
    goal: z.string().optional(),
    start_date: z.string().optional().describe("YYYY-MM-DD veya ISO"),
    end_date: z.string().optional().describe("YYYY-MM-DD veya ISO"),
    status: z.string().optional().describe("planned/active/completed. Varsayılan: planned"),
}, async ({ project_id, name, goal, start_date, end_date, status }) => {
    try {
        const body = {
            project_id,
            name,
            goal: goal ?? "",
            start_date: toUtcIso(start_date),
            end_date: toUtcIso(end_date),
            status: normalizeSprintStatusForWrite(status),
            velocity: 0,
        };
        return ok({ message: "✅ Sprint oluşturuldu", sprint: await api.post("/sprint", body) });
    }
    catch (e) {
        return fail(e);
    }
});
server.tool("start_sprint", "Sprinti başlatır (status → active).", { sprint_id: z.string() }, async ({ sprint_id }) => {
    try {
        return ok({ message: "✅ Sprint başlatıldı", result: await api.post(`/sprint/${sprint_id}/start`) });
    }
    catch (e) {
        return fail(e);
    }
});
server.tool("complete_sprint", "Sprinti tamamlar/kapatır (status → completed).", { sprint_id: z.string() }, async ({ sprint_id }) => {
    try {
        return ok({ message: "✅ Sprint tamamlandı", result: await api.post(`/sprint/${sprint_id}/complete`) });
    }
    catch (e) {
        return fail(e);
    }
});
// =========================================================================
// TASK'LAR
// =========================================================================
server.tool("list_tasks", "Bir projenin task'larını listeler. Server-side status filtresi olmadığı için istemci tarafında filtreleriz. " +
    "status_filter verilirse (pending/in_progress/completed) sadece o durumdakiler döner.", {
    project_id: z.string().describe("Proje UUID"),
    status_filter: z
        .string()
        .optional()
        .describe("Opsiyonel: pending | in_progress | completed (TR girdiler de kabul edilir)"),
}, async ({ project_id, status_filter }) => {
    try {
        const tasks = await api.get(`/task/project/${project_id}`);
        let shaped = (tasks ?? []).map(shapeTask);
        if (status_filter) {
            const target = normalizeTaskStatusForWrite(status_filter);
            shaped = shaped.filter((t) => t.status === target);
        }
        // Board görünümü için gruplayarak da özet ver.
        const grouped = {
            pending: shaped.filter((t) => t.status === "pending"),
            in_progress: shaped.filter((t) => t.status === "in_progress"),
            completed: shaped.filter((t) => t.status === "completed"),
        };
        return ok({
            counts: {
                "Yapılacak": grouped.pending.length,
                "Devam Ediyor": grouped.in_progress.length,
                "Tamamlandı": grouped.completed.length,
            },
            tasks: shaped,
        });
    }
    catch (e) {
        return fail(e);
    }
});
server.tool("create_task", "Bir projeye yeni task ekler ('New Task'). project_id ve title zorunludur.", {
    project_id: z.string().describe("Proje UUID (zorunlu)"),
    title: z.string().describe("Task başlığı (zorunlu, boş olamaz)"),
    description: z.string().optional(),
    status: z
        .string()
        .optional()
        .describe("Başlangıç durumu. Varsayılan: pending (Yapılacak)"),
    priority: z.string().optional().describe("low/medium/high/urgent. Varsayılan: medium"),
    due_date: z.string().optional().describe("Son tarih (YYYY-MM-DD veya ISO)"),
    sprint_id: z.string().optional().describe("Opsiyonel sprint UUID"),
    task_type: z
        .enum(["epic", "story", "task", "subtask", "bug"])
        .optional()
        .describe("Varsayılan: task"),
    parent_task_id: z.string().optional().describe("Alt-task için üst task UUID"),
}, async (args) => {
    try {
        if (!args.title || !args.title.trim()) {
            return fail(new Error("title boş olamaz (backend 400 döner)."));
        }
        const body = {
            project_id: args.project_id,
            title: args.title.trim(),
            description: args.description ?? "",
            status: normalizeTaskStatusForWrite(args.status ?? "pending"),
            priority: normalizePriorityForWrite(args.priority),
            due_date: toUtcIso(args.due_date),
            task_type: args.task_type ?? "task",
        };
        if (args.sprint_id)
            body.sprint_id = args.sprint_id;
        if (args.parent_task_id)
            body.parent_task_id = args.parent_task_id;
        const created = await api.post("/task", body);
        return ok({ message: "✅ Task oluşturuldu", task: created });
    }
    catch (e) {
        return fail(e);
    }
});
server.tool("update_task_status", "Bir task'ın durumunu değiştirir (Yapılacak → Devam Ediyor → Tamamlandı). " +
    "Backend tam nesne beklediği için önce task'ı çeker, status'u günceller, gerekirse yorum ekler. " +
    "'completed' yapılırken completed_at otomatik set edilir.", {
    task_id: z.string().describe("Task UUID"),
    status: z
        .string()
        .describe("Yeni durum: pending | in_progress | completed (TR girdiler de kabul edilir)"),
    comment: z
        .string()
        .optional()
        .describe("Opsiyonel: durum değişimiyle birlikte task'a bırakılacak yorum"),
}, async ({ task_id, status, comment }) => {
    try {
        const current = await api.get(`/task/${task_id}`);
        if (!current?.id)
            return fail(new Error("Task bulunamadı."));
        const newStatus = normalizeTaskStatusForWrite(status);
        // Backend tam nesneyle PUT ister; title boş olamaz.
        const body = { ...current, status: newStatus };
        if (!body.title || !String(body.title).trim()) {
            return fail(new Error("Task'ın title'ı boş; güncelleme 400 verir. Önce başlığı düzeltin."));
        }
        if (newStatus === "completed") {
            body.completed_at = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
        }
        else {
            // Geri açılıyorsa completed_at temizle.
            body.completed_at = null;
        }
        const updated = await api.put(`/task/${task_id}`, body);
        let commentResult = undefined;
        if (comment && comment.trim()) {
            commentResult = await api.post("/comment", {
                entity_type: "task",
                entity_id: task_id,
                comment_text: comment.trim(),
            });
        }
        return ok({
            message: `✅ Task durumu güncellendi → ${TASK_STATUS_LABEL_TR[newStatus]}`,
            task: shapeTask(updated && updated.id ? updated : body),
            comment_added: commentResult ? true : false,
        });
    }
    catch (e) {
        return fail(e);
    }
});
server.tool("update_task", "Bir task'ın alanlarını günceller (başlık, açıklama, öncelik, sprint, son tarih). " +
    "Sadece verilen alanlar değişir; gerisi korunur.", {
    task_id: z.string(),
    title: z.string().optional(),
    description: z.string().optional(),
    priority: z.string().optional(),
    due_date: z.string().optional(),
    sprint_id: z.string().optional(),
}, async ({ task_id, title, description, priority, due_date, sprint_id }) => {
    try {
        const current = await api.get(`/task/${task_id}`);
        if (!current?.id)
            return fail(new Error("Task bulunamadı."));
        const body = { ...current };
        if (title !== undefined)
            body.title = title;
        if (description !== undefined)
            body.description = description;
        if (priority !== undefined)
            body.priority = normalizePriorityForWrite(priority);
        if (due_date !== undefined)
            body.due_date = toUtcIso(due_date);
        if (sprint_id !== undefined)
            body.sprint_id = sprint_id;
        if (!body.title || !String(body.title).trim()) {
            return fail(new Error("title boş olamaz (backend 400 döner)."));
        }
        const updated = await api.put(`/task/${task_id}`, body);
        return ok({ message: "✅ Task güncellendi", task: shapeTask(updated ?? body) });
    }
    catch (e) {
        return fail(e);
    }
});
server.tool("delete_task", "Bir task'ı siler.", { task_id: z.string() }, async ({ task_id }) => {
    try {
        await api.delete(`/task/${task_id}`);
        return ok({ message: "🗑️ Task silindi", task_id });
    }
    catch (e) {
        return fail(e);
    }
});
// =========================================================================
// YORUMLAR
// =========================================================================
server.tool("add_comment", "Bir task'a (veya başka bir varlığa) yorum ekler. Durum değiştirmeden sadece yorum bırakmak için.", {
    entity_id: z.string().describe("Yorum bırakılacak varlığın UUID'si (genelde task id)"),
    comment_text: z.string().describe("Yorum metni"),
    entity_type: z
        .string()
        .optional()
        .describe("Varlık tipi. Varsayılan: task"),
}, async ({ entity_id, comment_text, entity_type }) => {
    try {
        const created = await api.post("/comment", {
            entity_type: entity_type ?? "task",
            entity_id,
            comment_text,
        });
        return ok({ message: "💬 Yorum eklendi", comment: created });
    }
    catch (e) {
        return fail(e);
    }
});
server.tool("list_comments", "Bir task'ın (varlığın) yorumlarını listeler.", {
    entity_id: z.string().describe("Task UUID"),
    entity_type: z.string().optional().describe("Varsayılan: task"),
}, async ({ entity_id, entity_type }) => {
    try {
        const t = entity_type ?? "task";
        return ok(await api.get(`/comment/entity/${entity_id}?entityType=${encodeURIComponent(t)}`));
    }
    catch (e) {
        return fail(e);
    }
});
// =========================================================================
// ÜYELER / ATAMA
// =========================================================================
server.tool("list_project_members", "Bir projenin üyelerini listeler (task atamak için user_id bulmak amacıyla).", { project_id: z.string() }, async ({ project_id }) => {
    try {
        return ok(await api.get(`/project_member/project/${project_id}`));
    }
    catch (e) {
        return fail(e);
    }
});
server.tool("assign_task", "Bir task'a bir kullanıcı atar (task_assignee). Atama ayrı tabloda tutulur.", { task_id: z.string(), user_id: z.string() }, async ({ task_id, user_id }) => {
    try {
        const created = await api.post("/task_assignee", { task_id, user_id });
        return ok({ message: "✅ Task atandı", assignment: created });
    }
    catch (e) {
        return fail(e);
    }
});
// =========================================================================
// Başlat
// =========================================================================
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    // stdio modunda stdout JSON-RPC için ayrılmıştır; loglar stderr'e.
    process.stderr.write("DutyHub MCP server çalışıyor (stdio).\n");
}
main().catch((err) => {
    process.stderr.write(`Fatal: ${err?.stack || err}\n`);
    process.exit(1);
});
