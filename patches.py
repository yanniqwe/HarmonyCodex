"""0.4.21 后台适配。仅在 adapt.py 已校验完整原包散列后调用。
位置为原始 UTF-8 字节偏移，所有范围都在原文件上，不随前面的变化平移。
"""
from pathlib import Path
import hashlib
import json

ROOT = Path(__file__).resolve().parent
APP = 'resources/resfile/resources/app/'
BUNDLE = 'com.example.codex4hmpc'
BASE_SHA = 'a0604aa35117aa403b4c6099a731e0e6cd7a388bf6350a7c0ce097719daa9d28'
LIB = '/data/storage/el1/bundle/libs/arm64'
BIN = '/data/app/bin'
CACHE = '/data/storage/el2/base/cache'
HNP = 'hnp/arm64-v8a/codeh.hnp'
HOST = APP + 'codeh-vite/build/'
SERVICE = 'scripts/browser-service.mjs'
BROWSER = APP + 'pc-browser/plugins/browser/' + SERVICE


def require(condition, error):
    if not condition:
        raise ValueError(error)


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode('utf8')


def js(name):
    return (ROOT / 'runtime' / (name + '.js')).read_text(encoding='utf8')


def apply(raw, edits):
    result = []
    cursor = 0
    for offset, size, text in sorted(edits):
        require(cursor <= offset <= offset + size <= len(raw), '适配区间冲突或越界')
        result.extend((raw[cursor:offset], text.encode('utf8')))
        cursor = offset + size
    result.append(raw[cursor:])
    return b''.join(result)


def paths(raw, edits):
    # Use offsets only in the hash-pinned build. Check path tokens independently.
    for offset, old, new in edits:
        require(raw[offset:offset + len(old)] == old.encode('ascii'), '运行时路径不匹配')
        yield offset, len(old), new


def relocate(raw, *indices):
    return list(paths(raw, [(pos - 6, LIB, BIN) for pos in indices]))


def parent(raw, *indices):
    return list(paths(raw, [(i - 1, 'process.parentPort', 'pcRpcPort') for i in indices]))


def local_tools():
    return ('false","-c","features.code_mode=false","-c","features.code_mode_only=false",'
            '...(process.env.CODEH_LOCAL_CATALOG?["-c","model_catalog_json="+'
            'JSON.stringify(process.env.CODEH_LOCAL_CATALOG)]:[])')


def startup():
    import hashlib
    modules = "session link jobs rounds compute schedule video codex text-files products diagnostics".split()
    digests = {k+'.cjs': hashlib.sha256((ROOT/'exchange'/(k+'.cjs')).read_bytes().replace(b'\r\n',b'\n')).hexdigest() for k in modules}
    return js('resume').replace('__HC_MODULES__', json.dumps(digests, sort_keys=True))

def terminal(raw):
    import subprocess, shutil, os
    node = shutil.which('node')
    require(node, '需要 Node.js 处理终端适配')
    result = subprocess.run([node, str(ROOT/'runtime/terminal-patch.cjs')], input=raw,
        capture_output=True,timeout=30,env={k:v for k,v in os.environ.items() if k.upper() not in ('NODE_OPTIONS','NODE_PATH')})
    require(result.returncode == 0 and result.stdout, '终端模块不匹配')
    return result.stdout

