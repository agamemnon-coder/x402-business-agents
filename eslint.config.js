// Lint (hardening plan item 5): the recommended rules plus typescript-eslint's, with no `any` anywhere in src/.
// Type checking itself is `npm run typecheck` (strict, noUncheckedIndexedAccess).
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  // The relay Worker's source is linted since 2 December (its own dependencies and build output are not source).
  // Purser Security's packages (packages/*) are linted as source; their builds, installs and the scanner's fixture
  // repositories (data it reads, not code of this project) are not.
  { ignores: ["node_modules/", "worker/node_modules/", "notary/node_modules/", "notary/dist/", "worker/.wrangler/", "coverage/", "test-results/", "docs/", "**/*.gen.ts", "packages/*/dist/", "packages/*/node_modules/", "packages/*/test/fixtures/", "appliance/shell/vendor/", "appliance/workstation/dist/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.ts", "test/**/*.ts", "examples/**/*.ts", "worker/src/**/*.ts", "notary/src/**/*.ts", "appliance/**/*.ts", "ops/**/*.ts", "packages/*/src/**/*.ts", "packages/*/test/**/*.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
    },
  },
  // 30 Nov: no `any` in the cloud Worker and the scripts either, said here, not only by the recommended set (0 found).
  { files: ["cloud/**/*.ts", "scripts/**/*.ts"], rules: { "@typescript-eslint/no-explicit-any": "error" } },
);
