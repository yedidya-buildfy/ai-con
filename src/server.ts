import { z } from "zod";
import * as fs from "node:fs/promises";
import * as path from "node:path";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

// ===== Config =====
const ICONIFY_BASE = process.env.ICONIFY_BASE ?? "https://api.iconify.design";
const AICON_DIR = process.env.AICON_DIR ?? "AI-Con";

// ===== Helpers =====
function toPascalCase(input: string): string {
  return input
    .split(/[\s-_]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("");
}

function parseId(id: string): { prefix: string; name: string } {
  const parts = id.split(":");
  if (parts.length !== 2) {
    throw new Error("Invalid icon id. Expected '<prefix>:<name>' like 'mdi:home'.");
  }
  return { prefix: parts[0], name: parts[1] };
}

async function ensureDir(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}

function buildIconUrl(id: string, opts?: { color?: string; width?: string; height?: string }) {
  const { prefix, name } = parseId(id);
  const params = new URLSearchParams();
  if (opts?.color) params.set("color", opts.color);
  if (opts?.width) params.set("width", opts.width);
  if (opts?.height) params.set("height", opts.height);
  const query = params.toString();
  return {
    url: `${ICONIFY_BASE}/${prefix}/${name}.svg${query ? "?" + query : ""}`,
    prefix,
    name,
  };
}

function makeFilename(prefix: string, name: string): string {
  const pascal = toPascalCase(name);
  const pre = toPascalCase(prefix);
  return `${pre}${pascal}.svg`;
}

// ===== Server =====
const server = new McpServer({
  name: "ai-con-mcp",
  version: "1.0.1",
});

// --- search_icons ---
server.registerTool(
  "search_icons",
  {
    title: "Search Iconify",
    description: "Search Iconify for icons. Returns icon IDs such as 'mdi:home'.",
    inputSchema: {
      query: z.string().min(1).describe("Search query"),
      limit: z.number().int().min(1).max(200).optional().describe("Max results (default 24)"),
      prefix: z.string().optional().describe("Optional icon set prefix, e.g. 'mdi', 'tabler', 'lucide'"),
    },
  },
  async ({ query, limit = 24, prefix }: { query: string; limit?: number; prefix?: string }) => {
    const params = new URLSearchParams({ query, limit: String(limit) });
    if (prefix) params.set("prefix", prefix);
    const res = await fetch(`${ICONIFY_BASE}/search?${params.toString()}`);
    if (!res.ok) throw new Error(`Iconify search failed: ${res.status} ${res.statusText}`);
    const data = await res.json();
    return { content: [{ type: "text", text: JSON.stringify(data) }] };
  }
);

// --- save_icon ---
server.registerTool(
  "save_icon",
  {
    title: "Save Icon SVG",
    description: "Fetch an Iconify SVG by id (e.g., 'mdi:home') and save it under the AI-Con/ folder.",
    inputSchema: {
      id: z.string().regex(/^[a-z0-9-]+:[a-z0-9-]+$/i).describe("Icon ID, e.g. 'mdi:home'"),
      color: z.string().optional().describe("Optional color like '%23000000' (URL-encoded hex)"),
      width: z.string().optional().describe("Optional width like '24'"),
      height: z.string().optional().describe("Optional height like '24'"),
      forceOverwrite: z.boolean().optional().describe("Overwrite existing file if true"),
    },
  },
  async ({
    id, color, width, height, forceOverwrite,
  }: {
    id: string; color?: string; width?: string; height?: string; forceOverwrite?: boolean;
  }) => {
    const { url, prefix, name } = buildIconUrl(id, { color, width, height });
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Iconify SVG fetch failed: ${res.status} ${res.statusText}`);
    const svg = await res.text();

    await ensureDir(AICON_DIR);
    const filename = makeFilename(prefix, name);
    const outPath = path.join(AICON_DIR, filename);

    try {
      if (!forceOverwrite) {
        await fs.access(outPath);
        return {
          content: [
            { type: "text", text: `EXISTS: ${outPath}` },
          ],
        };
      }
    } catch { /* file doesn't exist, continue */ }

    await fs.writeFile(outPath, svg, "utf-8");
    return {
      content: [
        { type: "text", text: `SAVED: ${outPath}\nSOURCE: ${url}` },
      ],
    };
  }
);

// ===== Start (stdio transport) =====
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Keep process alive; MCP client manages lifecycle via stdio
}

main().catch((err) => {
  console.error("Server error:", err);
  process.exit(1);
});