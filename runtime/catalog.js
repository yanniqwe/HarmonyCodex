function pcLocalToolCatalog(fs,path,home,config){
  // Always let a user-specified catalog take precedence. Keep the account cache intact.
  const str=fs.existsSync(config) ? fs.readFileSync(config,'utf8') : '';
  if(/^[ \t]*(?:model_catalog_json|"model_catalog_json"|'model_catalog_json')[ \t]*=/m.test(str))return 'configured';
  const src=path.join(home,'models_cache.json');
  if(!fs.existsSync(src))return 'first-start';
  const info=fs.lstatSync(src);
  if(!info.isFile()||info.size>16*1024*1024)return 'not-regular';
  const {models}=JSON.parse(fs.readFileSync(src,'utf8'));
  if(!Array.isArray(models)||!models.length||!models.every(m=>m&&typeof m.slug==='string'&&
    (m.tool_mode==null||m.tool_mode==='code_mode_only')&&(m.visibility!=='list'||m.shell_type==='unified_exec')))return 'unchanged';
  let needed=false;
  for(const m of models)if(m.tool_mode==='code_mode_only'){m.tool_mode=null;needed=true}
  if(!needed)return 'direct';
  const folder=path.join(home,'harmony-runtime');
  if(!fs.existsSync(folder))fs.mkdirSync(folder,{mode:0o700});
  if(!fs.lstatSync(folder).isDirectory())return 'not-private';
  const dest=path.join(folder,'catalog.json');
  const previous=fs.existsSync(dest);
  if(previous&&!fs.lstatSync(dest).isFile())return 'not-regular';
  const data=JSON.stringify({models});
  if(!previous||fs.readFileSync(dest,'utf8')!==data){
    const tmp=dest+'.'+process.pid+'.'+Date.now()+'.tmp';
    fs.writeFileSync(tmp,data,{encoding:'utf8',mode:0o600,flag:'wx'});
    fs.renameSync(tmp,dest);
  }
  process.env.CODEH_LOCAL_CATALOG=dest;
  return 'local';
}
  delete process.env.CODEH_LOCAL_CATALOG
  try{pcLocalToolCatalog(fs,path,codehCodexHome,codehConfigPath)}catch{}
