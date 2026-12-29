// Bun's jsdom test environment exposes its JSDOM instance as a global.
declare const jsdom: {
  reconfigure(settings: { url?: string; windowTop?: Window }): void;
};
