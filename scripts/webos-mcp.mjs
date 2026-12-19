#!/usr/bin/env node
import { browserCall, browserTools } from "./webos-browser.mjs";
import readline from "node:readline";

const browserEnabled = process.env.WEBOS_BROWSER_TESTS === "1";
const endpoint = process.env.WEBOS_MCP_URL || "http://localhost:3000/api/mcp";

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

function writeReply(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  let parsedId = null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && "id" in parsed) {
      parsedId = parsed.id ?? null;
    }
  } catch {
    writeReply({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }

  if (browserEnabled && parsedId !== null && parsed?.method === "tools/call" &&
      browserTools.some(tool => tool.name === parsed.params?.name)) {
    try {
      const result = await browserCall(parsed.params.name, parsed.params.arguments, endpoint);
      writeReply({jsonrpc:"2.0",id:parsedId,result});
    } catch (e) {
      writeReply({jsonrpc:"2.0",id:parsedId,error:{code:-32602,message:String(e)}});
    }
    return;
  }
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.WEBOS_MCP_TOKEN || ""}`,
      },
      redirect: "error",
      body: trimmed,
    });
    if (res.status === 202 || res.status === 204) return;
    if (!res.ok) {
      if (parsedId !== null) writeReply({ jsonrpc: "2.0", id: parsedId, error: {
        code: -32000, message: `HTTP ${res.status}. Check WEBOS_MCP_TOKEN and server limits.`,
      } });
      return;
    }
    const text = await res.text();
    if (text.trim()) {
      const reply = JSON.parse(text);
      if (browserEnabled && parsed?.method === "tools/list" && Array.isArray(reply.result?.tools))
        reply.result.tools.push(...browserTools);
      writeReply(reply);
    }
  } catch (error) {
    if (parsedId !== null) {
      writeReply({
        jsonrpc: "2.0",
        id: parsedId,
        error: {
          code: -32000,
          message: `Không kết nối được tới ${endpoint}. Hãy khởi chạy WebOS trước (npm run dev hoặc npm start). Chi tiết: ${error instanceof Error ? error.message : String(error)}`,
        },
      });
    }
  }
});
