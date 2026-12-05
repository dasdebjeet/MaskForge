export type YoloeTokenizerConfig = {
  schemaVersion: number;
  contextLength: number;
  startTokenId: number;
  endTokenId: number;
  vocabulary: Record<string, number>;
  merges: [string, string][];
};

const encoder = new TextEncoder();
const tokenPattern = /<\\|startoftext\\|>|<\\|endoftext\\|>|'s|'t|'re|'ve|'m|'ll|'d|[\\p{L}]+|[\\p{N}]|[^\\s\\p{L}\\p{N}]+/giu;

function makeByteEncoder(): Map<number, string> {
  const bytes = [
    ...Array.from({ length: 94 }, (_, index) => index + 33),
    ...Array.from({ length: 12 }, (_, index) => index + 161),
    ...Array.from({ length: 98 }, (_, index) => index + 174),
  ];
  const codePoints = [...bytes];
  let extra = 0;
  for (let byte = 0; byte < 256; byte += 1) {
    if (!bytes.includes(byte)) {
      bytes.push(byte);
      codePoints.push(256 + extra);
      extra += 1;
    }
  }
  return new Map(bytes.map((byte, index) => [byte, String.fromCodePoint(codePoints[index])]));
}

const byteEncoder = makeByteEncoder();

function decodeBasicEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\\d+|amp|lt|gt|quot|apos);/giu, (match, entity: string) => {
    const normalized = entity.toLowerCase();
    if (normalized === "amp") return "&";
    if (normalized === "lt") return "<";
    if (normalized === "gt") return ">";
    if (normalized === "quot") return '"';
    if (normalized === "apos") return "'";
    const numeric = normalized.startsWith("#x")
      ? Number.parseInt(normalized.slice(2), 16)
      : Number.parseInt(normalized.slice(1), 10);
    return Number.isFinite(numeric) && numeric > 0 && numeric <= 0x10ffff
      ? String.fromCodePoint(numeric)
      : match;
  });
}

function cleanPrompt(value: string): string {
  let cleaned = value.normalize("NFC");
  cleaned = decodeBasicEntities(decodeBasicEntities(cleaned));
  return cleaned.replace(/\\s+/gu, " ").trim().toLowerCase();
}

function getPairs(word: string[]): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (let index = 0; index < word.length - 1; index += 1) {
    pairs.push([word[index], word[index + 1]]);
  }
  return pairs;
}

function encodeToken(
  token: string,
  vocabulary: Record<string, number>,
  mergeRanks: Map<string, number>,
  cache: Map<string, number[]>,
): number[] {
  const cached = cache.get(token);
  if (cached) return cached;
  const symbols = Array.from(token);
  if (!symbols.length) return [];
  symbols[symbols.length - 1] += "</w>";
  let word = symbols;
  while (word.length > 1) {
    let selected: [string, string] | null = null;
    let selectedRank = Number.POSITIVE_INFINITY;
    for (const pair of getPairs(word)) {
      const rank = mergeRanks.get(pair.join("\\u0000"));
      if (rank !== undefined && rank < selectedRank) {
        selected = pair;
        selectedRank = rank;
      }
    }
    if (!selected) break;
    const merged: string[] = [];
    let index = 0;
    while (index < word.length) {
      if (word[index] === selected[0] && word[index + 1] === selected[1]) {
        merged.push(selected[0] + selected[1]);
        index += 2;
      } else {
        merged.push(word[index]);
        index += 1;
      }
    }
    word = merged;
  }
  const ids = word.map(piece => {
    const id = vocabulary[piece];
    if (id === undefined) throw new Error("The YOLOE tokenizer vocabulary is incomplete.");
    return id;
  });
  cache.set(token, ids);
  return ids;
}

export function tokenizeYoloePrompts(
  prompts: string[],
  config: YoloeTokenizerConfig,
): BigInt64Array {
  if (config.schemaVersion !== 1 || config.contextLength !== 77
    || !config.vocabulary || !Array.isArray(config.merges)) {
    throw new Error("The downloaded YOLOE tokenizer assets are invalid or unsupported.");
  }
  if (!prompts.length || prompts.length > 80) {
    throw new Error("Enter between 1 and 80 text prompts.");
  }

  const mergeRanks = new Map(config.merges.map((pair, index) => [pair.join("\\u0000"), index]));
  const cache = new Map<string, number[]>();
  const contextLength = config.contextLength;
  const tokens = new BigInt64Array(prompts.length * contextLength);

  prompts.forEach((prompt, promptIndex) => {
    const cleaned = cleanPrompt(prompt);
    if (!cleaned) throw new Error("Prompt names cannot be empty.");
    const encoded: number[] = [config.startTokenId];
    for (const match of cleaned.matchAll(tokenPattern)) {
      const token = match[0];
      if (token === "<|startoftext|>") encoded.push(config.startTokenId);
      else if (token === "<|endoftext|>") encoded.push(config.endTokenId);
      else {
        const bytes = encoder.encode(token);
        const byteText = Array.from(bytes, byte => byteEncoder.get(byte) ?? "").join("");
        encoded.push(...encodeToken(byteText, config.vocabulary, mergeRanks, cache));
      }
    }
    encoded.push(config.endTokenId);
    if (encoded.length > contextLength) {
      encoded.length = contextLength;
      encoded[contextLength - 1] = config.endTokenId;
    }
    const offset = promptIndex * contextLength;
    for (let index = 0; index < encoded.length; index += 1) tokens[offset + index] = BigInt(encoded[index]);
  });

  return tokens;
}
