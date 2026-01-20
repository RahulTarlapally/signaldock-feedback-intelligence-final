import { Hono } from "hono";
import type { Env } from "./env";
import { asHttpError } from "./lib/errors";
import { logger } from "./lib/logger";

import { ingestRoutes } from "./routes/ingest";
import { insightsRoutes } from "./routes/insights";
import { adminRoutes } from "./routes/admin";

// Import AIEnricher for test endpoint
import { AIEnricher } from "./services/aiEnricher";

export { AnalyzeFeedbackWorkflow } from "./workflows/analyzeFeedback";

const app = new Hono<{ Bindings: Env }>();

app.onError((err, c) => {
  const e = asHttpError(err);
  logger.error("request_error", { code: e.code, msg: e.message });
  return c.json({ ok: false, code: e.code, message: e.message }, e.status);
});

// Simple embedded dashboard
app.get("/", (c) => {
  return c.html(`<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>SignalDock - Feedback Intelligence</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f5f5f5; color: #333; line-height: 1.6; padding: 20px; }
        .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 30px; padding-bottom: 20px; border-bottom: 2px solid #ddd; }
        .brand { font-size: 28px; font-weight: bold; color: #0070f3; }
        .subtitle { color: #666; margin-top: 5px; }
        .pill { background: #0070f3; color: white; padding: 8px 16px; border-radius: 20px; font-size: 14px; }
        .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 20px; }
        .card { background: white; border-radius: 10px; padding: 20px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
        .card.full { grid-column: 1 / -1; }
        h2 { margin-bottom: 15px; color: #0070f3; }
        .mono { font-family: 'Courier New', monospace; background: #f8f8f8; padding: 10px; border-radius: 5px; white-space: pre-wrap; }
        .controls { display: flex; gap: 10px; margin-bottom: 15px; }
        input, button { padding: 8px 12px; border: 1px solid #ddd; border-radius: 5px; }
        button { background: #0070f3; color: white; border: none; cursor: pointer; }
        button:hover { background: #005cc5; }
        .list { min-height: 100px; }
        .row { border: 1px solid #eee; padding: 15px; margin-bottom: 10px; border-radius: 5px; }
        .row-title { font-weight: bold; margin-bottom: 5px; }
        .row-summary { color: #666; margin: 10px 0; }
        .tag { background: #e0e0e0; padding: 3px 8px; border-radius: 3px; margin-right: 5px; font-size: 12px; }
        .hint { color: #888; font-size: 14px; margin-bottom: 10px; }
        .api-test { margin-top: 30px; padding: 20px; background: #e8f4ff; border-radius: 10px; }
    </style>
</head>
<body>
    <header class="header">
        <div>
            <div class="brand">SignalDock</div>
            <div class="subtitle">Feedback intelligence hub (prototype)</div>
        </div>
        <div class="pill">Cloudflare Workers + D1 + Workflows + AI</div>
    </header>

    <main class="grid">
        <section class="card">
            <h2>Summary</h2>
            <div id="summary" class="mono">Loading…</div>
        </section>

        <section class="card">
            <h2>Top Themes (7d)</h2>
            <div id="themes" class="mono">Loading…</div>
        </section>

        <section class="card full">
            <h2>Urgent Queue</h2>
            <div class="controls">
                <label>
                    Days:
                    <input id="days" type="number" value="7" min="1" max="90" />
                </label>
                <button id="refresh">Refresh</button>
            </div>
            <div id="urgent" class="list">Loading…</div>
        </section>

        <section class="card full">
            <h2>Admin (Demo)</h2>
            <p class="hint">
                Trigger AI analysis workflow. Send header <span class="mono">x-admin-token</span>.
            </p>
            <div class="controls">
                <input id="adminToken" placeholder="Admin token (x-admin-token)" />
                <button id="runWorkflow">Run Workflow</button>
                <span id="adminStatus" class="mono"></span>
            </div>
        </section>
    </main>

    <div class="api-test">
        <h2>API Test Endpoints</h2>
        <p>Test the AI analysis functionality:</p>
        <div class="controls">
            <button onclick="testAI()">Test Workers AI</button>
            <button onclick="testHealth()">Test Health Check</button>
            <button onclick="testSummary()">Test Summary API</button>
        </div>
        <div id="testResult" class="mono" style="margin-top: 15px; min-height: 100px;">Test results will appear here...</div>
    </div>

    <script>
        async function getJson(url, opts) {
            const res = await fetch(url, opts);
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.message || \`Request failed: \${res.status}\`);
            return data;
        }

        function escapeHtml(s) {
            return String(s || "")
                .replaceAll("&", "&amp;")
                .replaceAll("<", "&lt;")
                .replaceAll(">", "&gt;");
        }

        function renderSummary(payload) {
            const d = payload.data;
            const t = d.totals;
            const s = (d.sentiment || [])
                .map((x) => \`\${x.sentiment}: \${x.count}\`)
                .join(" | ");
            return \`
Total: \${t.total}
New: \${t.new_count}
Processed: \${t.processed_count}

Sentiment: \${s || "n/a"}
\`;
        }

        function renderThemes(payload) {
            const top = payload.data.top_themes || [];
            if (!top.length) return "No themes yet. Run the workflow.";
            return top.map((t) => \`\${t.theme} — \${t.count}\`).join("\\n");
        }

        function renderUrgent(payload) {
            const items = payload.data || [];
            if (!items.length) return '<div class="empty">No urgent feedback found. Ingest some feedback first.</div>';

            return items
                .map((x) => {
                    const title = escapeHtml(x.title || "(no title)");
                    const summary = escapeHtml(x.summary || "");
                    const url = x.url ? \`<a href="\${escapeHtml(x.url)}" target="_blank" rel="noreferrer">link</a>\` : "";
                    return \`
        <div class="row">
            <div class="row-top">
                <div class="row-title">\${title}</div>
                <div class="row-meta">
                    <span class="tag">src:\${escapeHtml(x.source)}</span>
                    <span class="tag">theme:\${escapeHtml(x.theme)}</span>
                    <span class="tag">sent:\${escapeHtml(x.sentiment)}</span>
                    <span class="tag">urg:\${escapeHtml(x.urgency)}</span>
                    \${url}
                </div>
            </div>
            <div class="row-summary">\${summary}</div>
            <div class="row-time">\${escapeHtml(x.extracted_at)}</div>
        </div>\`;
                })
                .join("");
        }

        async function refresh() {
            const days = document.getElementById("days").value || "7";

            try {
                const summary = await getJson(\`/api/insights/summary?days=\${encodeURIComponent(days)}\`);
                document.getElementById("summary").textContent = renderSummary(summary);
                document.getElementById("themes").textContent = renderThemes(summary);

                const urgent = await getJson(\`/api/insights/urgent?limit=20\`);
                document.getElementById("urgent").innerHTML = renderUrgent(urgent);
            } catch (error) {
                console.error('Error:', error);
                document.getElementById("summary").textContent = \`Error loading data: \${error.message}\`;
            }
        }

        async function runWorkflow() {
            const token = document.getElementById("adminToken").value || "";
            const el = document.getElementById("adminStatus");
            el.textContent = "Triggering…";

            try {
                const r = await getJson(\`/api/admin/run-workflow?batch=25&theme_days=14\`, {
                    method: "POST",
                    headers: { "x-admin-token": token }
                });
                el.textContent = \`Started: \${r.workflow_instance_id}\`;
            } catch (e) {
                el.textContent = \`Error: \${e.message}\`;
            }
        }

        // Test functions
        async function testAI() {
            const resultEl = document.getElementById("testResult");
            resultEl.textContent = "Testing Workers AI...";
            
            try {
                const response = await fetch("/api/test-ai", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        text: "The API is too slow when loading large datasets. Please add pagination and caching."
                    })
                });
                const data = await response.json();
                resultEl.textContent = JSON.stringify(data, null, 2);
            } catch (error) {
                resultEl.textContent = \`Error: \${error.message}\`;
            }
        }

        async function testHealth() {
            const resultEl = document.getElementById("testResult");
            resultEl.textContent = "Testing health endpoint...";
            
            try {
                const response = await fetch("/health");
                const data = await response.json();
                resultEl.textContent = JSON.stringify(data, null, 2);
            } catch (error) {
                resultEl.textContent = \`Error: \${error.message}\`;
            }
        }

        async function testSummary() {
            const resultEl = document.getElementById("testResult");
            resultEl.textContent = "Testing summary API...";
            
            try {
                const response = await fetch("/api/insights/summary?days=7");
                const data = await response.json();
                resultEl.textContent = JSON.stringify(data, null, 2);
            } catch (error) {
                resultEl.textContent = \`Error: \${error.message}\`;
            }
        }

        document.addEventListener('DOMContentLoaded', () => {
            document.getElementById("refresh").addEventListener("click", () => refresh());
            document.getElementById("runWorkflow").addEventListener("click", () => runWorkflow());
            refresh();
        });
    </script>
</body>
</html>`);
});

