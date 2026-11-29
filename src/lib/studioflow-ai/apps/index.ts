import type { McpServer } from "@modelcontextprotocol/server";

export const MCP_APP_HTML_MIME_TYPE = "text/html;profile=mcp-app";

const appResources = {
  "daily_briefing": {
    uri: "ui://studioflow/daily-briefing",
    name: "Daily briefing",
    description: "Compact assigned work, deadlines and notifications.",
    app: "daily",
  },
  "project_health": {
    uri: "ui://studioflow/project-health",
    name: "Project health",
    description: "Recorded project state, task distribution and due dates.",
    app: "project",
  },
  "personal_productivity": {
    uri: "ui://studioflow/productivity-overview",
    name: "Productivity overview",
    description: "A compact summary of the authenticated user's recorded work.",
    app: "productivity",
  },
} as const;

export function studioFlowAppMeta(toolName: string): Record<string, unknown> | undefined {
  const app = Object.entries(appResources).find(([name]) => name === toolName)?.[1];
  return app ? { ui: { resourceUri: app.uri } } : undefined;
}

export function registerStudioFlowApps(
  server: McpServer,
  { studioflowOrigin }: { studioflowOrigin: string },
) {
  const origin = new URL(studioflowOrigin);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  if (
    origin.origin !== studioflowOrigin
    || (origin.protocol !== "https:" && !(origin.protocol === "http:" && loopback))
  ) throw new Error("MCP App links require the configured StudioFlow origin");

  for (const resource of Object.values(appResources)) {
    const document = renderAppDocument(resource.app, origin.origin);
    server.registerResource(resource.name, resource.uri, {
      title: resource.name,
      description: resource.description,
      mimeType: MCP_APP_HTML_MIME_TYPE,
      _meta: {
        ui: {
          csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] },
          prefersBorder: true,
        },
      },
    }, async (uri) => ({
      contents: [{
        uri: uri.href,
        mimeType: MCP_APP_HTML_MIME_TYPE,
        text: document,
        _meta: {
          ui: {
            csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] },
            prefersBorder: true,
          },
        },
      }],
    }));
  }
}

