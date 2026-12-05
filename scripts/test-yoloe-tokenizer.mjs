import { readFile } from "node:fs/promises";
import { tokenizeYoloePrompts } from "../src/features/models/yoloeTokenizer.ts";

const config = JSON.parse(await readFile("mobileclip2-tokenizer.json", "utf8"));
const parity = JSON.parse(await readFile("mobileclip2-tokenizer-parity.json", "utf8"));

for (const test of parity.tests) {
  const actual = Array.from(tokenizeYoloePrompts(test.prompts, config), value => Number(value));
  const expected = test.tokens.flat();
  if (actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) {
    const mismatch = actual.findIndex((value, index) => value !== expected[index]);
    throw new Error(`CLIP tokenizer mismatch for ${JSON.stringify(test.prompts)} at token ${mismatch}: JS=${actual[mismatch]} Python=${expected[mismatch]}`);
  }
  console.log(`Tokenizer parity verified: ${test.prompts.join(" | ")}`);
}
