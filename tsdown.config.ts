import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/cli.ts", "src/mcp.ts"],
  platform: "node",
  target: "node20",
  format: "esm",
  outDir: "dist",
  fixedExtension: false,
  clean: true,
  dts: false,
});
