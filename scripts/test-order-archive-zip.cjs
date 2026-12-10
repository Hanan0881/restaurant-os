const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const sourcePath = path.resolve(__dirname, "../src/lib/order-archive-zip.ts");
const source = fs.readFileSync(sourcePath, "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
const virtualModule = new Module(sourcePath.replace(/\.ts$/, ".test.cjs"), module);
virtualModule.filename = sourcePath.replace(/\.ts$/, ".test.cjs");
virtualModule.paths = Module._nodeModulePaths(path.dirname(sourcePath));
virtualModule._compile(compiled, virtualModule.filename);
const { createZip, readAndVerifyZip, zipCrc32 } = virtualModule.exports;

assert.equal(zipCrc32(Buffer.from("123456789")), 0xcbf43926);
const sample = {
  orders: [{ id: 21, restaurant_id: "tenant-a", order_number: "ORD-260901-001", status: "Completed" }],
  order_items: [{ id: 31, order_id: 21, restaurant_id: "tenant-a", item_name: "Burger", quantity: 2, unit_price: 100 }],
  payments: [{ order_id: 21, payment_status: "Paid", payment_method: "Cash" }],
  related_records: { restaurant_id: "tenant-a", customers: [4], restaurant_tables: [2], table_sessions: [] },
  manifest: { restaurant_id: "tenant-a", order_count: 1, order_item_count: 1, schema_archive_version: 1 },
};
const zip = createZip(Object.entries(sample).map(([name, data]) => ({ name: `${name}.json`, data: `${JSON.stringify(data)}\n` })));
const verified = readAndVerifyZip(zip);
assert.deepEqual(verified.map((file) => file.name), Object.keys(sample).map((name) => `${name}.json`));
for (const file of verified) assert.deepEqual(JSON.parse(file.data.toString("utf8")), sample[file.name.replace(".json", "")]);

const corrupted = Buffer.from(zip);
corrupted[41] ^= 0x20;
assert.throws(() => readAndVerifyZip(corrupted), /checksum|size|ZIP|entry|invalid literal/i);
assert.throws(() => createZip([{ name: "same.json", data: "one" }, { name: "same.json", data: "two" }]), /Duplicate/);

console.log("Order archive ZIP tests passed: CRC32, JSON round trip, integrity rejection, duplicate-entry rejection.");
