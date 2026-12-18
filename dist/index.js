#!/usr/bin/env node
// imageupg-mcp: stdio MCP server for ImageUpg. Talks to /api/v1/enhance with the
// user's API key; the server charges the same tokens as the website.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { z } from "zod";
const ENDPOINT = process.env.IMAGEUPG_API_URL || "https://imageup-backend.vercel.app/api/v1/enhance";
const KEY = process.env.IMAGEUPG_API_KEY || "";
const TIERS = { 2: "fast", 4: "pro", 8: "ultra" };
const MAX_B64 = 3.4 * 1024 * 1024; // backend body limit is 4.5 MB, minus the JSON envelope
const MIME = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
class ApiError extends Error {
}
async function call(body) {
    if (!KEY)
        throw new ApiError("IMAGEUPG_API_KEY is not set. Create a key at https://www.imageupg.com/#api and add it to the server's env.");
    let res;
    try {
        res = await fetch(ENDPOINT, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
            body: JSON.stringify(body),
        });
    }
    catch (err) {
        throw new ApiError(`Could not reach ImageUpg (${err.message}).`);
    }
    const text = await res.text();
    let data = {};
    try {
        data = JSON.parse(text);
    }
    catch { }
    if (!res.ok || data.error) {
        const why = data.detail || data.error || text.slice(0, 200) || `HTTP ${res.status}`;
        if (res.status === 402)
            throw new ApiError(`Out of tokens: ${why} Top up at https://www.imageupg.com/#pricing`);
        if (res.status === 429)
            throw new ApiError(`Rate limited: ${why}`);
        throw new ApiError(`ImageUpg error ${res.status}: ${why}`);
    }
    return data;
}
async function loadImage(input) {
    if (/^https?:\/\//i.test(input)) {
        const res = await fetch(input);
        if (!res.ok)
            throw new ApiError(`Could not download ${input}: HTTP ${res.status}.`);
        const type = (res.headers.get("content-type") || "").split(";")[0];
        if (!type.startsWith("image/"))
            throw new ApiError(`${input} is not an image (content-type ${type || "unknown"}).`);
        const buf = Buffer.from(await res.arrayBuffer());
        const name = basename(new URL(input).pathname).replace(/\.[^.]+$/, "") || "image";
        return { dataUrl: `data:${type};base64,${buf.toString("base64")}`, name, dir: null };
    }
    const path = resolve(input);
    const type = MIME[extname(path).toLowerCase()];
    if (!type)
        throw new ApiError("Use a JPG, PNG or WebP file.");
    const buf = await readFile(path).catch(() => {
        throw new ApiError(`Cannot read ${path}.`);
    });
    return { dataUrl: `data:${type};base64,${buf.toString("base64")}`, name: basename(path, extname(path)), dir: dirname(path) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function poll(id) {
    for (let i = 0; i < 120; i++) {
        await sleep(2500);
        const p = await call({ action: "poll", prediction_id: id });
        if (p.status === "succeeded") {
            if (!p.output)
                throw new ApiError("The render finished without an image.");
            return p.output;
        }
        if (p.status === "failed" || p.status === "canceled")
            throw new ApiError(`Render ${p.status}: ${p.error || "unknown error"}`);
    }
    throw new ApiError("The render took too long.");
}
// Same chain loop as the website (web/lib/upscale.ts): start_chain, then poll and run_stage until done.
async function upscale(image, tier) {
    const content_type = "general";
    let res = await call({ action: "start_chain", tier, image, content_type });
    const nbp_res = res.nbp_res ?? null;
    let stage = typeof res.stage_index === "number" ? res.stage_index : 0;
    let current = res.current_url;
    let triedFallback = false;
    if (res.done && res.final_url)
        return res.final_url;
    for (let iter = 0; iter < 30; iter++) {
        if (res.prediction_id) {
            const prev = current;
            try {
                current = await poll(res.prediction_id);
            }
            catch (err) {
                const recoverable = /gpu memory|max size|fits in gpu|out of memory|cuda|too (large|big)/i.test(err.message);
                if (res.optional || recoverable)
                    current = prev;
                else if (!triedFallback) {
                    triedFallback = true;
                    res = await call({ action: "run_stage", tier, stage_index: stage, current_url: prev, with_faces: false, content_type, nbp_res, force_fallback: true });
                    current = prev;
                    continue;
                }
                else
                    throw err;
            }
        }
        else if (res.skipped && res.next_url) {
            current = res.next_url;
        }
        stage += 1;
        res = await call({ action: "run_stage", tier, stage_index: stage, current_url: current, with_faces: false, content_type, nbp_res });
        if (res.done && res.final_url)
            return res.final_url;
    }
    throw new ApiError("The render took too long.");
}
const fail = (message) => ({ isError: true, content: [{ type: "text", text: message }] });
const server = new McpServer({ name: "imageupg", version: "0.1.0" });
server.registerTool("upscale_image", {
    title: "Upscale image",
    description: "Upscale a photo 2x, 4x or 8x with ImageUpg. Costs tokens from your ImageUpg account: 2x = 3, 4x = 20, 8x = 25. 4x and 8x need a Pro plan. Input up to about 2.5 MB.",
    inputSchema: {
        image: z.string().describe("Local file path (JPG, PNG, WebP) or an https URL of the image."),
        scale: z.union([z.literal(2), z.literal(4), z.literal(8)]).default(2).describe("Upscale factor: 2, 4 or 8."),
        output_path: z.string().optional().describe("Where to save the result. Default: next to a local input, else the current folder."),
    },
}, async ({ image, scale, output_path }) => {
    try {
        const src = await loadImage(image);
        if (src.dataUrl.length > MAX_B64)
            return fail("The image is too large to send (limit about 2.5 MB). Resize or compress it first.");
        const url = await upscale(src.dataUrl, TIERS[scale]);
        const out = await fetch(url);
        if (!out.ok)
            return fail(`Render done, but downloading it failed (HTTP ${out.status}). Result URL: ${url}`);
        const ext = extname(new URL(url).pathname) || ".png";
        const target = resolve(output_path || join(src.dir || process.cwd(), `${src.name}-imageupg-${scale}x${ext}`));
        await writeFile(target, Buffer.from(await out.arrayBuffer()));
        return { content: [{ type: "text", text: `Upscaled ${scale}x. Saved to ${target}\nURL: ${url}` }] };
    }
    catch (err) {
        return fail(err.message);
    }
});
server.registerTool("get_balance", {
    title: "Get token balance",
    description: "Show the ImageUpg plan and token balance for the account that owns the API key.",
    inputSchema: {},
}, async () => {
    try {
        const b = await call({ action: "balance" });
        const text = `Plan: ${b.tier}. Tokens: ${b.total} (plan ${b.plan}, top-up ${b.topup}, bonus ${b.bonus}, purchased ${b.purchased}).`;
        return { content: [{ type: "text", text }] };
    }
    catch (err) {
        return fail(err.message);
    }
});
await server.connect(new StdioServerTransport());