function renderAppDocument(app: "daily" | "project" | "productivity", origin: string) {
  const settings = JSON.stringify({ app, origin }).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>StudioFlow</title>
<style>
:root{color-scheme:light;--surface:#fff;--subtle:#f5f3ef;--ink:#252525;--muted:#706d68;--line:#e8e5df;--accent:#496a5a;--danger:#a34437;font:14px/1.45 Inter,"Segoe UI",sans-serif}
:root[data-theme=dark]{color-scheme:dark;--surface:#232321;--subtle:#2d2c29;--ink:#f2f0eb;--muted:#b3afa7;--line:#41403c;--accent:#9cbea8;--danger:#f0907c}
*{box-sizing:border-box}body{margin:0;background:transparent;color:var(--ink)}main{max-width:720px;padding:14px;margin:auto}h1{margin:0;font-size:17px;font-weight:650;letter-spacing:-.015em}p{margin:4px 0;color:var(--muted);font-size:12px}.top{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:12px}.period{font-variant-numeric:tabular-nums;white-space:nowrap}.stack{display:grid;gap:8px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}.card{min-width:0;border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:var(--surface)}.card h2{margin:0 0 6px;font-size:12px;font-weight:600;color:var(--muted)}.metric{font-size:21px;font-weight:650;font-variant-numeric:tabular-nums;letter-spacing:-.03em}.row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;border-top:1px solid var(--line);padding:9px 0}.row:first-child{border:0}.row a{color:var(--accent);font-weight:560;text-decoration:none;overflow-wrap:anywhere}.row a:hover{text-decoration:underline;text-underline-offset:3px}.row a:focus-visible,button:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:3px;border-radius:3px}.tag{flex:none;color:var(--muted);font-size:11px}.late{color:var(--danger)}details{margin-top:8px;border-top:1px solid var(--line);padding-top:8px}summary{cursor:pointer;color:var(--muted);font-size:12px}.empty{padding:14px;border:1px dashed var(--line);border-radius:10px;color:var(--muted)}button{border:1px solid var(--line);border-radius:8px;background:var(--subtle);color:var(--ink);padding:7px 10px;font:inherit;font-size:12px;cursor:pointer}.foot{margin-top:9px;color:var(--muted);font-size:11px}.bar{display:grid;grid-template-columns:minmax(75px,130px) 1fr minmax(50px,auto);align-items:center;gap:8px;margin:9px 0}.track{height:7px;background:var(--subtle);border-radius:99px;overflow:hidden}.fill{height:100%;background:var(--accent);border-radius:inherit}.num{font-variant-numeric:tabular-nums;text-align:right}@media(max-width:380px){main{padding:10px}.top{display:block}.period{margin-top:4px}.grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.grid .card{padding:9px 8px}.grid .card h2{min-height:30px;font-size:11px}.grid .metric{font-size:19px}}
.top>:first-child{min-width:0;overflow-wrap:anywhere}
</style>
</head>
<body><main id="app" aria-live="polite"><p>Loading StudioFlow data…</p></main>
<script>
"use strict";
const settings=${settings};
const root=document.getElementById("app");
let nextId=1;
const pending=new Map();
const hostContext={};
let toolInput={};
function sendRequest(method,params){
 const id=nextId++;
 window.parent.postMessage({jsonrpc:"2.0",id,method,params},"*");
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{pending.delete(id);reject(new Error("The host did not respond."))},10000);
  pending.set(id,{resolve,reject,timer});
 });
}
function escapeHtml(value){
 return String(value??"").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
}
function sameOriginHref(value){
 if(typeof value!=="string")return null;
 try{
  const url=new URL(value,settings.origin);
  if(url.origin!==settings.origin||!url.pathname.startsWith("/"))return null;
  return url.href;
 }catch{return null}
}
function link(value,label){
 const href=sameOriginHref(value);
 return href?'<a href="#" data-href="'+escapeHtml(href)+'">'+escapeHtml(label)+'</a>':escapeHtml(label);
}
function readableStatus(value){
 return String(value||"").replaceAll("_"," ").replace(/\b\w/g,letter=>letter.toUpperCase());
}
function mountTheme(context){
 if(context&&typeof context==="object"){
  Object.assign(hostContext,context);
  if(hostContext.theme==="dark"||hostContext.theme==="light")document.documentElement.dataset.theme=hostContext.theme;
 }
}
function entryRow(item,dateField,isOverdue){
 const date=item[dateField]||"";
 return '<div class="row"><div>'+link(item.href,item.title||item.name||"Work item")+
  (date?'<p class="'+(isOverdue?"late":"")+'">'+escapeHtml(date)+'</p>':"")+
  '</div><span class="tag">'+escapeHtml(readableStatus(item.status))+'</span></div>';
}
function renderDaily(data){
 const overdue=Array.isArray(data.overdue)?data.overdue:[];
 const today=Array.isArray(data.dueToday)?data.dueToday:[];
 const sections=(items,title,field,isOverdue)=>'<section class="card"><h2>'+title+' · '+items.length+'</h2>'+
  (items.length?items.map(item=>entryRow(item,field,isOverdue)).join(""):'<p>Nothing recorded</p>')+'</section>';
 return '<div class="top"><div><h1>Daily briefing</h1><p>Your StudioFlow work and recorded deadlines</p></div>'+
  '<div><div class="period">'+escapeHtml(data.date||"")+'</div><button type="button" data-refresh>Refresh</button></div></div>'+
  '<div class="grid"><div class="card"><h2>Due today</h2><div class="metric">'+today.length+'</div></div>'+
  '<div class="card"><h2>Overdue</h2><div class="metric '+(overdue.length?"late":"")+'">'+overdue.length+'</div></div>'+
  '<div class="card"><h2>Unread notifications</h2><div class="metric">'+escapeHtml(data.unreadNotifications??0)+'</div></div></div>'+
  '<div class="stack" style="margin-top:8px">'+sections(today,"Due today","dueDate",false)+sections(overdue,"Overdue","dueDate",true)+'</div>'+
  ((data.dataGaps||[]).length?'<details><summary>Data coverage</summary><p>'+data.dataGaps.map(escapeHtml).join("<br>")+'</p></details>':"")+
  '<div class="foot">Dates use StudioFlow business time.</div>';
}
function renderProject(data){
 if(!data.project)return '<div class="empty">This project is unavailable to your StudioFlow account.</div>';
 const counts=Object.entries(data.taskCounts||{});
 const rows=counts.length?counts.map(([status,count])=>'<div class="row"><span>'+escapeHtml(readableStatus(status))+'</span><strong class="num">'+escapeHtml(count)+'</strong></div>').join(""):'<p>No task counts returned.</p>';
 return '<div class="top"><div><h1>'+link(data.project.href,data.project.name)+'</h1><p>Project health · recorded workflow</p></div>'+
  '<div><span class="tag">'+escapeHtml(readableStatus(data.project.status))+'</span><br><button type="button" data-refresh>Refresh</button></div></div>'+
  '<div class="grid"><div class="card"><h2>Tasks</h2><div class="metric">'+escapeHtml(data.totalTasks??0)+'</div></div>'+
  '<div class="card"><h2>Overdue open tasks</h2><div class="metric '+(data.overdueOpenTasks?"late":"")+'">'+escapeHtml(data.overdueOpenTasks??0)+'</div></div>'+
  '<div class="card"><h2>Project due date</h2><div class="metric" style="font-size:15px">'+escapeHtml(data.project.dueDate||"Not set")+'</div></div></div>'+
  '<section class="card" style="margin-top:8px"><h2>Tasks by status</h2>'+rows+'</section>'+
  ((data.dataGaps||[]).length?'<details><summary>Data coverage</summary><p>'+data.dataGaps.map(escapeHtml).join("<br>")+'</p></details>':"")+
  '<div class="foot">'+escapeHtml(data.interpretation||"Recorded values. No risk threshold applied.")+'</div>';
}
function renderProductivity(data){
 const work=data.workLog||{};
 const values=Object.entries(work).filter(([,value])=>typeof value==="number"&&value>=0);
 const maximum=Math.max(1,...values.map(([,value])=>value));
 const format=value=>new Intl.NumberFormat(hostContext.locale||undefined,{maximumFractionDigits:1}).format(value);
 const bars=values.map(([name,value])=>'<div class="bar"><span>'+escapeHtml(name.replaceAll(/([A-Z])/g," $1").toLowerCase())+
  '</span><div class="track"><div class="fill" style="width:'+Math.min(100,Math.round(value/maximum*100))+'%"></div></div><strong class="num">'+format(value)+'</strong></div>').join("");
 return '<div class="top"><div><h1>Productivity overview</h1><p>Recorded work log</p></div><div><label class="tag" for="period">Period </label><select id="period"><option value="month">Month</option><option value="quarter">Quarter</option><option value="year">Year</option><option value="all">All time</option></select></div></div>'+
  '<section class="card"><h2>Time by activity</h2>'+(bars||'<p>No recorded work for this period.</p>')+'</section>'+
  (data.recordsAvailable!==undefined?'<p class="foot">'+escapeHtml(data.recordsRead)+' of '+escapeHtml(data.recordsAvailable)+' records read</p>':"")+
  ((data.dataGaps||[]).length?'<details><summary>Data coverage</summary><p>'+data.dataGaps.map(escapeHtml).join("<br>")+'</p></details>':"")+
  '<div class="foot">'+escapeHtml(data.dataSource||"Recorded values from StudioFlow.")+'</div>';
}
function showResult(result){
 let data=result&&result.structuredContent&&result.structuredContent.data;
 if(!data&&result&&Array.isArray(result.content)){
  const text=result.content.find(item=>item.type==="text");
  if(text){try{const parsed=JSON.parse(text.text);data=parsed.data||parsed}catch{}}
 }
 if(!data){root.innerHTML='<div class="empty">Structured data is unavailable. Review the text result in the conversation.</div>';return}
 mountTheme(hostContext);
 root.innerHTML=settings.app==="daily"?renderDaily(data):settings.app==="project"?renderProject(data):renderProductivity(data);
 root.querySelectorAll("[data-href]").forEach(anchor=>anchor.addEventListener("click",async event=>{
  event.preventDefault();
  const href=sameOriginHref(anchor.dataset.href);
  if(href)try{await sendRequest("ui/open-link",{url:href})}catch{}
 }));
 const refresh=root.querySelector("[data-refresh]");
 if(refresh)refresh.addEventListener("click",()=>callServerTool(settings.app==="project"?"project_health":"daily_briefing",toolInput));
 const period=root.querySelector("#period");
 if(period){
  period.value=typeof data.period==="string"?data.period:"month";
  period.addEventListener("change",()=>callServerTool("personal_productivity",{period:period.value}));
 }
}
function callServerTool(name,args){
 root.setAttribute("aria-busy","true");
 return sendRequest("tools/call",{name,arguments:args||{}})
  .then(showResult)
  .catch(()=>{const message=document.createElement("p");message.className="foot";message.textContent="Could not refresh. The current data remains visible.";root.append(message)})
  .finally(()=>root.removeAttribute("aria-busy"));
}
window.addEventListener("message",event=>{
 if(event.source!==window.parent||!event.data||event.data.jsonrpc!=="2.0")return;
 const message=event.data;
 if(message.id!==undefined&&pending.has(message.id)){
  const current=pending.get(message.id);
  pending.delete(message.id);clearTimeout(current.timer);
  if(message.error)current.reject(new Error(String(message.error.message||"Host request failed")));
  else current.resolve(message.result||{});
  return;
 }
 if(message.method==="ui/notifications/tool-result")showResult(message.params);
 if(message.method==="ui/notifications/tool-input"&&message.params&&typeof message.params.arguments==="object")toolInput=message.params.arguments;
 if(message.method==="ui/notifications/host-context-changed")mountTheme(message.params);
 if(message.method==="ui/notifications/tool-cancelled")root.innerHTML='<div class="empty">The request was cancelled.</div>';
});
sendRequest("ui/initialize",{protocolVersion:"2026-01-26",capabilities:{},clientInfo:{name:"StudioFlow MCP App",version:"1.0.0"},appCapabilities:{availableDisplayModes:["inline","fullscreen"]}})
 .then(result=>{
  mountTheme(result.hostContext);
  window.parent.postMessage({jsonrpc:"2.0",method:"ui/notifications/initialized",params:{}},"*");
 }).catch(()=>{root.innerHTML='<div class="empty">This AI client does not support the interactive StudioFlow view. Review the structured result in the conversation.</div>'});
</script>
</body>
</html>`;
}
