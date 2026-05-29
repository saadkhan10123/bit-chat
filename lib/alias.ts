const adjectives = [
  "amber",
  "brisk",
  "carbon",
  "cinder",
  "copper",
  "dusk",
  "ember",
  "embered",
  "feral",
  "glint",
  "hollow",
  "ivy",
  "lumen",
  "moss",
  "noir",
  "opal",
  "quiet",
  "riven",
  "solar",
  "tide",
  "umbra",
  "vivid",
  "wisp",
  "yon",
];

const nouns = [
  "anchor",
  "atlas",
  "cairn",
  "comet",
  "drift",
  "ember",
  "flint",
  "gale",
  "harbor",
  "jolt",
  "keel",
  "loom",
  "meadow",
  "nova",
  "orbit",
  "ridge",
  "sable",
  "spire",
  "torch",
  "vector",
  "vessel",
  "wave",
  "wren",
  "zephyr",
];

function randomInt(max: number): number {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0] % max;
}

export function generateAlias(): string {
  const adjective = adjectives[randomInt(adjectives.length)];
  const noun = nouns[randomInt(nouns.length)];
  const suffix = 100 + randomInt(900);
  return `${adjective}-${noun}-${suffix}`;
}

export function generateUniqueAlias(existing: Set<string>): string {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = generateAlias();
    if (!existing.has(candidate)) {
      return candidate;
    }
  }

  return `${generateAlias()}-${crypto.randomUUID().slice(0, 4)}`;
}
