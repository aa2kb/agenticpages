// Writes the README header art: banner-light.svg and banner-dark.svg (same art, two palettes). The tags come from the house badges.mjs.
// Self-contained SVG: CSS animation only, no scripts, external fonts or images, so it renders as an <img> on github.com.
// Motion runs only when the reader allows it (prefers-reduced-motion); static renderers show the finished frame.
// Run: node .github/assets/banner.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";

// The AgenticPages brand (github.com/aa2kb/brands, agenticpages/): the logo is a rounded box holding a page (header bar and
// content block) and a dot, with the name "agentic pages" set in Geist SemiBold beside it. The name is stored as shapes.
// Only the wordmark path is kept here; the box and the page are drawn from the brand's own geometry (512 x 512 box, 23% corners).
// Viewbox of the wordmark: 0 0 2764 512 together with the box, so the box sits at 0 0 512 512.
const WORDMARK_PATH =
  "M690.2 347.4Q662.5 347.4 645.7 334.7Q628.9 322 628.9 299.2Q628.9 276.5 643.1 263.6Q657.2 250.7 686.3 245.1L744.7 233.6Q744.7 214.7 736.1 205.3Q727.5 195.9 710.7 195.9Q695.5 195.9 686.8 203Q678 210.1 674.7 223.3L631.8 221.3Q637.1 193.3 657.6 178.3Q678 163.3 710.7 163.3Q748.3 163.3 767.6 182.2Q786.9 201.2 786.9 236.5V300.6Q786.9 307.5 789.4 310.1Q791.9 312.8 796.8 312.8H802.5V343.4Q800.5 344.1 796 344.4Q791.6 344.8 786.9 344.8Q776 344.8 767.5 341.3Q758.9 337.8 754.3 329.1Q749.6 320.3 749.6 305.2L753.3 307.8Q750.6 319.4 741.9 328.4Q733.1 337.5 720 342.5Q706.8 347.4 690.2 347.4ZM698.8 316.7Q713 316.7 723.2 311.1Q733.5 305.5 739.1 295.6Q744.7 285.7 744.7 272.2V262.3L699.2 271.5Q685 274.5 678.9 280.3Q672.8 286 672.8 295.3Q672.8 305.5 679.5 311.1Q686.3 316.7 698.8 316.7ZM895.8 396.9Q872.7 396.9 856.2 390.6Q839.7 384.4 829.7 373Q819.6 361.6 815.6 346.8L859.2 343.8Q862.5 353.7 870.6 359.3Q878.7 364.9 895.8 364.9Q915.3 364.9 925.9 356.2Q936.4 347.4 936.4 328.9V306.5Q930.2 319.4 916.3 327.1Q902.4 334.9 885.3 334.9Q863.5 334.9 846.5 324.1Q829.5 313.4 819.9 294.1Q810.4 274.8 810.4 249.4Q810.4 224 819.8 204.7Q829.2 185.4 846 174.3Q862.8 163.3 884.6 163.3Q903.8 163.3 917.6 171.8Q931.5 180.4 937.8 194.6V167.2H979V327.9Q979 350.4 968.6 365.9Q958.2 381.4 939.6 389.2Q920.9 396.9 895.8 396.9ZM895.2 301.9Q914 301.9 925.2 287.8Q936.4 273.8 936.8 249.1Q937.1 232.6 932 220.9Q926.9 209.1 917.5 202.7Q908 196.3 895.2 196.3Q875.7 196.3 865 210.6Q854.3 225 854.3 249.1Q854.3 273.2 865.3 287.5Q876.4 301.9 895.2 301.9ZM1091.5 347.4Q1065.1 347.4 1045.7 336Q1026.2 324.6 1015.6 303.9Q1005.1 283.1 1005.1 255.3Q1005.1 227.6 1015.6 207Q1026.2 186.4 1045.5 174.8Q1064.8 163.3 1090.5 163.3Q1115.6 163.3 1134.6 174.5Q1153.6 185.7 1163.8 206.8Q1174 227.9 1174 257.6V267.2H1049Q1050.3 290.3 1061.7 302Q1073 313.8 1091.9 313.8Q1106 313.8 1115.5 307.3Q1124.9 300.9 1128.5 289.3L1171.7 292Q1164.5 317.7 1143.2 332.6Q1121.9 347.4 1091.5 347.4ZM1049 238.8H1130.5Q1129.2 217.4 1118.3 207Q1107.4 196.6 1090.5 196.6Q1073.7 196.6 1062.7 207.5Q1051.6 218.4 1049 238.8ZM1200.4 343.4V167.2H1238.7L1240.4 216.7L1235.4 214.7Q1238 196.3 1246.3 185Q1254.5 173.8 1266.4 168.5Q1278.3 163.3 1292.5 163.3Q1312 163.3 1325.3 171.8Q1338.7 180.4 1345.6 195.4Q1352.6 210.5 1352.6 230.3V343.4H1310.3V243.8Q1310.3 228.9 1307.3 218.7Q1304.4 208.5 1297.6 203Q1290.8 197.6 1279.6 197.6Q1262.8 197.6 1252.7 209.5Q1242.7 221.3 1242.7 243.8V343.4ZM1459.5 343.4Q1433.1 343.4 1420.7 331.2Q1408.3 319 1408.3 293V126H1450.6V289Q1450.6 301.2 1455.8 306Q1461.1 310.8 1472.3 310.8H1497.1V343.4ZM1380.6 199.9V167.2H1497.1V199.9ZM1519.9 343.4V167.2H1562.1V343.4ZM1519.2 143.8V106.2H1563.1V143.8ZM1675.3 347.4Q1648.9 347.4 1629.4 336Q1610 324.6 1599.2 303.9Q1588.5 283.1 1588.5 255.3Q1588.5 227.6 1599.2 207Q1610 186.4 1629.4 174.8Q1648.9 163.3 1675.3 163.3Q1697.7 163.3 1715.2 171.2Q1732.7 179.1 1743.8 193.8Q1754.8 208.5 1757.5 229.6L1713.9 231.9Q1711.3 215.1 1700.9 206.3Q1690.5 197.6 1675.3 197.6Q1654.8 197.6 1643.6 212.9Q1632.4 228.3 1632.4 255.3Q1632.4 282.7 1643.6 297.9Q1654.8 313.1 1675.3 313.1Q1690.8 313.1 1701.2 304.2Q1711.6 295.3 1713.9 276.5L1757.5 278.4Q1754.8 299.6 1743.9 315.1Q1733 330.6 1715.6 339Q1698.1 347.4 1675.3 347.4ZM1848.2 392.9V167.2H1888.8L1889.8 204.8L1885.5 202.9Q1892.1 183.4 1907.1 173.3Q1922.1 163.3 1942.3 163.3Q1967.3 163.3 1984 175.8Q2000.7 188.3 2008.9 209.1Q2017.2 229.9 2017.2 255.3Q2017.2 280.8 2008.8 301.5Q2000.3 322.3 1983.7 334.9Q1967 347.4 1941.9 347.4Q1928.7 347.4 1917.4 342.8Q1906 338.2 1897.9 329.6Q1889.8 321 1886.5 309.5L1890.5 306.2V392.9ZM1932 313.1Q1951.2 313.1 1962.2 297.7Q1973.3 282.4 1973.3 255.3Q1973.3 228.3 1962.2 212.9Q1951.2 197.6 1932 197.6Q1919.2 197.6 1909.9 204Q1900.7 210.5 1895.6 223.3Q1890.5 236.2 1890.5 255.3Q1890.5 274.5 1895.4 287.4Q1900.4 300.2 1909.8 306.7Q1919.2 313.1 1932 313.1ZM2094.4 347.4Q2066.7 347.4 2049.8 334.7Q2033 322 2033 299.2Q2033 276.5 2047.2 263.6Q2061.4 250.7 2090.4 245.1L2148.8 233.6Q2148.8 214.7 2140.3 205.3Q2131.7 195.9 2114.9 195.9Q2099.7 195.9 2090.9 203Q2082.2 210.1 2078.9 223.3L2036 221.3Q2041.3 193.3 2061.7 178.3Q2082.2 163.3 2114.9 163.3Q2152.5 163.3 2171.8 182.2Q2191.1 201.2 2191.1 236.5V300.6Q2191.1 307.5 2193.6 310.1Q2196 312.8 2201 312.8H2206.6V343.4Q2204.6 344.1 2200.2 344.4Q2195.7 344.8 2191.1 344.8Q2180.2 344.8 2171.6 341.3Q2163 337.8 2158.4 329.1Q2153.8 320.3 2153.8 305.2L2157.4 307.8Q2154.8 319.4 2146 328.4Q2137.3 337.5 2124.1 342.5Q2110.9 347.4 2094.4 347.4ZM2103 316.7Q2117.2 316.7 2127.4 311.1Q2137.6 305.5 2143.2 295.6Q2148.8 285.7 2148.8 272.2V262.3L2103.3 271.5Q2089.1 274.5 2083 280.3Q2076.9 286 2076.9 295.3Q2076.9 305.5 2083.7 311.1Q2090.4 316.7 2103 316.7ZM2300 396.9Q2276.9 396.9 2260.4 390.6Q2243.9 384.4 2233.8 373Q2223.8 361.6 2219.8 346.8L2263.4 343.8Q2266.7 353.7 2274.7 359.3Q2282.8 364.9 2300 364.9Q2319.5 364.9 2330 356.2Q2340.6 347.4 2340.6 328.9V306.5Q2334.3 319.4 2320.4 327.1Q2306.6 334.9 2289.4 334.9Q2267.6 334.9 2250.7 324.1Q2233.7 313.4 2224.1 294.1Q2214.5 274.8 2214.5 249.4Q2214.5 224 2223.9 204.7Q2233.3 185.4 2250.2 174.3Q2267 163.3 2288.8 163.3Q2307.9 163.3 2321.8 171.8Q2335.6 180.4 2341.9 194.6V167.2H2383.1V327.9Q2383.1 350.4 2372.8 365.9Q2362.4 381.4 2343.7 389.2Q2325.1 396.9 2300 396.9ZM2299.3 301.9Q2318.1 301.9 2329.4 287.8Q2340.6 273.8 2340.9 249.1Q2341.2 232.6 2336.1 220.9Q2331 209.1 2321.6 202.7Q2312.2 196.3 2299.3 196.3Q2279.9 196.3 2269.1 210.6Q2258.4 225 2258.4 249.1Q2258.4 273.2 2269.5 287.5Q2280.5 301.9 2299.3 301.9ZM2495.7 347.4Q2469.3 347.4 2449.8 336Q2430.3 324.6 2419.8 303.9Q2409.2 283.1 2409.2 255.3Q2409.2 227.6 2419.8 207Q2430.3 186.4 2449.6 174.8Q2468.9 163.3 2494.7 163.3Q2519.8 163.3 2538.7 174.5Q2557.7 185.7 2567.9 206.8Q2578.2 227.9 2578.2 257.6V267.2H2453.1Q2454.4 290.3 2465.8 302Q2477.2 313.8 2496 313.8Q2510.2 313.8 2519.6 307.3Q2529 300.9 2532.6 289.3L2575.9 292Q2568.6 317.7 2547.3 332.6Q2526 347.4 2495.7 347.4ZM2453.1 238.8H2534.6Q2533.3 217.4 2522.4 207Q2511.5 196.6 2494.7 196.6Q2477.9 196.6 2466.8 207.5Q2455.7 218.4 2453.1 238.8ZM2676.2 347.4Q2649.5 347.4 2631.8 339.8Q2614.1 332.2 2604.9 318.7Q2595.7 305.2 2594.3 288L2637.6 286Q2639.9 299.9 2648.8 307.5Q2657.7 315.1 2676.5 315.1Q2691.4 315.1 2699.1 310.3Q2706.9 305.5 2706.9 295.3Q2706.9 289.3 2704.1 285.4Q2701.3 281.4 2693.2 278.4Q2685.1 275.5 2669.6 272.5Q2642.9 267.9 2627.7 261.1Q2612.5 254.3 2606.4 244.1Q2600.3 233.9 2600.3 218.7Q2600.3 194 2619.3 178.6Q2638.2 163.3 2674.9 163.3Q2700.3 163.3 2716.6 171.4Q2732.9 179.4 2741.4 192.8Q2749.8 206.2 2751.1 222.7L2708.2 224.6Q2707.9 216.4 2704.2 209.8Q2700.6 203.2 2693.3 199.4Q2686.1 195.6 2674.2 195.6Q2659.4 195.6 2651.6 201.5Q2643.8 207.5 2643.8 217.4Q2643.8 224.3 2647 228.9Q2650.1 233.6 2657.7 236.4Q2665.3 239.2 2678.5 241.5Q2705.6 245.4 2721.4 252.4Q2737.2 259.3 2744 269.7Q2750.8 280.1 2750.8 294.6Q2750.8 320 2730.5 333.7Q2710.2 347.4 2676.2 347.4Z";

