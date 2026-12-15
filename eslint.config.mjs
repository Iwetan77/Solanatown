import next from "eslint-config-next";

const config = [
  ...next,
  { ignores: [".next/**", "node_modules/**", "fixtures/**", "test-results/**", "playwright-report/**", "next-env.d.ts"] },
];

export default config;
