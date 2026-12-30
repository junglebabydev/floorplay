// Makes a picture of every piece in list.json from its finished model, and src/core/library.json. Needs Playwright and `pnpm vite --port 5199`.
// From the repo: node scripts/furniture/thumbs.cjs [ID ...]
const { chromium } = require('playwright'); const fs=require('fs')
const ids = new Set(process.argv.slice(2))
const list = JSON.parse(fs.readFileSync('scripts/furniture/list.json')).filter(v => !ids.size || ids.has(v.id))
if (ids.size && list.length !== ids.size) throw new Error('Unknown furniture ID')
;(async()=>{ const b=await chromium.launch({args:['--use-gl=swiftshader','--ignore-gpu-blocklist']})
 const out={}
 await Promise.all([0,1,2].map(async k=>{ const p=await b.newPage(); p.on('pageerror',e=>console.log(e.message))
  await p.goto('http://localhost:5199/app/'); await p.waitForTimeout(1500)
  await p.evaluate(async()=>{ const THREE=await import('/node_modules/.vite/deps/three.js'); const {readModel}=await import('/src/three/models.ts')
   const r=new THREE.WebGLRenderer({antialias:true,alpha:true,preserveDrawingBuffer:true}); r.setSize(480,400); r.setClearColor(0,0); r.toneMapping=THREE.ACESFilmicToneMapping; r.toneMappingExposure=1.15
   window.shot=async(id,kind,sec)=>{ const o=await readModel(await (await fetch('/furniture/'+id+'.glb')).blob()); const box=new THREE.Box3().setFromObject(o), s=box.getSize(new THREE.Vector3()), c=box.getCenter(new THREE.Vector3())
    const sc=new THREE.Scene(); sc.add(o,new THREE.HemisphereLight('#fff','#cfc8bd',2.4)); const d=new THREE.DirectionalLight('#fff',2.2); d.position.set(-2,4,3); sc.add(d)
    const cam=new THREE.PerspectiveCamera(22,1.2,.05,100); const dir=(kind==='rug'?new THREE.Vector3(0.0,1,0.55):sec==='Mirrors and pictures'?new THREE.Vector3(-.35,.12,1):new THREE.Vector3(-.62,.42,1)).normalize()
    // fit all corners
    let dist=.5; for(;;dist*=1.04){ cam.position.copy(c).addScaledVector(dir,dist); cam.lookAt(c); cam.updateMatrixWorld(); let ok=true; for(let i=0;i<8;i++){const v=new THREE.Vector3(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z).project(cam); if(Math.abs(v.x)>.94||Math.abs(v.y)>.94||v.z>1) ok=false} if(ok) break }
    r.render(sc,cam); const cv=document.createElement('canvas'); cv.width=240; cv.height=200; const x=cv.getContext('2d'); x.imageSmoothingQuality='high'; x.drawImage(r.domElement,0,0,240,200)
    const px=x.getImageData(0,0,240,200).data, h={}; for(let i=0;i<px.length;i+=4) if(px[i+3]>250){const q=(px[i]>>5)*64+(px[i+1]>>5)*8+(px[i+2]>>5); const e=h[q]??=[0,0,0,0]; e[0]++; e[1]+=px[i]; e[2]+=px[i+1]; e[3]+=px[i+2]}
    const m=Object.values(h).sort((a,b)=>b[0]-a[0])[0]??[1,180,180,180]; const col='#'+[1,2,3].map(i=>Math.round(m[i]/m[0]).toString(16).padStart(2,'0')).join('')
    o.traverse(q=>{ if(q.isMesh){ q.geometry.dispose()} })
    return {url:cv.toDataURL('image/webp',.82),color:col,size:[s.x,s.z,s.y]} } })
  for(let i=k;i<list.length;i+=3){ const v=list[i]; try{ const r=await p.evaluate(([a,b,c])=>window.shot(a,b,c),[v.id,v.kind,v.section]); fs.writeFileSync(`public/furniture/${v.id}.webp`,Buffer.from(r.url.split(',')[1],'base64')); out[v.id]={color:r.color,size:r.size} }catch(e){console.log(v.id,v.name,e.message.slice(0,200))} }
 }));
 await b.close()
 const rows=list.map(({id,kind,section,name,color})=>({id,kind,section,name,size:out[id].size.map(v=>Math.max(0.005,+v.toFixed(3))),color:color??out[id].color}))
 const file = 'src/core/library.json'
 // Keep untouched rows byte for byte, including their original spacing.
 const lines = new Map()
 if (ids.size) {
   const original = fs.readFileSync(file, 'utf8').trim()
   for (const line of original.split('\n').slice(1, -1)) {
     const raw = line.replace(/,$/, '')
     lines.set(JSON.parse(raw).id, raw)
   }
   if (lines.size !== JSON.parse(original).length) throw new Error('Expected one library piece per line')
 }
 for (const row of rows) lines.set(row.id, '  ' + JSON.stringify(row))
 fs.writeFileSync(file, '[\n' + [...lines.values()].join(',\n') + '\n]\n')
})()