def scripts(z):
    """Only change the backend. Never copy the UI, a host profile or a private pairing."""
    updates = {}

    def patch(file, edits, redirects=(), libraries=(), ports=()):
        raw = z.read(file)
        changes = list(edits) + relocate(raw, *libraries) + parent(raw, *ports)
        changes.extend(paths(raw, [(i-1, '/tmp/codex-'+src, CACHE+'/'+dest)
                                   for i, src, dest in redirects]))
        updates[file] = apply(raw, changes)

    patch(APP+'entry.mjs', [
        (27803, 0, js('environment')),
        (28030, 0, "  '/data/app/bin',\n"),
        (28640, 119, "  const commands='/data/app/bin'\n"
         "  if(!['git','node','rg','bash'].every(n=>fs.existsSync(path.join(commands,n))))"
         "throw Error('Bundled commands unavailable')\n"),
        (28847, 366, ''),  # the installer creates the executable links
        (29286, 46, ''),
        (31347, 0, js('catalog')),
        (45505, 9, "(file==='scripts/browser-service.mjs'?4194304:1048576)"),
        (52251, 0, "(process.env.SHELL='/data/app/bin/bash.bin',"
         "process.env.CODEH_PACKAGED_SHELL_PATH='/data/app/bin/sh.bin',"),
        (52297, 0, ')'),
        (52690, 0, js('windows')+'\n'+startup()),
    ], libraries=(6683, 27485, 27762, 28221, 28593, 29812))

    ca = '&&typeof n.getCACertificates==="function"'
    api = 'pcDesktopApi??'
    patch(HOST+'app-server-host.js', [
        (0, 0, js('worker')), (669, 0, "NODE_OPTIONS??='--jitless'\n  env."),
        (903, 3, repr(LIB)), (792076, 5, local_tools()), (835241, 0, ca),
        (994741, 11, ''),  # unused Electron binding in the worker
        (1482741, 0, 'pcManagerDiagnostic(e);'), (1612342, 0, api)
    ], libraries=(2748, 797096, 803143, 1593991), ports=(1593326, 1593388, 1611790))
    patch(HOST+'worker.js', [
        (0, 0, js('worker')), (1169883, 0, '!pcMeta&&'), (1170498, 0, api)
    ], ports=(1169936, 1170108))

    patch(HOST+'early-bootstrap-12-7c13704caaf6358e.js', [
        (163192, 5, local_tools()), (212120, 0, ca),
        (224905, 0, 'if(l?.platform==="openharmony")return{desiredBundleVersion:null,'
         'installedBundleVersion:null,status:"unsupported"};')
    ])
    patch(HOST+'early-bootstrap-601-123723b3f74b8be0.js', [
        (880537, 0, '?.'),
        # Only optional Electron hooks use optional chaining. Mandatory denials stay.
        (2308338, 62, ''),
        (2308484, 0, 't.setPermissionPromptHandler?.(this.options.onPermissionPrompt),'),
        (2308503, 0, '?.'), (2308561, 0, '?.'),
        (2397272, 0, 'if(typeof e.setDownloadWarningHandler!=="function"){'
         'e.on("will-download",event=>{event.preventDefault()});return}'),
        (3545841, 0, 'if(e==="local"&&process.platform==="openharmony")'
         'return Promise.resolve({status:"unsupported",bundleVersion:null});'),
        (3549512, 0, 'if(process.platform==="openharmony")throw Error('
         '"当前鸿蒙移植包未提供可安装的桌面运行时。项目终端可直接使用内置的 Bash、Git 和 Node.js。");'),
        (3694086, 0, 'e==="haitai"&&typeof s.mcp_servers[e]?.url==="string"&&'
         r'/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(s.mcp_servers[e].url)?'
         '{enabled:!1,url:s.mcp_servers[e].url}:'),
        (3997036, 0, 'if(tT.qP(e.id)&&e.websocket_url==="wss://codex-cloud-backend.chatgpt.com/")'
         'return e.websocket_url;'),
        (4833801, 0, '.catch(async err=>{if(!["EACCES","ENOTSUP","EPERM","EXDEV"].includes(err?.code))'
         'throw err;await (0,H.copyFile)(i,e,require("node:fs").constants.COPYFILE_EXCL)})'),
        (4735962, 0, '(()=>{try{globalThis.__harmonyReleasedThread?.('
         'route=>eH&&tT.X3(route)?eG(route):null)}catch{}})(),'),
        (4875867, 0, js('host')+'if(e==="app-server-host"||e==="git")'
         'return launchLocalHost((0,n.join)(__dirname,t));')
    ], [(3788236, 'skydive-', 'sk-'), (4585403, 'app-tools', 'at'),
        (4822688, 'host-services-', 'hs-')], (458890, 459398, 460225, 461000, 462319))

    for filename, ipc, browser in [
        ('app-server-host-442-d30cc5894bc70594.js', 109362, 109637),
        ('app-server-host-699-32807453351f844d.js', 63945, 64220)
    ]:
        patch(HOST+filename, [], [(ipc, 'app-tools', 'at'), (browser, 'browser-use', 'br')])
    patch(HOST+'early-bootstrap-53-c5c94f90bfb1877f.js', [], [(27318, 'browser-use', 'br')])
    patch(BROWSER, [], [(347329, 'browser-use', 'br')])
    patch(APP+'pc-browser/plugins/codex-app-tools/pc-mcp.json', [], libraries=(69,))
    index = APP+'pc-browser/catalog.json'
    catalog = json.loads(z.read(index))
    catalog['browser']['previous'][SERVICE] = hashlib.sha256(z.read(BROWSER)).hexdigest()
    updates[index] = dump(catalog)
    name = APP+'node_modules/node-pty/lib/codeh-node-pty-fallback.js'
    updates[name] = terminal(z.read(name))
    return updates