// AI Test Endpoint - Add this new route
app.post("/api/test-ai", async (c) => {
  try {
    const body = await c.req.json();
    const text = body.text || "Test feedback for AI analysis";
    
    const enricher = new AIEnricher(c.env.AI);
    const result = await enricher.enrich({
      source: "test",
      body: text,
      title: "AI Test Feedback"
    });
    
    logger.info("ai_test_completed", { 
      sentiment: result.sentiment, 
      urgency: result.urgency,
      theme: result.theme 
    });
    
    return c.json({ 
      ok: true, 
      ai_result: result,
      note: "✅ Real Workers AI analysis completed successfully!",
      model_used: result.model,
      input_text: text
    });
  } catch (error) {
    logger.error("ai_test_failed", { error: String(error) });
    return c.json({ 
      ok: false, 
      error: error.message,
      note: "❌ AI test failed. Check: 1) AI binding in wrangler.toml, 2) Workers AI enabled in account, 3) Internet connection" 
    }, 500);
  }
});

app.get("/health", (c) => c.json({ ok: true, env: c.env.ENVIRONMENT, ts: new Date().toISOString() }));

app.route("/", ingestRoutes());
app.route("/", insightsRoutes());
app.route("/", adminRoutes());

export default {
  fetch: app.fetch
};