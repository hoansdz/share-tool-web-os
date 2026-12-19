import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const sourcePath = resolve(process.cwd(), "src/runtime/api/autolang-os-api.ts");
const source = readFileSync(sourcePath, "utf8");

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
      match[2].matchAll(/static fun ((?!__)\w+\([^)]*\): [\w<>?\[\]]+)/g),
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
  const output = JSON.stringify({ generatedFrom: "src/runtime/api/autolang-os-api.ts", dtos, services }, null, 2);
  console.log(output);
  process.exit(0);
}

const lines = [
  "# Autolang SDK API Reference (Tự động sinh)",
  "",
  "Nguồn: `src/runtime/api/autolang-os-api.ts`",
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
