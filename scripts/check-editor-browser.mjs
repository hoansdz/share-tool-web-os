// Offline browser regression for the native Editor. Bundle the real components,
// mount them in a clean Chromium context and fulfill all requests in memory.
import { build } from "vite";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.WEBOS_PLAYWRIGHT_MODULE || "playwright");
const entry = resolve("scripts/virtual-editor.tsx");
const bundle = await build({
  configFile:false, logLevel:"error", publicDir:false,
  resolve:{alias:{"@":resolve("src")}},
  define:{"process.env.NODE_ENV":JSON.stringify("production")},
  plugins:[{
    name:"editor-test",
    resolveId(id) {
      if (id === entry) return id;
      if (id === "@/runtime/shell/app-host-manager") return "virtual:launcher";
    },
    load(id) {
      if (id === "virtual:launcher") return 'export function openApp(){throw new Error("Unexpected app launch")}';
      if (id === entry) return `
        import React from 'react';
        import {createRoot} from 'react-dom/client';
        import {EditorApp} from '@/apps/native/editor';
        import {osFs} from '@/lib/os-fs';
        import '@/app/globals.css';
        async function start() {
          await osFs.setUserScope("browser-test");
          await osFs.writeText("/home/Documents/test.json",'{"a":1}');
          window.readSaved = path => osFs.readText(path);
          createRoot(document.querySelector("main")).render(<EditorApp instanceId="demo" launchPath="/home/Documents/test.json" />);
        }
        start();
      `;
    },
  }],
  build:{write:false, minify:false, target:"esnext",rollupOptions:{input:entry,output:{codeSplitting:false}}},
});
const files = bundle.output;
const code = files.find(f=>f.type==="chunk" && f.isEntry).code;
const styles = files.filter(f=>f.fileName.endsWith(".css")).map(f=>f.source).join("\n");
const browser = await chromium.launch({headless:true,timeout:20000});
try {
  const page = await browser.newPage({viewport:{width:940,height:640}});
  page.on("pageerror",err=>console.error(err.message));
  page.setDefaultTimeout(8000);
  await page.route("**/*", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({contentType:"text/html",body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><main style="height:100vh"></main><script type="module" src="/editor.js"></script>'});
    if (path === "/editor.js") return route.fulfill({contentType:"application/javascript",body:code});
    if (path === "/style.css") return route.fulfill({contentType:"text/css",body:styles});
    return route.abort();
  });
  await page.goto("https://editor.test/");
  const button = name => page.getByRole("button",{name,exact:true});
  const input = page.getByLabel("Nội dung gốc",{exact:true});
  await input.fill('{"a":22}');
  await button("Bật hoặc tắt chế độ xem định dạng").click();
  assert.equal(await page.getByLabel("Xem định dạng",{exact:true}).inputValue(),'{\n  "a": 22\n}');
  await button("Lưu (Ctrl+S)").click();
  await page.waitForFunction(async()=>await window.readSaved("/home/Documents/test.json")==='{"a":22}');
  await button("Sửa bản gốc").click();
  assert.equal(await input.inputValue(),'{"a":22}');
  await button("Lưu thành...").click();
  const picker = page.getByRole("dialog");
  await picker.getByLabel("Tên tệp").fill("second.json");
  await picker.getByRole("button",{name:"Lưu",exact:true}).click();
  await picker.waitFor({state:"hidden"});
  assert.equal(await page.evaluate(()=>window.readSaved("/home/Documents/second.json")),'{"a":22}');
  await page.setViewportSize({width:390,height:844});
  await button("Mở tệp (Ctrl+O)").click();
  await picker.getByPlaceholder("Tìm trong thư mục").fill("test.json");
  await picker.getByText("test.json",{exact:true}).click();
  await picker.getByRole("button",{name:"Mở",exact:true}).click();
  await picker.waitFor({state:"hidden"});
  assert.equal(await input.inputValue(),'{"a":22}');
  console.log("Editor: format toggle, exact save, Save As and mobile picker passed");
} finally { await browser.close(); }
