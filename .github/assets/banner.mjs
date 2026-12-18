// Writes the README hero banners: banner-light.svg and banner-dark.svg (same art, two palettes).
// Self-contained SVG with SMIL animation only: no scripts, no external fonts or images, no foreignObject, so it
// renders as an <img> on github.com. Run: node .github/assets/banner.mjs
// Static renderers show the finished frame: every animated attribute's base value is its final state.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const palettes = {
  light: {
    bg: "#FFFFFF", grid: "#0B0B10", gridOpacity: 0.07, ink: "#0B0B10", muted: "#6B6B78", line: "#D6D6DE",
    card: "#FFFFFF", cardBorder: "#E3E3EA", bar: "#EDEDF2", accent: "#5227FF", accentSoft: "#7C6BFF", live: "#16A34A",
    glowOpacity: 0.1, mark: "#FFFFFF",
  },
  dark: {
    bg: "#09090B", grid: "#FFFFFF", gridOpacity: 0.06, ink: "#FAFAFA", muted: "#A1A1AA", line: "#2E2E36",
    card: "#111114", cardBorder: "#27272F", bar: "#1E1E25", accent: "#8B7BFF", accentSoft: "#B3A8FF", live: "#22C55E",
    glowOpacity: 0.16, mark: "#09090B",
  },
};

const sans = "ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif";
const mono = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";

// Three ways in (left), one edge (middle), one live site (right).
const sources = [
  { y: 128, label: "AI agent · MCP" },
  { y: 200, label: "CLI" },
  { y: 272, label: "REST API" },
];
const hub = { x: 870, y: 200 };
const flow = (y) => `M780 ${y} C 826 ${y}, 820 ${hub.y}, ${hub.x - 30} ${hub.y}`;

function packets(c) {
  const out = [];
  sources.forEach((s, i) => {
    for (let k = 0; k < 2; k++) {
      const begin = (i * 0.9 + k * 1.35 + 0.6).toFixed(2);
      out.push(`
    <rect width="9" height="11" rx="2" fill="${c.accent}" x="-4.5" y="-5.5" opacity="0">
      <animateMotion dur="2.7s" begin="${begin}s" repeatCount="indefinite" keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.4 0 0.2 1"><mpath href="#flow${i}"/></animateMotion>
      <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.15;0.8;1" dur="2.7s" begin="${begin}s" repeatCount="indefinite"/>
    </rect>`);
    }
  });
  for (let k = 0; k < 3; k++) {
    const begin = (1.1 + k * 0.9).toFixed(2);
    out.push(`
    <circle r="3.5" fill="${c.accentSoft}" opacity="0">
      <animateMotion dur="0.9s" begin="${begin}s" repeatCount="indefinite" path="M${hub.x + 30} ${hub.y} L 968 ${hub.y}"/>
      <animate attributeName="opacity" values="0;1;0" dur="0.9s" begin="${begin}s" repeatCount="indefinite"/>
    </circle>`);
  }
  return out.join("");
}

// Skeleton lines of the published page: they fill in as files arrive, hold, then loop.
function pageLines(c) {
  const rows = [
    { y: 178, w: 150, h: 14, fill: c.ink, o: 0.85 },
    { y: 204, w: 192, h: 8, fill: c.bar, o: 1 },
    { y: 220, w: 168, h: 8, fill: c.bar, o: 1 },
    { y: 236, w: 182, h: 8, fill: c.bar, o: 1 },
  ];
  return rows
    .map((r, i) => {
      const t = 0.08 + i * 0.06;
      return `
    <rect x="1000" y="${r.y}" width="${r.w}" height="${r.h}" rx="${r.h / 2}" fill="${r.fill}" fill-opacity="${r.o}">
      <animate attributeName="width" values="0;0;${r.w};${r.w}" keyTimes="0;${t.toFixed(2)};${(t + 0.14).toFixed(2)};1" dur="5.4s" repeatCount="indefinite"/>
    </rect>`;
    })
    .join("");
}

