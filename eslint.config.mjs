// The rules live in tools/lint, whose own node_modules holds the TypeScript 6
// that typescript-eslint needs (it does not run on this project's TypeScript 7).
// ESLint resolves file patterns from this file, so they stay repo-relative.
export { default } from "./tools/lint/eslint.config.mjs";
