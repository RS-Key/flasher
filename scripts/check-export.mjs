// vinext skips a page that it cannot prerender and still exits with code 0.
import { readFileSync } from "node:fs";

for (const page of ["index.html", "preview.html", "docs.html", "404.html"]) {
  const html = readFileSync(new URL(`../dist/client/${page}`, import.meta.url), "utf8");
  if (!html.includes("</html>")) throw new Error(`The exported page ${page} is not complete.`);
}
const contact = ".well-known/security.txt";
const expected = readFileSync(new URL(`../public/${contact}`, import.meta.url));
const exported = readFileSync(new URL(`../dist/client/${contact}`, import.meta.url));
if (!expected.equals(exported)) throw new Error("The exported security.txt differs from the original.");
const headers = readFileSync(new URL("../dist/client/_headers", import.meta.url), "utf8");
const routes = headers.split(/\r?\n(?=\S)/).filter((block) => block.split(/\r?\n/, 1)[0] === `/${contact}`);
const types = routes.flatMap((block) => block.split(/\r?\n/).filter((line) => /^\s+content-type:/i.test(line)));
if (routes.length !== 1 || types.length !== 1 || !/^\s+content-type:\s*text\/plain;\s*charset=utf-8\s*$/i.test(types[0])) {
  throw new Error("The exported security.txt route needs text/plain; charset=utf-8.");
}
console.log("All pages were exported.");
