// Runs rows written by the Android unit tests (RowsTest, SweepTest) through the bridge's own validation.
// Usage: node scripts/bridge/check_rows.js android/app/build/rows-sample.json
//        node scripts/bridge/check_rows.js android/app/build/sweep-rows-sample.json
const L = require("../../bridge/Lib.js");
const fs = require("fs");

const FIX = "Test: Fixture Co (fictional)";
const prospect = new Array(43).fill("");
prospect[0] = FIX; prospect[1] = "Beauty & personal care"; prospect[2] = "Delhi NCR; Bengaluru";
prospect[18] = "Test fixture"; prospect[19] = "Test Rival (fictional)";
prospect[22] = "Fixture Co Sunscreen SPF 50 50g"; prospect[23] = "Fixture Co Face Wash 100ml";
prospect[28] = "Test Rival Sunscreen 50g (fictional)";
const ctx = L.buildContext([prospect],
  [["Delhi NCR", "Delhi", "Tier 1", "110017", "Malviya Nagar / Saket", "Y", "Y", "", "", "", ""],
   ["Bengaluru", "Bengaluru", "Tier 1", "560034", "Koramangala", "Y", "Y", "", "", "", ""]],
  [["Beauty & personal care", "sunscreen", "Generic", "", "Y", "Medium"]], 10);

const rows = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let bad = 0;
rows.forEach(({ tab, row }, i) => {
  const why = L.validateRow(tab, row, ctx);
  if (why.length) { bad++; console.log(`row ${i} (${tab}): ${why.join("; ")}`); }
});
console.log(`${rows.length} rows, ${bad} refused`);
process.exit(bad ? 1 : 0);
