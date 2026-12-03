import { Resvg } from "@resvg/resvg-js";
import { readFile, writeFile } from "node:fs/promises";
const source = await readFile(new URL("../public/manish-icon.svg", import.meta.url));
for (const size of [192, 512]) {
  const image = new Resvg(source, { fitTo: { mode: "width", value: size } }).render().asPng();
  await writeFile(new URL(`../public/manish-icon-${size}.png`, import.meta.url), image);
}
console.log("Generated Manish Invoices icons (192 and 512 px).");
