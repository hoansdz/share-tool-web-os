import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const sdkDir = "src/runtime/worker/engine/autolang/sdk";
// These two modules keep their Autolang source next to the scheduler runtime.
const schedulerSources = [
  "src/runtime/autolang/scheduler/sdk/client/os-scheduler.ts",
  "src/runtime/autolang/scheduler/sdk/shared/os-cloud.ts",
];
const source = [
  ...readdirSync(resolve(process.cwd(), sdkDir)).filter((name) => name.endsWith(".ts")).map((name) => `${sdkDir}/${name}`),
  ...schedulerSources,
].map((path) => readFileSync(resolve(process.cwd(), path), "utf8").replaceAll("\r\n", "\n")).join("\n");

function extractDtos(text) {
  const dtos = [];
  for (const match of text.matchAll(/^class (\w+)\(val (.*)\)/gm)) {
    dtos.push({ name: match[1], fields: match[2].replaceAll("val ", "") });
  }
  return dtos;
}

function extractServices(text) {
  const services = [];
  for (const match of text.matchAll(/^class (Os\w*) \{([^]*?)^\}/gm)) {
    const methods = Array.from(
      match[2].matchAll(/static fun ((?!__)\w+(?:<\w+>)?\([^)]*\): [\w<>?\[\]]+)/g),
      ([, signature]) => signature.replace(/\s+/g, " ").replace("( ", "(").replace(" )", ")"),
    );
    services.push({ name: match[1], methods });
  }
  return services;
}

const dtos = extractDtos(source);
const services = extractServices(source);
const args = process.argv.slice(2);

if (args.includes("--json")) {
  const output = JSON.stringify({ generatedFrom: sdkDir, dtos, services }, null, 2);
  console.log(output);
  process.exit(0);
}

const lines = [
  "# Autolang SDK API Reference (Tự động sinh)",
  "",
  `Nguồn: \`${sdkDir}\``,
  "",
  "## DTO",
  "",
  "| Lớp | Trường |",
  "| --- | --- |",
  ...dtos.map((dto) => `| \`${dto.name}\` | \`${dto.fields}\` |`),
  "",
  "## Dịch vụ tĩnh (`Os*`)",
  "",
  "| Lớp | Phương thức |",
  "| --- | --- |",
  ...services.map((svc) => `| \`${svc.name}\` | ${svc.methods.map((m) => `\`${m}\``).join(", ")} |`),
  "",
];

const markdown = lines.join("\n");
const writeIdx = args.indexOf("--write");
if (writeIdx >= 0 && args[writeIdx + 1]) {
  const target = resolve(process.cwd(), args[writeIdx + 1]);
  writeFileSync(target, markdown, "utf8");
  console.log(`Đã xuất ${services.length} lớp dịch vụ và ${dtos.length} DTO vào ${target}`);
} else {
  console.log(markdown);
}
