"""Reproducible offline builder. The user supplies the HAP. No network, install or signing."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZipInfo, BadZipFile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from patches import APP, BASE_SHA, BIN, BUNDLE, HNP, LIB, dump, require, scripts

VERSION = '0.6.0'
ABI = 'libs/arm64-v8a/'
KEEP = [ABI + tool + '.bin' for tool in ('electron', 'sh', 'bash')]
ASSETS = ('icudtl.dat', 'snapshot_blob.bin', 'v8_context_snapshot.bin')
PROFILES = {'desktop': ['2in1'], 'dual': ['2in1', 'tablet']}
FILES = {'desktop': 'ChatGPT-Desktop.hap', 'dual': 'ChatGPT-Tablet.hap'}
BLOCK = 1024 * 1024


def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def item(name, mode=0o100644):
    x = ZipInfo(name, date_time=(2024, 1, 1, 0, 0, 0))
    x.create_system = 3
    x.external_attr = mode << 16
    if name.endswith('/'):
        x.external_attr |= 16
    return x


def copy(z, src, dest, info):
    with z.open(src) as a, dest.open(info, 'w') as b:
        shutil.copyfileobj(a, b, BLOCK)


def identical(z, src, w, dst):
    require(z.getinfo(src).file_size == w.getinfo(dst).file_size, '长度不符 '+src)
    with z.open(src) as a, w.open(dst) as b:
        while True:
            piece = a.read(BLOCK)
            require(piece == b.read(BLOCK), '内容不符 '+src)
            if not piece:
                return


def check_base(path):
    require(path.is_file() and not path.is_symlink() and path.suffix.lower() == '.hap',
            '输入必须是本地普通 HAP 文件')
    require(path.stat().st_size < 3 * 1024**3 and sha(path) == BASE_SHA,
            '仅支持散列匹配的 0.4.21 原包。拒绝未知版本及重复适配。')


def manifest(z, profile):
    meta = json.loads(z.read('module.json'))
    require(meta['app']['bundleName'] == BUNDLE and meta['app']['versionName'] == '0.4.21',
            '应用身份不匹配')
    mod = meta['module']
    binaries = [x['path'] for x in mod['executableBinaryPaths']]
    require(len(binaries) == len(set(binaries)) == 10 and HNP not in z.namelist(), '工具数量异常')
    require(set(binaries) == {x for x in z.namelist() if x.startswith(ABI) and x.endswith('.bin')},
            '二进制清单异常')
    mod['executableBinaryPaths'] = [{'path': x} for x in KEEP]
    mod['hnpPackages'] = [{'package': 'codeh.hnp', 'type': 'private'}]
    mod['deviceTypes'] = PROFILES[profile]
    changes = {'module.json': dump(meta)}
    if profile != 'desktop':
        pack = json.loads(z.read('pack.info'))
        for row in pack['summary']['modules'] + pack['packages']:
            require(row['deviceType'] == ['2in1'], '设备声明变化')
            row['deviceType'] = PROFILES[profile]
        changes['pack.info'] = dump(pack) + b'\n'
    return binaries, changes


def hnp_config(bins):
    links = [{'source': 'bin/' + Path(src).name, 'target': link}
             for src in bins for link in (Path(src).name, Path(src).stem)]
    require(len({x['target'] for x in links}) == len(links), '重复命令')
    return dump({'type': 'hnp-config', 'name': 'codeh', 'version': '0.4.21.7',
                 'install': {'links': links}})


def node_path(data):
    before, after = [(x+'/electron.bin').encode()+b'\0' for x in (LIB, BIN)]
    require(data.count(before) == 1 and len(after) < len(before), 'Node 路径不匹配')
    return data.replace(before, after.ljust(len(before), b'\0'))


def hnp_files(bins):
    return [(f'resources/resfile/{x}', 'codeh/bin/'+x) for x in ASSETS] + [
        (x, 'codeh/bin/'+Path(x).name) for x in bins]


def build_tools(z, bins, output):
    with ZipFile(output, 'x') as h:
        for name in ('codeh/', 'codeh/bin/'):
            h.writestr(item(name, 0o40755), b'')
        h.writestr(item('codeh/hnp.json'), hnp_config(bins))
        for src, dst in hnp_files(bins):
            target = item(dst, 0o100755 if src in bins else 0o100644)
            if src == ABI+'node.bin':
                h.writestr(target, node_path(z.read(src)))
            else:
                copy(z, src, h, target)


def verify_tools(z, bins, artifact):
    with ZipFile(artifact) as h:
        require(h.namelist() == ['codeh/', 'codeh/bin/', 'codeh/hnp.json'] +
                [dst for _, dst in hnp_files(bins)], '私有工具包清单不符')
        require(h.read('codeh/hnp.json') == hnp_config(bins), '命令链接不符')
        for src, dst in hnp_files(bins):
            if src in bins:
                require(h.getinfo(dst).external_attr >> 16 == 0o100755, '工具权限不符')
            if src == ABI+'node.bin':
                require(h.read(dst) == node_path(z.read(src)), 'Node 工具不符')
            else:
                identical(z, src, h, dst)


def syntax_check(changes):
    node = shutil.which('node')
    require(node is not None, '需要 Node.js 提供语法检查')
    for name, blob in changes.items():
        if name.endswith('.json'):
            json.loads(blob)
            continue
        target = 'module' if name.endswith('.mjs') else 'commonjs'
        # Check syntax on stdin. Do not run the supplied application.
        check = subprocess.run([node, '--check', '--input-type='+target], input=blob,
                               env={k: v for k, v in os.environ.items()
                                    if k.upper() not in ('NODE_OPTIONS', 'NODE_PATH')},
                               capture_output=True, timeout=45)
        require(check.returncode == 0, '语法校验失败 '+name)


def entries(z, bins):
    omit = set(bins) - set(KEEP)
    return [y for y in z.infolist() if y.filename not in omit]


def build(z, bins, changes, hnp, path):
    with ZipFile(path, 'x') as w:
        for old in entries(z, bins):
            name = old.filename
            target = item(name)
            target.external_attr = old.external_attr
            target.create_system = old.create_system
            if name in changes:
                w.writestr(target, changes[name])
            else:
                copy(z, name, w, target)
            # ZipFile adds a Unix mode to zero-attribute entries on write.
            target.external_attr = old.external_attr
        with hnp.open('rb') as src, w.open(item(HNP), 'w') as dst:
            shutil.copyfileobj(src, dst, BLOCK)


def validate(z, path, profile, code):
    bins, metadata = manifest(z, profile)
    expected = {**metadata, **code}
    same = views = notices = 0
    with ZipFile(path) as w:
        require(w.namelist() == [x.filename for x in entries(z, bins)] + [HNP],
                '候选包文件列表或次序不符')
        for info in entries(z, bins):
            name = info.filename
            require(w.getinfo(name).external_attr == info.external_attr, '文件属性变化 '+name)
            if name in expected:
                require(w.read(name) == expected[name], '适配结果异常 '+name)
            else:
                identical(z, name, w, name)
                same += 1
                views += int(name.startswith(APP+'webview/'))
                notices += int(name.startswith(APP+'third-party-notices/'))
        m = json.loads(w.read('module.json'))
        src = json.loads(z.read('module.json'))
        require(m['app'] == src['app'] and m['module']['requestPermissions'] ==
                src['module']['requestPermissions'], '应用身份或权限变化')
        pack = json.loads(w.read('pack.info'))
        require(all(r['deviceType'] == PROFILES[profile] for r in
                    pack['summary']['modules'] + pack['packages']), '设备声明不同步')
        with w.open(HNP) as f:
            verify_tools(z, bins, f)
        with w.open(HNP) as f:
            hnp_digest = hashlib.file_digest(f, 'sha256').hexdigest()
    return dict(profile=profile, adapter=VERSION, source=BASE_SHA, sha256=sha(path),
                bundle=BUNDLE, version=m['app']['versionName'], code=m['app']['versionCode'],
                devices=PROFILES[profile], permissionsUnchanged=True, appUnchanged=True,
                unchangedEntries=same, unchangedWebviewEntries=views, notices=notices,
                toolCount=len(bins), hnpSha256=hnp_digest, changed=sorted(expected),
                signed=False, deviceTested=False)


def run(args):
    source = args.original.absolute()
    check_base(source)
    print('0.4.21 原包匹配。正在检查后台脚本。', flush=True)
    with ZipFile(source) as z:
        code = scripts(z)
        syntax_check(code)
        if args.verify:
            require(args.profile != 'all', '复核单个 HAP 时请指定 --profile desktop 或 dual')
            print(json.dumps(validate(z, args.verify, args.profile, code), indent=2))
            return
        out = args.output.absolute()
        require(not out.exists(), '输出路径已存在，请指定一个新目录。原文件不会被覆盖。')
        out.parent.mkdir(parents=True, exist_ok=True)
        profiles = list(PROFILES) if args.profile == 'all' else [args.profile]
        require(shutil.disk_usage(out.parent).free > (2+len(profiles))*1024**3,
                '请预留足够的工作空间，构建两份需 4 GiB')
        with tempfile.TemporaryDirectory(prefix='hap-', dir=out.parent) as tmp:
            tools = Path(tmp)/'codeh.hnp'
            stage = Path(tmp)/'out'
            stage.mkdir()
            bins, _ = manifest(z, 'desktop')
            build_tools(z, bins, tools)
            for profile in profiles:
                _, changes = manifest(z, profile)
                target = stage/FILES[profile]
                build(z, bins, {**changes, **code}, tools, target)
                print('逐项核对', target.name, flush=True)
                report = validate(z, target, profile, code)
                require(report['hnpSha256'] == sha(tools), '工具包不一致')
                target.with_suffix('.json').write_text(json.dumps(report, indent=2)+'\n', 'utf8')
                print(target.name, report['sha256'], flush=True)
            check_base(source)
            require(not out.exists(), '输出目录冲突')
            stage.rename(out)
    print('本地构建和校验完成。未签名、未安装、未上传真机。', out)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('original', type=Path)
    ap.add_argument('--profile', choices=[*PROFILES, 'all'], default='all')
    ap.add_argument('-o', '--output', type=Path, default=Path('dist'))
    ap.add_argument('--verify', type=Path, help='recheck one generated unsigned HAP')
    args = ap.parse_args()
    try:
        run(args)
    except (OSError, ValueError, KeyError, BadZipFile, subprocess.SubprocessError) as exc:
        print('未通过：', str(exc)[:200], file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
