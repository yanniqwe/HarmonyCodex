'use strict';
// Bash pipe adapter for the HarmonyOS Electron host. Interactive fallback only.
const {spawn}=require('node:child_process');
const {EventEmitter}=require('node:events');
const {StringDecoder}=require('node:string_decoder');
const size=(c,r)=>{if(![c,r].every(n=>Number.isInteger(n)&&n>=2&&n<=2048))throw RangeError('SIZE');return [c,r].map(String)};
function start({cwd=process.cwd(),cols=80,rows=24,shell=process.env.SHELL,args=['--noprofile','--norc','-i'],environment}={}){
 if(process.platform!=='openharmony')throw Error('OPENHARMONY_ONLY');
 const [columns,lines]=size(cols,rows);
 if(!Array.isArray(args)||!args.includes('-i')||args.some(x=>!['--noprofile','--norc','-i'].includes(x)))throw Error('INTERACTIVE_BASH_REQUIRED');
 if(!/^\/(?:[.a-zA-Z0-9_-]+\/)*bash(?:\.bin)?$/.test(shell||''))throw Error('BASH_REQUIRED');
 const resizeHook=`if [[ $HC_SIZE_READY != yes ]]; then HC_SIZE_READY=yes; trap 'while read -t 0 -u 3 && IFS=" " read -r -t 0.2 -u 3 w h; do if [[ $w =~ ^[0-9]+$ && $h =~ ^[0-9]+$ ]]; then export COLUMNS="$w" LINES="$h"; fi; done' WINCH; fi`;
 const env={...(environment||process.env),COLUMNS:columns,LINES:lines};
 env.TERM ||= 'xterm-256color';env.CODEH_PIPE_PROMPT=env.PS1||'\\W $ ';
 if(!environment){env.HISTFILE='/dev/null';env.INPUTRC='/dev/null'}
 env.PROMPT_COMMAND=resizeHook+(env.PROMPT_COMMAND?'\n'+env.PROMPT_COMMAND:'');
 for(const k of ['BASH_ENV','ENV','HC_SIZE_READY','SHELLOPTS','BASHOPTS'])delete env[k];
 // A dedicated group leader outlives the interactive shell. Only this new
 // session can be addressed by -$$. The child cannot write the status pipe.
 const supervisor=[
  'set +m',
  "trap ':' HUP INT TERM",
  'export PS1="$CODEH_PIPE_PROMPT"; unset CODEH_PIPE_PROMPT',
  '"$0" "$@" 4>&- 2>&1',
  'rc=$?',
  "trap '' HUP INT TERM",
  'printf "%d\\n" "$rc" >&4',
  'kill -HUP -- "-$$" 2>/dev/null',
  'command -p sleep 0.35',
  'kill -KILL -- "-$$" 2>/dev/null',
  'exit "$rc"'
 ].join('\n');
 const proc=spawn(shell,['--noprofile','--norc','-c',supervisor,shell,...args],{cwd,env,stdio:['pipe','pipe','pipe','pipe','pipe'],detached:true});
 const emitter=new EventEmitter();let done=false,closing=false,killer;
 let shellStatus='';proc.stdio[4].on('data',b=>{if(shellStatus.length<8)shellStatus+=b.toString('ascii')});
 const active=()=>!done&&proc.exitCode===null&&proc.signalCode===null&&Number.isSafeInteger(proc.pid)&&proc.pid>1;
 const signal=kind=>{if(!active())return false;try{process.kill(-proc.pid,kind);return true}catch(e){if(e.code==='ESRCH')return false;throw e}};
 for(const stream of [proc.stdout,proc.stderr]){
  const decoder=new StringDecoder('utf8');stream.on('data',buf=>{const s=decoder.write(buf);if(s)emitter.emit('data',s)});stream.on('end',()=>{const s=decoder.end();if(s)emitter.emit('data',s)});
 }
 for(const stream of proc.stdio)stream?.on('error',e=>{if(!closing&&e.code!=='EPIPE')emitter.emit('fault',e.code)});
 proc.once('spawn',()=>emitter.emit('ready'));
 proc.on('error',e=>emitter.emit('fault',e.code));
 proc.once('close',(exitCode,signal)=>{
  done=true;clearTimeout(killer);
  const code=/^\d{1,3}\n$/.test(shellStatus)?Number(shellStatus):null;
  const result=code===null?{exitCode,signal}:closing&&code===129?{exitCode:null,signal:'SIGHUP'}:{exitCode:code,signal:null};
  emitter.emit('exit',result);
 });
 function listen(type,fn){emitter.on(type,fn);return {dispose:()=>emitter.off(type,fn)}}
 return {
  pid:proc.pid,onReady:fn=>listen('ready',fn),onData:fn=>listen('data',fn),onExit:fn=>listen('exit',fn),onFault:fn=>listen('fault',fn),
  write(text){if(!active()||closing||shellStatus)return false;if(Buffer.isBuffer(text))return text.length===1&&text[0]===3?signal('SIGINT'):proc.stdin.write(text);if(typeof text!=='string')throw TypeError('TEXT');if(text==='\x03')return signal('SIGINT');return proc.stdin.write(text.replace(/\r\n/g,'\r'))},
  resize(cols,rows){const [c,r]=size(cols,rows);if(!active()||closing||shellStatus)return false;return proc.stdio[3].write(c+' '+r+'\n',err=>{if(!err&&active())signal('SIGWINCH')})},
  kill(kind='SIGHUP'){if(!active()||closing||shellStatus)return false;if(!['SIGHUP','SIGTERM','SIGKILL'].includes(kind))return signal(kind);closing=true;signal(kind);killer=setTimeout(()=>{if(active())signal('SIGKILL')},1500);killer.unref();return true}
 };
}
module.exports={start};
