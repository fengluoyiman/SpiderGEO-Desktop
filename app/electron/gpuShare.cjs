'use strict';
const LOCAL = ['127.0.0.1','localhost','[::1]'];
function root(raw){try{const u=new URL(String(raw||''));return LOCAL.includes(u.hostname)?u.origin:'';}catch{return '';}}
async function releaseLocalLlmVram({fetchImpl,baseUrl}={}){const r=root(baseUrl);if(!r)return {attempted:false,released:false,detail:'非本机模型'};try{const x=await fetchImpl(`${r}/v1/unload`,{method:'POST',body:'{}',signal:AbortSignal.timeout(20000)});return {attempted:true,released:x.ok,detail:String(x.status)};}catch(e){return {attempted:true,released:false,detail:String(e.message||e)};}}
async function releaseComfyVram({fetchImpl,baseUrl}={}){const r=root(baseUrl);if(!r)return {attempted:false,released:false,detail:'非本机 ComfyUI'};try{const x=await fetchImpl(`${r}/free`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({unload_models:true,free_memory:true}),signal:AbortSignal.timeout(20000)});return {attempted:true,released:x.ok,detail:String(x.status)};}catch(e){return {attempted:true,released:false,detail:String(e.message||e)};}}
module.exports={releaseLocalLlmVram,releaseComfyVram};
