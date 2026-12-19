// Writes the README header art: banner-light.svg and banner-dark.svg (same art, two palettes) and the badges.
// Self-contained SVG: CSS animation only, no scripts, external fonts or images, so it renders as an <img> on github.com.
// Motion runs only when the reader allows it (prefers-reduced-motion); static renderers show the finished frame.
// Run: node .github/assets/banner.mjs
import { writeFileSync } from "node:fs";
import { join } from "node:path";

// The traced logo (see docs/brand.md in the main repo): mark viewBox 24 28 770 770, wordmark viewBox 36 38 1234 185.
import { MARK_PATH, WORDMARK_PATH } from "../../src/brand-paths.ts";

const palettes = {
  light: {
    bg: "#F6FAFD", mesh: "#9CC3DD", meshOpacity: 0.42, ink: "#0E1833", tag: "#18305C",
    line: "#9CCFE3", packet: "#0B8FC0", card: "#F6FAFD", cardLine: "#9CCFE3", icon: "#0B8FC0",
    tile: "#0E1833", tileInk: "#FFFFFF", ring: "#0B8FC0", live: "#05875F", text: "#18305C",
  },
  dark: {
    bg: "#0A1226", mesh: "#2A4570", meshOpacity: 0.5, ink: "#FFFFFF", tag: "#E8F1FF",
    line: "#2D5C7C", packet: "#4CC6F2", card: "#0A1226", cardLine: "#2D5C7C", icon: "#4CC6F2",
    tile: "#FFFFFF", tileInk: "#0E1833", ring: "#4CC6F2", live: "#34D399", text: "#C9D8F0",
  },
};

const W = 1120;
const H = 330;
const mono = "ui-monospace,SFMono-Regular,Menlo,monospace";

// Three ways in (agent over MCP, CLI, REST API), one publish step in the middle, three live sites out.
const rows = [65, 165, 265];
const hub = { x: 785, y: 165 };
const DUR = 3.6;

const flowPath = (yIn, yOut) =>
  `M610 ${yIn} H648 Q670 ${yIn} 699 ${(yIn + hub.y) / 2} T754 ${hub.y} H818 Q846 ${hub.y} 875 ${(hub.y + yOut) / 2} T932 ${yOut} H983`;

