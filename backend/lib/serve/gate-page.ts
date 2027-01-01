import { escapeHtml } from "./escape-html";
import { hostedCredit } from "./hosted-credit";
import { pageLayout } from "./page-layout";

/** The sign-in page for gated and private sites. Talks to /__ap/gate/* on the same host. */
export function gatePage(opts: {
  siteName: string;
  accessLevel: "gated" | "private";
  nonce: string;
  baseUrl: string;
}): string {
  const intro =
    opts.accessLevel === "private"
      ? "This page is shared with specific people. Enter your email and we'll send a code if you're on the list."
      : "Enter your email and we'll send you a 6-digit code.";
  const script = `
const $=(id)=>document.getElementById(id);
const status=(m,err)=>{const s=$("status");s.textContent=m;s.className="status"+(err?" err":"")};
async function post(path,body){
  const r=await fetch("/__ap/gate/"+path,{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
  let d={};try{d=await r.json()}catch{}
  if(!r.ok)throw new Error((d.error&&d.error.message)||"Something went wrong");
  return d;
}
let email="";
$("email-form").addEventListener("submit",async(e)=>{
  e.preventDefault();const b=e.target.querySelector("button");b.disabled=true;status("Sending…");
  try{email=$("email").value.trim();await post("send-code",{email});
    $("email-form").hidden=true;$("code-form").hidden=false;$("sent-to").textContent=email;$("code").focus();status("");}
  catch(x){status(x.message,true)}finally{b.disabled=false}
});
$("code-form").addEventListener("submit",async(e)=>{
  e.preventDefault();const b=e.target.querySelector("button");b.disabled=true;status("Checking…");
  try{await post("verify-code",{email,code:$("code").value.trim()});location.reload()}
  catch(x){status(x.message,true);b.disabled=false}
});
$("again").addEventListener("click",()=>{$("code-form").hidden=true;$("email-form").hidden=false;status("");$("email").focus()});
`;
  const body = `<h1>${escapeHtml(opts.siteName)}</h1><p>${intro}</p>
<form id="email-form" novalidate><label for="email">Email</label><input id="email" type="email" autocomplete="email" required placeholder="you@example.com"><button type="submit">Send code</button></form>
<form id="code-form" hidden novalidate><p>We sent a code to <strong id="sent-to"></strong>. It works for 10 minutes.</p><label for="code">6-digit code</label><input id="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required><button type="submit">Open page</button><br><button type="button" id="again" class="link">Use a different email</button></form>
<p id="status" class="status" role="status" aria-live="polite"></p>${hostedCredit(opts.baseUrl)}`;
  return pageLayout({ title: `Sign in: ${opts.siteName}`, body, nonce: opts.nonce, script });
}
