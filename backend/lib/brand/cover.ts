/** Numeric inputs for a reproducible local illustration. No site text in the image URL. */
function seed(text: string) {
  let value = 2166136261;
  for (const character of text) value = Math.imul(value ^ character.codePointAt(0)!, 16777619);
  return value >>> 0;
}

const themes: [RegExp, number][] = [
  [/ocean|marine|sea\b|coast|water|teal|aqua|surf|lagoon|tide|wave/, 179],
  [/forest|green|field|garden|nature|farm|leaf|plant|eco/, 123],
  [/sunset|orange|clay|flame|ember|desert|sand/, 24],
  [/red|fire|cherry|ruby/, 353],
  [/solar|yellow|gold|honey|sunlight/, 45],
  [/purple|lilac|violet|lavender|cosmos/, 266],
  [/pink|peach|rose|blossom|bloom|coral/, 338],
  [/blue|sky|data|cloud|winter|finance|ice/, 216],
];

export function coverRecipe(title: string, description?: string | null) {
  const t = title.trim().toLowerCase();
  const d = description?.trim().toLowerCase() ?? "";
  const key = t + "\n" + d;
  const theme = themes.find(([re]) => re.test(d)) ?? themes.find(([re]) => re.test(t));
  const hue = theme?.[1] ?? [212, 267, 153, 187, 340, 24, 49, 91][seed(t) % 8]!;
  const variant = /wave|tide|sea\b|fluid|river|water|audio|music/.test(key) ? 0
    : /building|architecture|portfolio|urban|product|deck|report|design|city/.test(key) ? 1
    : /flower|bloom|sun|petal|garden|orbit|space|solar/.test(key) ? 2 : seed(d) % 3;
  return { seed: seed(key), hue, variant };
}
