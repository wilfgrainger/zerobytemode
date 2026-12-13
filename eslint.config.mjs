import { defineConfig } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    ignores: [
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      // Vendored verbatim from Liquid Glass UI (MIT); never edited, so not linted.
      "src/components/liquid-glass/**",
    ],
  },
]);

export default eslintConfig;
