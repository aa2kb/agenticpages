/**
 * The small script added to HTML pages when they load inside the app's page viewer.
 * It reports where the reader is (path, title, size) to the viewer, keeps links inside the frame (external links
 * open a new tab), draws comment pins the viewer sends, and lets the reader pick a spot for a new pin.
 * Messages go only to the app origin; messages are accepted only from the parent window on the app origin.
 * See docs/features/team-workspaces.md ("Page viewer").
 */

export const FRAME_SCRIPT_PATH = "/__ap/frame.js";
export const FRAME_TAG = `<script src="${FRAME_SCRIPT_PATH}" defer></script>`;

const pinsScript = `var pins = [], layer = null, picking = false;
function drawPins(){
  if (!document.body) return;
  if (!layer) { layer = document.createElement("div"); layer.setAttribute("data-agenticpages", "pins"); layer.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;z-index:2147483646"; document.body.appendChild(layer); }
  layer.textContent = "";
  var w = root.scrollWidth || 1;
  pins.forEach(function(p){
    var b = document.createElement("button");
    b.type = "button"; b.textContent = String(p.n); b.title = "Comment " + p.n;
    b.style.cssText = "position:absolute;transform:translate(-50%,-100%);min-width:24px;height:24px;padding:0 7px;border-radius:12px 12px 12px 2px;border:2px solid #fff;color:#fff;font:600 12px/18px system-ui,sans-serif;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.3)";
    b.style.background = p.resolved ? "#71717a" : "#4f46e5";
    b.style.left = (Math.max(0, Math.min(1, Number(p.x) || 0)) * w) + "px";
    b.style.top = (Number(p.y) || 0) + "px";
    b.addEventListener("click", function(e){ e.preventDefault(); e.stopPropagation(); post({ type: "ap:pin", id: p.id }); });
    layer.appendChild(b);
  });
}
`;
/** Build the script that connects the page frame to its parent viewer. */
export function frameScript(appOrigin: string): string {
  return `(function(){
if (window.parent === window) return;
var APP = ${JSON.stringify(appOrigin)};
var root = document.documentElement;
function post(m){ try { m.source = "agenticpages"; parent.postMessage(m, APP); } catch (e) {} }
function where(){ return location.pathname + location.search + location.hash; }
${pinsScript}function report(){ post({ type: "ap:location", path: where(), title: document.title, height: root.scrollHeight }); drawPins(); }
addEventListener("message", function(e){
  if (e.origin !== APP || e.source !== parent) return;
  var d = e.data || {};
  if (d.type === "ap:pins") { pins = Array.isArray(d.pins) ? d.pins : []; drawPins(); }
  else if (d.type === "ap:pick") { picking = !!d.on; root.style.cursor = picking ? "crosshair" : ""; }
  else if (d.type === "ap:scroll") { scrollTo({ top: Math.max(0, (Number(d.y) || 0) - 120), behavior: "smooth" }); }
});
document.addEventListener("click", function(e){
  if (picking) {
    e.preventDefault(); e.stopPropagation(); picking = false; root.style.cursor = "";
    post({ type: "ap:picked", x: Math.min(1, Math.max(0, e.pageX / (root.scrollWidth || 1))), y: Math.round(e.pageY), path: location.pathname });
    return;
  }
  var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
  if (!a) return;
  var url; try { url = new URL(a.href, location.href); } catch (_) { return; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return;
  if (url.origin === location.origin) { if (a.target && a.target !== "_self") a.target = "_self"; }
  else { a.target = "_blank"; a.rel = "noopener noreferrer"; }
}, true);
addEventListener("hashchange", report);
addEventListener("popstate", report);
addEventListener("load", report);
var push = history.pushState, swap = history.replaceState;
history.pushState = function(){ var r = push.apply(this, arguments); report(); return r; };
history.replaceState = function(){ var r = swap.apply(this, arguments); report(); return r; };
if (window.ResizeObserver) new ResizeObserver(function(){ post({ type: "ap:size", height: root.scrollHeight }); drawPins(); }).observe(root);
if (document.readyState !== "loading") report(); else document.addEventListener("DOMContentLoaded", report);
})();
`;
}
