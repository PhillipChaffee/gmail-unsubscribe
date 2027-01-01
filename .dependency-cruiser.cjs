// The dependency-graph contract for the server/shared/web layout, checked by
// dependency-cruiser. It is installed in tools/lint, beside the TypeScript 6 it
// parses with: next to TypeScript 7 it skips every .ts file and still passes,
// with 0 modules cruised.

module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment:
        "a module cycle compiles but cannot be reasoned about top-down; break the cycle by extracting the shared shape (the depcruiser equivalent of the python/rust layer contracts)",
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: "no-orphans",
      severity: "error",
      comment:
        "a module nothing imports and that is not an entry point is dead weight the knip dead-file gate and this check both own; dependency-cruiser is the second opinion that also sees dynamic imports",
      from: {
        orphan: true,
        pathNot: ["node_modules", "\\.d\\.ts$"],
      },
      to: {},
    },
    {
      name: "entry-is-leaf",
      severity: "error",
      comment:
        "nothing may import an entry point: server/index.ts and web/main.tsx start the app, they are not layers below the shipped code",
      from: {
        pathNot: ["node_modules"],
      },
      to: {
        path: "^(server/index\\.ts|web/main\\.tsx)$",
      },
    },
  ],
  options: {
    // Counts `import type` too: most modules use shared/types.ts only that way.
    tsPreCompilationDeps: true,
    doNotFollow: {
      path: "node_modules",
    },
  },
};
