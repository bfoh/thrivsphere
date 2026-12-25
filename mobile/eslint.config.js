const { defineConfig } = require("eslint/config");
const expo = require("eslint-config-expo/flat");

module.exports = defineConfig([expo, { ignores: ["android/*", "ios/*", "dist/*"] }, { rules: { "react/no-unescaped-entities": "off" } }]);