// Brand colors: dark #0E1833, accent #FF5C35, white #FFFFFF. The name never takes the accent.
// Light theme uses the "color" logo (dark box, white page, accent dot). Dark theme uses "white-dot" (white box, dark page, accent dot).
const palettes = {
  light: {
    bg: "#FFFFFF",
    mesh: "#0E1833",
    meshOpacity: 0.07,
    ink: "#0E1833",
    tag: "#0E1833",
    line: "#D3D9E6",
    packet: "#FF5C35",
    card: "#FFFFFF",
    cardLine: "#C3CBDD",
    icon: "#0E1833",
    box: "#0E1833",
    boxInk: "#FFFFFF",
    dot: "#FF5C35",
    ring: "#0E1833",
    live: "#FF5C35",
    text: "#0E1833",
  },
  dark: {
    bg: "#0E1833",
    mesh: "#FFFFFF",
    meshOpacity: 0.07,
    ink: "#FFFFFF",
    tag: "#FFFFFF",
    line: "#2A3963",
    packet: "#FF5C35",
    card: "#0E1833",
    cardLine: "#3A4A78",
    icon: "#FFFFFF",
    box: "#FFFFFF",
    boxInk: "#0E1833",
    dot: "#FF5C35",
    ring: "#FFFFFF",
    live: "#FF5C35",
    text: "#C9D2E8",
  },
};

