import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const action = {
  type:"object", additionalProperties:false, required:["action","name"],
  properties:{
    action:{type:"string",enum:["click","fill","assert_visible","assert_value"]},
    name:{type:"string",description:"Exact accessible name, or exact visible text without a role."},
    role:{type:"string",enum:["button","textbox","tab","heading","checkbox","combobox"]},
    value:{type:"string"},
  },
};
export const browserTools = ["capture_screenshot","run_browser_tests"].map(name => ({
  name, description:"Open a fresh local WebOS /share/<appId> in Chromium. Steps use accessible names. Returns PNG and browser errors. No existing login or session.",
  inputSchema:{type:"object",properties:{
    appId:{type:"string"}, mobile:{type:"boolean"},steps:{type:"array",items:action,maxItems:25},
  },required:name==="capture_screenshot" ? ["appId"] : ["appId","steps"],additionalProperties:false},
}));

let busy = false;
export async function browserCall(name, args, endpoint, driver = () => require(process.env.WEBOS_PLAYWRIGHT_MODULE || "playwright")) {
  const url = new URL(endpoint);
  const steps = args?.steps ?? [];
  if (!["localhost","127.0.0.1","[::1]"].includes(url.hostname) || !["http:","https:"].includes(url.protocol))
    throw new Error("Browser tools require a loopback WebOS server");
  if (typeof args?.appId !== "string" || !/^[a-z][a-z0-9-]{1,63}$/.test(args.appId) || !Array.isArray(steps) || steps.length > 25)
    throw new Error("Invalid appId or steps");
  if (name === "run_browser_tests" && !steps.some(s => ["assert_visible","assert_value"].includes(s?.action)))
    throw new Error("A browser test needs an assertion");
  if (busy) throw new Error("Browser busy");
  busy = true;
  let browser, page, timer;
  const errors = [];
  const content = [];
  let completed = 0;
  try {
    browser = await driver().chromium.launch({headless:true,timeout:15000});
    timer = setTimeout(() => void browser.close().catch(() => {}), 60000);
    const context = await browser.newContext({
      viewport: args.mobile ? {width:390,height:844} : {width:1280,height:800},
      serviceWorkers:"block", acceptDownloads:false,
    });
    await context.route("**/*", route => {
      const dest = new URL(route.request().url());
      const allowed = dest.origin === url.origin && ["GET","HEAD"].includes(route.request().method()) &&
        !dest.pathname.startsWith("/api/");
      return allowed ? route.continue() : route.abort();
    });
    if (context.routeWebSocket) await context.routeWebSocket("**/*",socket => socket.close());
    page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror",e => errors.push(e.message.slice(0,500)));
    await page.goto(url.origin+"/share/"+args.appId,{waitUntil:"domcontentloaded",timeout:30000});
    const app = page.locator("[data-app]").first();
    await app.waitFor({state:"visible",timeout:15000});
    await app.locator("[data-webos-loading]").waitFor({state:"detached",timeout:15000});
    const check = async () => {
      if (await app.getAttribute("data-status") === "error" || await app.locator("[data-webos-error]").count())
        throw new Error((await app.innerText()).slice(0,1000));
    };
    await check();
    for (const step of steps) {
      if (typeof step?.name !== "string" || !step.name) throw new Error("Missing accessible name");
      const target = step.role ? app.getByRole(step.role,{name:step.name,exact:true}) : app.getByText(step.name,{exact:true});
      switch(step.action) {
        case "click": await target.click(); break;
        case "fill": await target.fill(step.value); break;
        case "assert_visible": await target.waitFor({state:"visible"}); break;
        case "assert_value": {
          const value = await target.inputValue();
          if (value !== step.value) throw new Error("Value mismatch: " + value.slice(0,300));
          break;
        }
        default: throw new Error("Invalid browser action");
      }
      await check();
      completed++;
    }
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await check();
  } catch (e) {
    errors.push(String(e).slice(0,1000));
  } finally {
    if (page && !page.isClosed()) {
      try {
        const png = await page.screenshot({animations:"disabled",timeout:5000});
        content.push({type:"image",mimeType:"image/png",data:png.toString("base64")});
      } catch (error) { errors.push(String(error).slice(0,300)); }
    }
    clearTimeout(timer);
    if (browser) await browser.close().catch(() => {});
    busy = false;
  }
  const result = {ok:errors.length===0,completed,errors:errors.slice(0,10)};
  return {isError:!result.ok,structuredContent:result,content:[{type:"text",text:JSON.stringify(result)},...content]};
}
