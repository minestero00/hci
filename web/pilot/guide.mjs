import { TOOL_POLICY } from "./content.mjs";

const incoming = new URLSearchParams(location.search);
const destination = new URL("./", location.href);
const batch = incoming.get("batch");
const condition = incoming.get("condition");
if (incoming.has("batch")) destination.searchParams.set("batch", batch);
else if (["hint", "solution"].includes(condition)) destination.searchParams.set("condition", condition);
document.getElementById("return-to-pilot").href = destination.href;

const policy = document.getElementById("tool-policy-rules");
for (const rule of TOOL_POLICY) {
  const item = document.createElement("li");
  item.textContent = rule;
  policy.append(item);
}
