const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  use: {
    baseURL: "http://127.0.0.1:50321",
    headless: true
  },
  webServer: {
    command: "python3 -m http.server 50321",
    port: 50321,
    reuseExistingServer: false
  }
});
