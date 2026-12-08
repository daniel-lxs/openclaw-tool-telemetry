import { readdirSync, writeFileSync } from "node:fs";

const dir = new URL("../src/report/", import.meta.url);
const names = readdirSync(dir)
  .filter((name) => name.endsWith(".ts") && name !== "index.ts")
  .map((name) => name.slice(0, -3))
  .toSorted();
writeFileSync(
  new URL("index.ts", dir),
  [
    "import type { AnyReport } from \"../report-kit.js\";",
    ...names.map((name, i) => `import report${i} from "./${name}.js";`),
    "",
    `export const REPORTS: AnyReport[] = [${names.map((_, i) => `report${i}`).join(", ")}];`,
    "",
  ].join("\n"),
);
