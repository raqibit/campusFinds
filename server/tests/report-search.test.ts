import assert from "node:assert/strict";
import test from "node:test";
import { interpretReportSearch, reportPageTotal } from "../src/services/report-search.js";

test("combines natural-language item terms with an exact campus landmark", () => {
  const result = interpretReportSearch("Black wallet near KDL", true);
  assert.equal(result.place?.id, "kdl");
  assert.equal(result.text, "black wallet purse");
  const calculator = interpretReportSearch("Calcuator lost at Faculty of Education", true);
  assert.equal(calculator.place?.id, "education");
  assert.equal(calculator.text, "calculator");
  assert.equal(calculator.type, "lost");
  assert.equal(interpretReportSearch("Blue bag around Independence Hall", true).place?.id, "indy");
});

test("preserves explicit filters, quoted text and terms outside supported aliases", () => {
  assert.equal(interpretReportSearch("wallet near KDL", true, "Indy").place?.id, "indy");
  assert.equal(interpretReportSearch('"Black backpack"', true).text, '"Black backpack"');
  assert.equal(interpretReportSearch("KDL", false).place, undefined);
  assert.equal(interpretReportSearch("Wallet near Teaching Lab 4", true).place, undefined);
});

test("a type alone or with a landmark does not also require the word in the item text", () => {
  assert.equal(interpretReportSearch("found", true).text, "");
  const result = interpretReportSearch("Lost near KDL", true);
  assert.equal(result.type, "lost");
  assert.equal(result.place?.id, "kdl");
  assert.equal(result.text, "");
});

test("partial pages avoid a count query and empty out-of-range pages keep the true total", async () => {
  const unexpected = async () => assert.fail("redundant count");
  assert.equal(await reportPageTotal(1, 18, 0, unexpected), 0);
  assert.equal(await reportPageTotal(1, 18, 7, unexpected), 7);
  assert.equal(await reportPageTotal(2, 18, 4, unexpected), 22);
  assert.equal(await reportPageTotal(1, 18, 18, async () => 22), 22);
  assert.equal(await reportPageTotal(3, 18, 0, async () => 22), 22);
});
