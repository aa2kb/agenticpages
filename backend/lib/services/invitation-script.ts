/**
 * The script of the invitation page. Opening the page only asks whether this browser may open it; the code is sent
 * when the person presses the button. The secret leaves the address at once and stays in this tab, so that a phone can
 * reload the page after a look at the mailbox.
 */
export const invitationScript = `
const $=(id)=>document.getElementById(id);
const KEY="ap-invitation";
const token=location.hash.slice(1)||sessionStorage.getItem(KEY)||"";
sessionStorage.setItem(KEY,token);
history.replaceState(null,"",location.pathname);
let email="";
function show(form,intro,focus){
  $("send").hidden=form!=="send";$("enter").hidden=form!=="enter";
  $("intro").textContent=intro;$("error").textContent="";
  if(focus)$(focus).focus();
}
function end(text){sessionStorage.removeItem(KEY);show("",text)}
async function post(path,body){
  const res=await fetch("/api/reader/invite"+path,{method:"POST",headers:{"content-type":"application/json","x-ap-csrf":"1"},body:JSON.stringify({token,...body})});
  return {ok:res.ok,status:res.status,data:await res.json().catch(()=>({}))};
}
function ended({status,data}){
  const code=data.error?.code;
  if(status===409)end("A different email is signed in. Open the original email link in a private window. There we can send a code to the invited email.");
  else if(code==="invalid_invite"||code==="invalid_request"&&!email)end("This invitation is no longer available. Ask the sender for a new link.");
  else return false;
  return true;
}
function opened(res){
  if(res.ok){sessionStorage.removeItem(KEY);location.replace(res.data.viewerUrl)}
  return res.ok;
}
const problem=({data})=>data.error?.message||"Something went wrong. Try again.";
function enterCode(intro){show("enter",intro,"code")}
async function openPage(){
  if(document.visibilityState!=="visible")return;
  document.removeEventListener("visibilitychange",openPage);
  try{
    const res=await post("",{});
    if(opened(res))return;
    if(res.data.error?.code==="code_required"){
      email=res.data.email;
      show("send","This page was shared with "+email+". To open it, we send a 6-digit code to that email.");
    }else if(!ended(res))show("",problem(res));
  }catch{show("","Connection failed. Reopen the link from your email.")}
}
async function attempt(form,task){
  const button=form.querySelector("button");
  button.disabled=true;$("error").textContent="";
  try{await task()}
  catch{$("error").textContent="Connection failed. Try again."}
  finally{button.disabled=false}
}
async function sendCode(){
  const res=await post("/code",{});
  if(res.ok){$("code").value="";enterCode("We sent a code to "+email+". It works for 10 minutes.")}
  else if(!ended(res))$("error").textContent=problem(res);
}
async function checkCode(){
  const code=$("code").value.replace(/\\D/g,"");
  if(code.length===6){
    const res=await post("",{code});
    if(opened(res)||ended(res))return;
    $("error").textContent=problem(res);
  }else $("error").textContent="Enter the 6-digit code";
  $("code").focus();
}
$("send").addEventListener("submit",(event)=>{event.preventDefault();attempt($("send"),sendCode)});
$("enter").addEventListener("submit",(event)=>{event.preventDefault();attempt($("enter"),checkCode)});
$("again").addEventListener("click",()=>attempt($("enter"),sendCode));
$("have").addEventListener("click",()=>enterCode("Enter the code we sent to "+email+"."));
document.addEventListener("visibilitychange",openPage);
openPage();
`;
