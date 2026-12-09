const incoming = new URLSearchParams(location.search);
const destination = new URL("./pilot.html", location.href);
const batch = incoming.get("batch");
const condition = incoming.get("condition");
if (incoming.has("batch")) destination.searchParams.set("batch", batch);
else if (["hint", "solution"].includes(condition)) destination.searchParams.set("condition", condition);
document.getElementById("return-to-pilot").href = destination.href;
