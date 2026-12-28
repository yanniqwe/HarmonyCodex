process.env.TMPDIR='/data/storage/el2/base/cache'
process.env.NODE_OPTIONS??='--jitless'
process.env.CODEX_BROWSER_USE_NODE_PATH='/data/app/bin/node.bin'
if(process.env.NODE_OPTIONS==='--jitless'){
 try{
 const root='/data/storage/el2/base/files/home'
 const fix=path.join(root,'.local/harmony-node.cjs')
 if(fs.existsSync(root) && !fs.existsSync(path.dirname(fix))) fs.mkdirSync(path.dirname(fix),{mode:0o700})
 const content="if(process.platform==='openharmony' && process.env.ELECTRON_RUN_AS_NODE==='1' && process.execPath!=='/data/app/bin/node.bin'){const fs=require('node:fs');if(fs.existsSync('/data/app/bin/node.bin') && (!fs.existsSync(process.execPath)||/electron([.]bin)?$/.test(process.execPath)))process.execPath='/data/app/bin/node.bin'}"
 if(fs.lstatSync(path.dirname(fix)).isDirectory()){
 if(!fs.existsSync(fix))fs.writeFileSync(fix,content,{flag:'wx',mode:0o600})
 if(fs.lstatSync(fix).isFile() && fs.readFileSync(fix,'utf8')===content)process.env.NODE_OPTIONS+=' --require='+fix
 }
 }catch{}
}
try {
 const dir='/data/storage/el2/base/cache/br'
 if(!fs.existsSync(dir))fs.mkdirSync(dir,{mode:0o700})
 if(fs.lstatSync(dir).isDirectory())fs.chmodSync(dir,0o700)
} catch {}
