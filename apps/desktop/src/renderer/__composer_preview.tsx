// @ts-nocheck
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@inlark/ui/styles.css'
import './src/repositories/repository-workspace.css'
import { RepositoryTasks } from './src/repositories/RepositoryTasks'
import { RepositoryProvider } from './src/repositories/runtime'
const image={id:'a'.repeat(64),name:'inlark.png',mimeType:'image/png',bytes:1000}
const base={repositoryId:'composer-preview',path:'/preview',branch:'main',createdAt:1796514000000,result:null}
const initial=[{...base,id:'abc123',title:'Refine the task workspace',prompt:'Make the reply composer compact and add image sharing.',state:'completed',entries:[{id:'one',role:'user',text:'Could you review this image?',createdAt:1796514000000,images:[image]},{id:'two',role:'assistant',text:'The task workspace now uses the available height. Here is the updated preview.',createdAt:1796514060000,images:[image]}]},{...base,id:'def456',title:'Check the light appearance',prompt:'Review light mode',state:'queued'}]
const images=new Map()
function Preview(){
 const [tasks,setTasks]=useState(initial)
 const [draft,setDraft]=useState(null)
 const service={
  image:async(r,t,id)=>images.get(id)||'data:image/png;base64,'+await (await fetch('/@fs/Users/tylormayfield/Projects/Inlark/apps/desktop/resources/icon.png')).arrayBuffer().then(bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)))),
  attachImage:async(r,t,input)=>{const id='b'.repeat(64);images.set(id,input.dataUrl);return {...image,id,name:input.name}},
 }
 const controller={tasks,busy:false,running:false,error:'',refresh:async()=>{},create:async()=>{},
  start:async(id,attached)=>{setTasks(current=>current.map(t=>t.id===id?{...t,state:'running',entries:[{id:'initial',role:'user',text:t.prompt,images:attached,createdAt:Date.now()}]}:t));return true},
  reply:async(id,message,attached)=>{setTasks(current=>current.map(t=>t.id===id?{...t,entries:[...t.entries,{id:Date.now().toString(),role:'user',text:message,images:attached,createdAt:Date.now()}]}:t));return true}
 }
 return <RepositoryProvider services={{tasks:service}}><main className="repo-workspace" style={{height:'100vh'}}>
 <header className="repo-workspace-heading"><div className="repo-workspace-breadcrumb">Projects / TylorMayfield</div><div className="repo-workspace-title"><h1>inlark</h1></div></header>
 <nav className="repo-workspace-tabs"><button>Changes</button><button>Dependencies</button><button aria-current="page">Codex tasks <span>2</span></button><button style={{marginLeft:'auto'}} onClick={()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==='light'?'dark':'light'}}>Toggle theme</button></nav>
 <div className="repo-tab-content repo-tasks-tab"><RepositoryTasks repositoryId="composer-preview" controller={controller} status={{path:'/preview',branch:'main',operation:null}} draft={draft} setDraft={setDraft} reviewChanges={()=>{}} /></div>
 </main></RepositoryProvider>
}
createRoot(document.getElementById('root')!).render(<Preview />)