type Palette = (typeof palettes)["light"];
type Icon = (x: number, y: number, c: Palette) => string;

const WIDTH = 1120;
const HEIGHT = 330;
const mono = "ui-monospace,SFMono-Regular,Menlo,monospace";

// Three ways in (agent over MCP, CLI, REST API), one publish step in the middle, three live sites out.
const rowLayout = { agent: 65, cli: 165, api: 265 };
const rows = Object.values(rowLayout);
const braces = { left: 19, right: 29 };
const input = { left: 562, halfHeight: 22 };
const browser = {
  width: 92,
  halfHeight: 26,
  first: 11,
  second: 20,
  third: 29,
  controls: 19,
  dot: 15,
  text: 28,
};
const orbitRadius = 77;
const brand = { width: 2764, height: 512, radius: 116 };
const corner = 40;
const meshBleed = 96;
const hub = { x: 785, y: 165 };
const DUR = 3.6;

const flowPath = (yIn: number, yOut: number): string =>
  `M610 ${yIn} H648 Q670 ${yIn} 699 ${(yIn + hub.y) / 2} T754 ${hub.y} H818 Q846 ${hub.y} 875 ${(hub.y + yOut) / 2} T932 ${yOut} H983`;

// Small icons for the three inputs, drawn in a 48 x 44 card whose top-left is (x, y).
const inputIcons: Icon[] = [
  // Agent: a four-point sparkle.
  (x, y, c) =>
    `<path d="M${x + 24} ${y + 10}l3.2 8.6 8.6 3.4-8.6 3.4-3.2 8.6-3.2-8.6-8.6-3.4 8.6-3.4z" fill="${c.icon}"/>`,
  // CLI: a prompt.
  (x, y, c) =>
    `<path d="M${x + 16} ${y + 16}l7 6-7 6m11 0h8" stroke="${c.icon}" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
  // API: braces.
  (x, y, c) =>
    `<path d="M${x + braces.left} ${y + 12}c-4 0-5 2-5 5v2c0 2-1 3-3 3 2 0 3 1 3 3v2c0 3 1 5 5 5M${x + braces.right} ${y + 12}c4 0 5 2 5 5v2c0 2 1 3 3 3-2 0-3 1-3 3v2c0 3-1 5-5 5" stroke="${c.icon}" stroke-width="3" fill="none" stroke-linecap="round"/>`,
];

function flows(c: Palette): string {
  return rows
    .map((y, i) => {
      const yOut = rows[(i + 1) % rows.length] ?? y;
      const curve = flowPath(y, yOut);
      const delay = (-(i * DUR) / 3).toFixed(2);
      return `
  <path d="${curve}" stroke="${c.line}" stroke-width="3" fill="none"/>
  <path class="packet" d="${curve}" pathLength="100" stroke="${c.packet}" stroke-width="7" stroke-linecap="round" stroke-dasharray="4 96" fill="none" style="animation-delay:${delay}s"/>`;
    })
    .join("");
}

function inputs(c: Palette): string {
  return rows
    .map(
      (y, i) => `
  <rect x="562" y="${y - input.halfHeight}" width="48" height="44" rx="12" fill="${c.card}" stroke="${c.cardLine}" stroke-width="2"/>
  ${inputIcons[i]?.(input.left, y - input.halfHeight, c)}`,
    )
    .join("");
}

// Live sites: a small browser window with a live dot that lights up as each publish lands.
function sites(c: Palette): string {
  return rows
    .map((y, i) => {
      // The packet that reaches this row started on the row above it.
      const delay = (-(((i + 2) % 3) * DUR) / 3).toFixed(2);
      const x = 983;
      return `
  <g>
    <rect x="${x}" y="${y - browser.halfHeight}" width="92" height="52" rx="12" fill="${c.card}" stroke="${c.cardLine}" stroke-width="2"/>
    <path d="M${x} ${y - 12}H${x + browser.width}" stroke="${c.cardLine}" stroke-width="2"/>
    <circle cx="${x + browser.first}" cy="${y - browser.controls}" r="2.6" fill="${c.cardLine}"/><circle cx="${x + browser.second}" cy="${y - browser.controls}" r="2.6" fill="${c.cardLine}"/><circle cx="${x + browser.third}" cy="${y - browser.controls}" r="2.6" fill="${c.cardLine}"/>
    <circle class="live" cx="${x + browser.dot}" cy="${y + 6}" r="5" fill="${c.live}" style="animation-delay:${delay}s"/>
    <path d="M${x + browser.text} ${y + 1}h46m-46 11h30" stroke="${c.text}" opacity=".6" stroke-width="4" stroke-linecap="round"/>
  </g>`;
    })
    .join("");
}

// The brand box and the page inside it, in the 512 x 512 geometry of the logo files.
const boxArt = (c: Palette, rx: number): string =>
  `<rect width="512" height="512" rx="${rx}" fill="${c.box}"/><g transform="translate(76.8 76.8) scale(0.7)"><g fill="${c.boxInk}"><rect x="56" y="56" width="260" height="114" rx="20"/><rect x="56" y="196" width="400" height="260" rx="20"/><circle class="dot" cx="399" cy="113" r="57" fill="${c.dot}"/></g></g>`;

// The publish step: the brand box (a page and the dot that is the agent), circled by an orbit with a travelling node.
function hubArt(c: Palette): string {
  const { x, y } = hub;
  const ICON_SIZE = 112;
  return `
  <circle cx="${x}" cy="${y}" r="77" fill="${c.bg}" stroke="${c.ring}" stroke-width="2" opacity=".18"/>
  <g class="orbit"><circle cx="${x}" cy="${y}" r="77" fill="none" stroke="${c.ring}" stroke-width="2" stroke-dasharray="2 10" opacity=".4"/><circle cx="${x}" cy="${y - orbitRadius}" r="7" fill="${c.bg}" stroke="${c.dot}" stroke-width="3"/></g>
  <svg x="${x - ICON_SIZE / 2}" y="${y - ICON_SIZE / 2}" width="${ICON_SIZE}" height="${ICON_SIZE}" viewBox="0 0 512 512">${boxArt(c, brand.radius)}</svg>`;
}

function svg(c: Palette): string {
  // Logo: box and name on one line, 88 high.
  const logoH = 88;
  const logoW = Math.round((brand.width / brand.height) * logoH);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" role="img" aria-labelledby="title desc">
<title id="title">AgenticPages</title><desc id="desc">Agents, the CLI and the API publish files through AgenticPages, which turns each publish into a live site.</desc>
<defs>
 <pattern id="mesh" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M32 0H0V32" stroke="${c.mesh}" stroke-width="1.2" fill="none"/></pattern>
 <linearGradient id="wash"><stop stop-color="${c.bg}"/><stop offset="1" stop-color="${c.bg}" stop-opacity=".15"/></linearGradient>
 <clipPath id="frame"><path d="M40 0H${WIDTH}V${HEIGHT - corner}L${WIDTH - corner} ${HEIGHT}H0V40Z"/></clipPath>
</defs>
<style>
@keyframes flow{to{stroke-dashoffset:-100}}
@keyframes slide{to{transform:translate(32px,32px)}}
@keyframes rise{from{transform:translateY(10px);opacity:0}to{transform:translateY(0);opacity:1}}
@keyframes fade{from{opacity:0}to{opacity:1}}
@keyframes spin{to{transform:rotate(360deg)}}
@keyframes pulse{0%,60%,100%{transform:scale(1)}75%,90%{transform:scale(1.22)}}
@keyframes live{0%{opacity:1}45%,100%{opacity:.35}}
.orbit{transform-origin:${hub.x}px ${hub.y}px}
.dot{transform-box:fill-box;transform-origin:center}
@media (prefers-reduced-motion:no-preference){
.mesh{animation:slide 12s linear infinite}
.logo{animation:rise .7s cubic-bezier(.22,1,.36,1) both}
.tag{animation:fade .6s .45s ease-out both}
.packet{animation:flow ${DUR}s linear infinite}
.orbit{animation:spin 14s linear infinite}
.dot{animation:pulse ${(DUR / 3).toFixed(2)}s ease-in-out infinite}
.live{animation:live ${DUR}s linear infinite}
}
</style>
<g clip-path="url(#frame)">
<rect width="${WIDTH}" height="${HEIGHT}" fill="${c.bg}"/><rect class="mesh" x="-64" y="-64" width="${WIDTH + meshBleed}" height="${HEIGHT + meshBleed}" fill="url(#mesh)" opacity="${c.meshOpacity}"/><rect width="${WIDTH}" height="${HEIGHT}" fill="url(#wash)"/>
<g class="logo"><svg x="52" y="84" width="${logoW}" height="${logoH}" viewBox="0 0 2764 512">${boxArt(c, brand.radius)}<path fill="${c.ink}" d="${WORDMARK_PATH}"/></svg></g>
<text class="tag" x="58" y="250" font-family="${mono}" font-size="22" letter-spacing="3" fill="${c.tag}">PUBLISH / VERSION / SHARE</text>
${flows(c)}
${inputs(c)}
${sites(c)}
${hubArt(c)}
</g>
</svg>
`;
}

for (const [theme, palette] of Object.entries(palettes)) {
  writeFileSync(join(import.meta.dirname, `banner-${theme}.svg`), svg(palette));
}
