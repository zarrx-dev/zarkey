export function licenceCollector(extensionDir: string): {
  plugin: {
    name: string;
    generateBundle(
      options: unknown,
      bundle: Record<string, { type: string; modules?: object }>,
    ): void;
  };
  write(outDir: string): void;
};