function svg(theme) {
  const c = palettes[theme];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="400" viewBox="0 0 1280 400" role="img" aria-labelledby="t d">
  <title id="t">AgenticPages</title>
  <desc id="d">Open-source agentic hosting on Cloudflare. Agents, the CLI and the API publish files to the edge, which serves them as a live site.</desc>
  <defs>
    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
      <path d="M32 0H0V32" fill="none" stroke="${c.grid}" stroke-opacity="${c.gridOpacity}" stroke-width="1"/>
      <animateTransform attributeName="patternTransform" type="translate" from="0 0" to="32 32" dur="14s" repeatCount="indefinite"/>
    </pattern>
    <radialGradient id="fade" cx="50%" cy="50%" r="62%">
      <stop offset="0" stop-color="#fff"/>
      <stop offset="0.7" stop-color="#fff" stop-opacity="0.55"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <mask id="gridMask"><rect width="1280" height="400" fill="url(#fade)"/></mask>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="${c.accent}" stop-opacity="${c.glowOpacity * 2.2}"/>
      <stop offset="1" stop-color="${c.accent}" stop-opacity="0"/>
    </radialGradient>
${sources.map((s, i) => `    <path id="flow${i}" d="${flow(s.y)}"/>`).join("\n")}
  </defs>

  <rect width="1280" height="400" fill="${c.bg}"/>
  <rect width="1280" height="400" fill="url(#grid)" mask="url(#gridMask)"/>
  <ellipse cx="${hub.x}" cy="${hub.y}" rx="260" ry="170" fill="url(#glow)"/>

  <!-- Logo and wordmark: revealed once. -->
  <g>
    <animate attributeName="opacity" values="0;1" dur="0.8s" begin="0s" fill="freeze"/>
    <animateTransform attributeName="transform" type="translate" values="0 10;0 0" dur="0.8s" begin="0s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.22 1 0.36 1"/>
    <rect x="96" y="126" width="60" height="60" rx="16" fill="${c.ink}"/>
    <path d="M114 144h16l8 8v18a2 2 0 0 1-2 2h-22a2 2 0 0 1-2-2v-24a2 2 0 0 1 2-2z" fill="none" stroke="${c.mark}" stroke-width="2.6" stroke-linejoin="round"/>
    <path d="M118 158h12M118 165h8" stroke="${c.mark}" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M142 133l2.2 4.8 4.8 2.2-4.8 2.2-2.2 4.8-2.2-4.8-4.8-2.2 4.8-2.2z" fill="${c.accentSoft}">
      <animateTransform attributeName="transform" type="rotate" values="0 142 140;90 142 140" dur="0.9s" begin="0.4s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.22 1 0.36 1"/>
    </path>
    <text x="176" y="172" font-family="${sans}" font-size="46" font-weight="650" letter-spacing="-1.2" fill="${c.ink}">AgenticPages</text>
  </g>
  <g>
    <animate attributeName="opacity" values="0;0;1" keyTimes="0;0.45;1" dur="1.3s" fill="freeze"/>
    <text x="98" y="234" font-family="${sans}" font-size="21" fill="${c.muted}">Open-source agentic hosting on Cloudflare.</text>
    <text x="98" y="264" font-family="${sans}" font-size="21" fill="${c.muted}">Publish a site from any agent, CLI or API.</text>
    <rect x="97" y="292" width="226" height="38" rx="19" fill="${c.card}" stroke="${c.cardBorder}"/>
    <circle cx="119" cy="311" r="4.5" fill="${c.live}">
      <animate attributeName="fill-opacity" values="1;0.35;1" dur="2s" repeatCount="indefinite"/>
    </circle>
    <text x="133" y="316.5" font-family="${mono}" font-size="15" fill="${c.ink}">agenticpages.dev</text>
  </g>

  <!-- Flow: agent, CLI and API send files to the edge, which serves the live site. -->
  <g>
    <animate attributeName="opacity" values="0;0;1" keyTimes="0;0.5;1" dur="1.4s" fill="freeze"/>
${sources
  .map(
    (s, i) => `    <use href="#flow${i}" fill="none" stroke="${c.line}" stroke-width="1.5"/>
    <rect x="636" y="${s.y - 19}" width="144" height="38" rx="10" fill="${c.card}" stroke="${c.cardBorder}"/>
    <text x="708" y="${s.y + 5}" text-anchor="middle" font-family="${mono}" font-size="14" fill="${c.ink}">${s.label}</text>`,
  )
  .join("\n")}
    <path d="M${hub.x + 30} ${hub.y} L 968 ${hub.y}" stroke="${c.line}" stroke-width="1.5"/>
    <circle cx="${hub.x}" cy="${hub.y}" r="30" fill="none" stroke="${c.accent}" stroke-opacity="0.5">
      <animate attributeName="r" values="30;46" dur="2.7s" repeatCount="indefinite"/>
      <animate attributeName="stroke-opacity" values="0.5;0" dur="2.7s" repeatCount="indefinite"/>
    </circle>
    <circle cx="${hub.x}" cy="${hub.y}" r="30" fill="${c.card}" stroke="${c.accent}" stroke-width="1.6"/>
    <path d="M${hub.x - 4} ${hub.y - 13} l-8 15 h10 l-3 11 l13 -17 h-10 l4 -9z" fill="${c.accent}"/>
    <text x="${hub.x}" y="${hub.y + 52}" text-anchor="middle" font-family="${mono}" font-size="12" fill="${c.muted}">edge</text>

    <rect x="968" y="112" width="232" height="176" rx="14" fill="${c.card}" stroke="${c.cardBorder}"/>
    <path d="M968 146 H1200" stroke="${c.cardBorder}"/>
    <circle cx="986" cy="129" r="4" fill="${c.line}"/>
    <circle cx="999" cy="129" r="4" fill="${c.line}"/>
    <circle cx="1012" cy="129" r="4" fill="${c.line}"/>
    <text x="1026" y="133" font-family="${mono}" font-size="10.5" fill="${c.muted}">my-site.agenticpages.dev</text>${pageLines(c)}
    <rect x="1000" y="256" width="50" height="20" rx="10" fill="${c.live}" fill-opacity="0.14"/>
    <circle cx="1012" cy="266" r="3.5" fill="${c.live}">
      <animate attributeName="fill-opacity" values="1;0.3;1" dur="1.6s" repeatCount="indefinite"/>
    </circle>
    <text x="1020" y="270" font-family="${mono}" font-size="11" fill="${c.live}">live</text>
  </g>
  <g>${packets(c)}
  </g>
</svg>
`;
}

for (const theme of Object.keys(palettes)) {
  writeFileSync(join(import.meta.dirname, `banner-${theme}.svg`), svg(theme));
}
