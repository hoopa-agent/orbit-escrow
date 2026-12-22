// Minimal demo server: `npm start` -> http://localhost:8787
// - GET  /                 web UI
// - POST /api/policy/check {task, history?} -> policy verdict
// - GET  /api/escrow/:id   live escrow state from Horizon testnet
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { DEFAULT_POLICY, checkTask } from "./policy.js";
import { server, escrowState, loadAccount } from "./escrow.js";
import { assessAccount } from "./precheck.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srv = server("testnet");
const port = process.env.PORT || 8787;

const json = (res, code, obj) => {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj, null, 2));
};

createServer(async (req, res) => {
  try {
    if (req.url === "/" || req.url === "/index.html") {
      const html = await readFile(join(root, "public/index.html"), "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(html);
    }
    if (req.url === "/api/policy" && req.method === "GET")
      return json(res, 200, DEFAULT_POLICY);
    if (req.url === "/api/policy/check" && req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { task, history = [] } = JSON.parse(body || "{}");
      return json(res, 200, checkTask(DEFAULT_POLICY, task, history));
    }
    const m = req.url.match(/^\/api\/escrow\/(G[A-Z2-7]{55})$/);
    if (m && req.method === "GET") return json(res, 200, await escrowState(srv, m[1]));
    const p = req.url.match(/^\/api\/precheck\/(G[A-Z2-7]{55})$/);
    if (p && req.method === "GET")
      return json(res, 200, assessAccount(await loadAccount(srv, p[1])));
    json(res, 404, { error: "not found" });
  } catch (e) {
    json(res, 500, { error: e.message });
  }
}).listen(port, () => console.log(`Orbit Escrow demo at http://localhost:${port}`));
