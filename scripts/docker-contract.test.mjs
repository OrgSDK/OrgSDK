import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("Compose defaults to trusted in-container execution without a socket", async () => {
  const compose = await readFile(new URL("compose.yaml", root), "utf8");
  const app = compose.split("  app:\n")[1].split("  job-image:\n")[0];
  assert.match(app, /command: \$\{APP_COMMAND:-start --mode host\}/);
  assert.doesNotMatch(app, /docker.sock|privileged:/);
  assert.match(compose, /profiles: \[runner\]/);
});

test("app image installs the npm artifact and starts its separate trusted executor", async () => {
  const recipe = await readFile(new URL("Dockerfile", root), "utf8");
  assert.match(recipe, /npm run build:npm/);
  assert.match(recipe, /npm pack --ignore-scripts/);
  assert.match(recipe, /npm install --prefix \/opt\/orgsdk --omit=dev/);
  assert.match(
    recipe,
    /ln -s \/opt\/orgsdk\/node_modules\/\.bin\/orgsdk \/usr\/local\/bin\/orgsdk/,
  );
  assert.match(recipe, /USER orgsdk/);
  assert.match(
    recipe,
    /ENTRYPOINT \["\/usr\/bin\/tini", "--", "\/opt\/orgsdk\/node_modules\/\.bin\/orgsdk"\]/,
  );
  assert.match(recipe, /CMD \["start", "--mode", "host"\]/);
  assert.match(recipe, /HEALTHCHECK .*"healthcheck"\]/);
  assert.doesNotMatch(recipe, /bun install|docker.sock|docker-cli/);
});
