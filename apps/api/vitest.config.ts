import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Os testes de integração compartilham um banco: rodam em série.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
  },
});
