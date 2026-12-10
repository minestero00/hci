import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const read = file => readFile(new URL(`../web/${file}`, import.meta.url), "utf8");
const base = "https://example.test/hci/";

test("the default participant and researcher routes load the revised experiment", async () => {
  assert.match(await read("index.html"), /src="\.\/pilot\/app\.mjs"/);
  assert.match(await read("research.html"), /src="\.\/pilot\/research\.mjs"/);
});

test("previously issued revised links preserve the batch and preview query at the canonical routes", async () => {
  const redirect = await read("pilot/redirect.mjs");
  const batch = "00000000-1234-4000-8000-000000000001";
  for (const [alias, dest, search] of [
    ["pilot.html", "", `?batch=${batch}`],
    ["pilot.html", "", "?condition=hint"],
    ["pilot-research.html", "research.html", ""],
  ]) {
    const canonical = (await read(alias)).match(/rel="canonical" href="([^"]+)"/)[1];
    const current = new URL(alias + search, base);
    const target = new URL(canonical, current);
    let replaced;
    runInNewContext(redirect, {
      URL,
      document: { querySelector: () => ({ href: target.href }) },
      location: { search: current.search, hash: current.hash, replace: href => { replaced = href; } },
    });
    assert.equal(replaced, base + dest + search);
  }
});