// Small icons for the three inputs, drawn in a 48 x 44 card whose top-left is (x, y).
const inputIcons = [
  // Agent: a four-point sparkle.
  (x, y, c) => `<path d="M${x + 24} ${y + 10}l3.2 8.6 8.6 3.4-8.6 3.4-3.2 8.6-3.2-8.6-8.6-3.4 8.6-3.4z" fill="${c.icon}"/>`,
  // CLI: a prompt.
  (x, y, c) => `<path d="M${x + 16} ${y + 16}l7 6-7 6m11 0h8" stroke="${c.icon}" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
  // API: braces.
  (x, y, c) =>
    `<path d="M${x + 19} ${y + 12}c-4 0-5 2-5 5v2c0 2-1 3-3 3 2 0 3 1 3 3v2c0 3 1 5 5 5M${x + 29} ${y + 12}c4 0 5 2 5 5v2c0 2 1 3 3 3-2 0-3 1-3 3v2c0 3-1 5-5 5" stroke="${c.icon}" stroke-width="3" fill="none" stroke-linecap="round"/>`,
];

function flows(c) {
  return rows
    .map((y, i) => {
      const yOut = rows[(i + 1) % 3];
      const d = flowPath(y, yOut);
      const delay = (-(i * DUR) / 3).toFixed(2);
      return `
  <path d="${d}" stroke="${c.line}" stroke-width="3" fill="none"/>
  <path class="packet" d="${d}" pathLength="100" stroke="${c.packet}" stroke-width="7" stroke-linecap="round" stroke-dasharray="4 96" fill="none" style="animation-delay:${delay}s"/>`;
    })
    .join("");
}

function inputs(c) {
  return rows
    .map((y, i) => `
  <rect x="562" y="${y - 22}" width="48" height="44" rx="12" fill="${c.card}" stroke="${c.cardLine}" stroke-width="2"/>
  ${inputIcons[i](562, y - 22, c)}`)
    .join("");
}

// Live sites: a small browser window with a live dot that lights up as each publish lands.
function sites(c) {
  return rows
    .map((y, i) => {
      // The packet that reaches this row started on the row above it.
      const delay = (-(((i + 2) % 3) * DUR) / 3).toFixed(2);
      const x = 983;
      return `
  <g>
    <rect x="${x}" y="${y - 26}" width="92" height="52" rx="12" fill="${c.card}" stroke="${c.cardLine}" stroke-width="2"/>
    <path d="M${x} ${y - 12}H${x + 92}" stroke="${c.cardLine}" stroke-width="2"/>
    <circle cx="${x + 11}" cy="${y - 19}" r="2.6" fill="${c.cardLine}"/><circle cx="${x + 20}" cy="${y - 19}" r="2.6" fill="${c.cardLine}"/><circle cx="${x + 29}" cy="${y - 19}" r="2.6" fill="${c.cardLine}"/>
    <circle class="live" cx="${x + 15}" cy="${y + 6}" r="5" fill="${c.live}" style="animation-delay:${delay}s"/>
    <path d="M${x + 28} ${y + 1}h46m-46 11h30" stroke="${c.text}" opacity=".6" stroke-width="4" stroke-linecap="round"/>
  </g>`;
    })
    .join("");
}

// The publish step: a dark tile with two stacked pages (as in the mark), circled by an orbit with a travelling node.
function hubArt(c) {
  const { x, y } = hub;
  return `
  <circle cx="${x}" cy="${y}" r="77" fill="${c.bg}" stroke="${c.ring}" stroke-width="2" opacity=".3"/>
  <g class="orbit"><circle cx="${x}" cy="${y}" r="77" fill="none" stroke="${c.ring}" stroke-width="2" stroke-dasharray="2 10" opacity=".55"/><circle cx="${x}" cy="${y - 77}" r="7" fill="${c.bg}" stroke="${c.ring}" stroke-width="3"/></g>
  <path d="M${x - 34} ${y - 46}H${x + 34}L${x + 46} ${y - 34}V${y + 46}H${x - 34}L${x - 46} ${y + 34}V${y - 46}Z" fill="${c.tile}"/>
  <g class="stack">
    <rect x="${x - 17}" y="${y - 30}" width="40" height="32" rx="5" fill="none" stroke="${c.tileInk}" stroke-width="4" opacity=".55"/>
  </g>
  <rect x="${x - 25}" y="${y - 20}" width="44" height="44" rx="6" fill="${c.tile}" stroke="${c.tileInk}" stroke-width="4"/>
  <path d="M${x - 25} ${y - 7}H${x + 19}" stroke="${c.tileInk}" stroke-width="4"/>
  <circle cx="${x - 17}" cy="${y - 13.5}" r="2.2" fill="${c.tileInk}"/><circle cx="${x - 10}" cy="${y - 13.5}" r="2.2" fill="${c.tileInk}"/><circle cx="${x - 3}" cy="${y - 13.5}" r="2.2" fill="${c.tileInk}"/>
  <path d="M${x - 16} ${y + 3}h26m-26 10h17" stroke="${c.tileInk}" stroke-width="4" stroke-linecap="round"/>`;
}

function svg(theme) {
  const c = palettes[theme];
  // Mark 124 units tall at (52, 66); wordmark 46 units tall beside it.
  const wordH = 46;
  const wordW = Math.round((1234 / 185) * wordH);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-labelledby="title desc">
<title id="title">AgenticPages</title><desc id="desc">Agents, the CLI and the API publish files through AgenticPages, which turns each publish into a live site.</desc>
<defs>
 <pattern id="mesh" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" stroke="${c.mesh}" stroke-width="1.2" fill="none"/></pattern>
 <linearGradient id="wash"><stop stop-color="${c.bg}"/><stop offset="1" stop-color="${c.bg}" stop-opacity=".15"/></linearGradient>
 <clipPath id="frame"><path d="M40 0H${W}V${H - 40}L${W - 40} ${H}H0V40Z"/></clipPath>
</defs>
<style>
@keyframes flow{to{stroke-dashoffset:-100}}
@keyframes slide{to{transform:translate(32px,32px)}}
@keyframes rise{from{transform:translateY(10px);opacity:0}to{transform:translateY(0);opacity:1}}
@keyframes fade{from{opacity:0}to{opacity:1}}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes lift{0%,60%,100%{transform:translate(0,0)}75%,90%{transform:translate(5px,-5px)}}
@keyframes live{0%{opacity:1}45%,100%{opacity:.35}}
.orbit{transform-origin:${hub.x}px ${hub.y}px}
@media (prefers-reduced-motion:no-preference){
.mesh{animation:slide 12s linear infinite}
.mark{animation:rise .7s cubic-bezier(.22,1,.36,1) both}
.word{animation:rise .7s .15s cubic-bezier(.22,1,.36,1) both}
.tag{animation:fade .6s .45s ease-out both}
.packet{animation:flow ${DUR}s linear infinite}
.orbit{animation:spin 14s linear infinite}
.stack{animation:lift ${(DUR / 3).toFixed(2)}s ease-in-out infinite}
.live{animation:live ${DUR}s linear infinite}
}
</style>
<g clip-path="url(#frame)">
<rect width="${W}" height="${H}" fill="${c.bg}"/><rect class="mesh" x="-64" y="-64" width="${W + 96}" height="${H + 96}" fill="url(#mesh)" opacity="${c.meshOpacity}"/><rect width="${W}" height="${H}" fill="url(#wash)"/>
<g class="mark"><svg x="52" y="66" width="124" height="124" viewBox="24 28 770 770"><path fill="${c.ink}" fill-rule="evenodd" d="${MARK_PATH}"/></svg></g>
<g class="word"><svg x="194" y="${128 - wordH / 2 + 4}" width="${wordW}" height="${wordH}" viewBox="36 38 1234 185"><path fill="${c.ink}" fill-rule="evenodd" d="${WORDMARK_PATH}"/></svg></g>
<text class="tag" x="58" y="250" font-family="${mono}" font-size="22" letter-spacing="3" fill="${c.tag}">PUBLISH / VERSION / SHARE</text>
${flows(c)}
${inputs(c)}
${sites(c)}
${hubArt(c)}
</g>
</svg>
`;
}

// Badges: kept in the repo, no badge service.
function badge(label, dot) {
  const w = Math.round(label.length * 8.6 + 44);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="30" viewBox="0 0 ${w} 30" role="img" aria-label="${label}"><rect width="${w}" height="30" rx="8" fill="#0E1833"/><circle cx="16" cy="15" r="4" fill="${dot}"/><text x="30" y="20" fill="#FFFFFF" font-family="${mono}" font-size="14">${label}</text></svg>\n`;
}

const out = (name, content) => writeFileSync(join(import.meta.dirname, name), content);
for (const theme of Object.keys(palettes)) out(`banner-${theme}.svg`, svg(theme));
out("badge-license.svg", badge("MIT", "#4CC6F2"));
out("badge-typescript.svg", badge("TypeScript", "#4CC6F2"));
out("badge-parity.svg", badge("API · CLI parity", "#34D399"));
out("badge-cloudflare.svg", badge("Cloudflare Workers", "#F6821F"));
