// The script never reads text, form values, names, URLs or element attributes into the payload.
export const tracker = String.raw`(()=>{
if(navigator.globalPrivacyControl || navigator.doNotTrack==="1" || !crypto.randomUUID)return;
const file=document.currentScript.dataset.file,id=()=>crypto.randomUUID(), view=id(), version=Number(document.currentScript.dataset.version);
let started,session=id(),browser=id(),ready;
function send(data){
 const payload=JSON.stringify({...data,view,session,browser,version});
 const post=()=>fetch(location.origin+'/__ap/measure',{method:'POST',headers:{'Content-Type':'application/json'},body:payload,keepalive:true,referrerPolicy:'no-referrer'});
 return post().catch(post).then(r=>r.ok,()=>false);
}
function begin(){
 if(started||document.visibilityState!=='visible'||document.prerendering)return;
 started=true;
 try{
 const now=Date.now(),old=JSON.parse(localStorage.getItem('ap.measure')||'{}');
 if(now-old.created<2592000000 && old.browser){browser=old.browser;if(now-old.last<1800000&&old.session)session=old.session}
 localStorage.setItem('ap.measure',JSON.stringify({browser,session,last:now,created:browser===old.browser?old.created:now}));
 }catch{}
 let source=window.top!==window?'Embedded':'Direct';
 try{const host=new URL(document.referrer).hostname;source=window.top!==window?'Embedded':host===location.hostname?'Internal':/^(www\.)?(google|bing|duckduckgo)\./.test(host)?'Search':'Referral'}catch{}
 ready=send({kind:'view',file,viewport:innerWidth<640?'Small':innerWidth<1024?'Medium':'Large',source});
}
document.addEventListener('visibilitychange',begin);
document.addEventListener('prerenderingchange',begin);
begin();
document.addEventListener('click',e=>{
 if(!started||!e.isTrusted||document.visibilityState!=='visible')return;
 const selector='a[href],button,[role="button"],input[type="button"],input[type="submit"]';
 const el=e.target.closest?.(selector);
 if(!el)return;
 const pos=Array.prototype.indexOf.call(document.querySelectorAll(selector),el)+1;
 if(!pos)return;
 try{
 const old=JSON.parse(localStorage.getItem('ap.measure')||'{}');
 if(old.session===session)localStorage.setItem('ap.measure',JSON.stringify({...old,last:Date.now()}));
 }catch{}
 const data={kind:'click',id:id(),target:(el.matches('a')?'Link':'Button')+' #'+pos};
 ready.then(ok=>ok&&send(data));
},true);
})();`;
