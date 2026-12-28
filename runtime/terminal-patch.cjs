'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const expected='4353e2aa0ad540ab812f75049d5acb4dc8264192c7c8e316d4b6b1dfde0279f9';

const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function adapt(source){
 if(hash(source)!==expected)throw Error('DIFFERENT_HOST');
 let text=source.toString('utf8');
 const change=(needle,value)=>{if(!text.includes(needle)||text.indexOf(needle)!==text.lastIndexOf(needle))throw Error('HOST_LAYOUT');text=text.replace(needle,()=>value)};
 const pipe=fs.readFileSync(path.join(__dirname,'terminal.cjs'),'utf8').replace(/\r\n/g,'\n');
 if(!pipe.endsWith('module.exports={start};\n'))throw Error('ADAPTER_LAYOUT');
 change('class FallbackTerminal extends EventEmitter {',`// HarmonyOS interactive Bash integration, only used on the pipe path.
const harmonyStart = (() => {
${pipe.slice(0,pipe.lastIndexOf('module.exports='))}
return start;
})();
class FallbackTerminal extends EventEmitter {`);
 change('    this._pid = 0;',`    this._pid = 0;
    this._padPipe = null;
    this._closing = false;
    this._ended = false;`);
 change('  _startNextShell(lastError) {',`  _startNextShell(lastError) {
    if (this._closing || this._ended) return this._emitExit(null, null);`);
 change('      if (!this._ptyReady || code === 127) {',`      if (this._closing || this._ended) return this._emitExit(code, signal);
      if (!this._ptyReady) {`);
 change('  _spawnPipeShell(nextShell) {',`  _spawnPipeShell(nextShell) {
    if (this._closing || this._ended) return this._emitExit(null, null);`);
 change('    if (bash) {',`    if (process.platform === 'openharmony' && bash && Array.isArray(args) &&
        args.every(x => ['--noprofile','--norc','-i'].includes(x)) &&
        /^\\/(?:[.a-zA-Z0-9_-]+\\/)*bash(?:\\.bin)?$/.test(nextShell) && [this._cols,this._rows].every(n => Number.isInteger(n) && n >= 2 && n <= 2048) &&
        (this._encoding === undefined || /^utf-?8$/i.test(this._encoding || ''))) {
      const term = harmonyStart({shell:nextShell,args,cwd:this._cwd,environment:env,cols:this._cols,rows:this._rows});
      this._child = null;
      this._padPipe = term;
      this._pid = term.pid || 0;
      const display = pipeDisplay(text => this._handleShellOutput(text), true);
      term.onReady(() => {if (!this._closing) this._emitData(PIPE_NOTICE + '\\r\\n',this._encoding)});
      term.onData(data => {if (this._padPipe === term && !this._closing) display(data)});
      term.onFault(code => {
        if (this._padPipe !== term || this._closing) return;
        if (!term.pid && ['ENOENT','EPERM','EACCES'].includes(code)) {
          this._padPipe = null;
          this._startNextShell({code});
        } else terminalProbe('pipe.failed',{code});
      });
      term.onExit(({exitCode,signal}) => {
        if (this._padPipe !== term) return;
        this._padPipe = null;
        if (!this._closing) display('',true);
        this._emitExit(exitCode,signal);
      });
      return;
    }
    if (bash) {`);
 change('  _emitExit(exitCode, signal) {',`  _emitExit(exitCode, signal) {
    if (this._ended) return;
    this._ended = true;`);
 change('  write(data) {',`  write(data) {
    if (this._ended || this._closing) return false;
    if (this._padPipe) return this._padPipe.write(data);`);
 change('    this._cols = cols;',`    if (this._ended || this._closing) return false;
    if (this._padPipe && ![cols,rows].every(n => Number.isInteger(n) && n >= 2 && n <= 2048)) return false;
    this._cols = cols;`);
 change('    this._rows = rows;',`    this._rows = rows;
    if (this._padPipe) return this._padPipe.resize(cols,rows);`);
 change('  kill(signal) {',`  kill(signal) {
    if (this._ended || this._closing) return false;
    if (!signal || ['SIGHUP','SIGTERM','SIGKILL'].includes(signal)) this._closing = true;
    if (this._padPipe) return this._padPipe.kill(signal || 'SIGHUP');`);
 return text;
}
if(require.main===module)process.stdout.write(adapt(fs.readFileSync(0)));
module.exports={adapt};
