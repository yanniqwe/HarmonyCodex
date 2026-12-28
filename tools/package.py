"""Allowlisted source distribution. Never recurse into an entire work tree."""
import argparse
import hashlib
from pathlib import Path
import re
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
LIST = {
    '': '.gitattributes .gitignore LICENSE README.md SOURCES.md adapt.py patches.py build.cmd',
    'runtime': 'catalog.js environment.js host.js worker.js windows.js resume.js terminal.cjs terminal-patch.cjs',
    'pointer': ('App.cs Ble.cs Engine.cs Hotspot.cs KeyboardTests.cs Keys.cs MakeIcon.cs Pace.cs '
                'Profile.cs Recovery.cs PadInput.cs TextBridge.cs ClipboardLink.cs ClipboardTests.cs Tests.cs Usb.cs ResidentTests.cs motion.py build.ps1 README.md'),
    'pointer/tests': 'bluetooth.mjs companion.mjs clipboard.mjs interop.mjs',
    'pointer/harmony': '.gitignore build-profile.json5 hvigorfile.ts oh-package.json5',
    'pointer/harmony/AppScope': 'app.json5',
    'pointer/harmony/AppScope/resources/base/element': 'string.json',
    'pointer/harmony/AppScope/resources/base/media': 'pointer.svg',
    'pointer/harmony/entry': 'build-profile.json5 hvigorfile.ts oh-package.json5',
    'pointer/harmony/entry/src/main': 'module.json5',
    'pointer/harmony/entry/src/main/ets/bluetooth': 'LinkGuard.ets Recovery.ts',
    'pointer/harmony/entry/src/main/ets/bridge': 'Companion.ets Protocol.ts',
    'pointer/harmony/entry/src/main/ets/entryability': 'EntryAbility.ets',
    'pointer/harmony/entry/src/main/ets/pages': 'Index.ets',
    'pointer/harmony/entry/src/main/resources/base/element': 'color.json string.json',
    'pointer/harmony/entry/src/main/resources/base/profile': 'main_pages.json',
    'pointer/harmony/hvigor': 'hvigor-config.json5',
    'exchange': 'link.cjs mail.cjs pair.py jobs.cjs diagnostics.cjs codex.cjs text-files.cjs clip.cjs products.cjs rounds.cjs center.py inbox.py control.py login.py compute.cjs schedule.cjs parts.cjs video.cjs progress.cjs session.cjs README.md',
    'tests': 'test_adapter.py exchange.py runtime.cjs jobs.cjs windows.cjs inbox.py motion.py rounds.cjs session.py schedule.cjs continuity.cjs',
    'npu': 'build.ps1 README.md',
    'npu/lab/AppScope': 'app.json5',
    'npu/lab/AppScope/resources/base/element': 'string.json',
    'npu/lab/AppScope/resources/base/media': 'icon.svg',
    'npu/lab': 'build-profile.json5 hvigorfile.ts oh-package.json5',
    'npu/lab/entry': 'build-profile.json5 hvigorfile.ts oh-package.json5',
    'npu/lab/entry/src/main/cpp': 'module.c probe.c',
    'npu/lab/entry/src/main/cpp/types/libduonnrt': 'Index.d.ts oh-package.json5',
    'npu/lab/entry/src/main/ets/entryability': 'EntryAbility.ets',
    'npu/lab/entry/src/main/ets/pages': 'Index.ets',
    'npu/lab/entry/src/main': 'module.json5',
    'npu/lab/entry/src/main/resources/base/element': 'color.json',
    'npu/lab/entry/src/main/resources/base/profile': 'main_pages.json',
    'npu/lab/hvigor': 'hvigor-config.json5',
    'media': 'README.md build.ps1 check.html reference.py',
    'media/lab/AppScope': 'app.json5',
    'media/lab/AppScope/resources/base/element': 'color.json string.json',
    'media/lab/AppScope/resources/base/media': 'icon.svg',
    'media/lab': 'build-profile.json5 hvigorfile.ts oh-package.json5',
    'media/lab/entry': 'build-profile.json5 hvigorfile.ts oh-package.json5',
    'media/lab/entry/src/main/cpp': 'lab.c',
    'media/lab/entry/src/main/cpp/types/liblab': 'index.d.ts oh-package.json5',
    'media/lab/entry/src/main/ets/entryability': 'LabAbility.ets',
    'media/lab/entry/src/main/ets/pages': 'Index.ets',
    'media/lab/entry/src/main': 'module.json5',
    'media/lab/entry/src/main/resources/base/profile': 'main_pages.json',
    'media/lab/hvigor': 'hvigor-config.json5',
    'network': 'README.md check.py test_check.py',
    'tools': 'doctor.cjs staging.cjs package.py',
}
# Split some literals to keep this file scannable by the same rules.
FORBIDDEN = re.compile(
    r'(?i)-----BEGIN [A-Z ]*(?:PRIVATE KEY|CERTIFICATE)-----|'
    r'\b[A-Z]:[\\/](?:users|projects|program files|codex|work)[\\/]|'
    r'\bVID_[0-9a-f]{4}&PID_[0-9a-f]{4}|'
    r'(?:^|[\s"=])(?:sk-[a-zA-Z0-9_-]{20,}|ghp_[a-zA-Z0-9]{20,})|'
    r'\b[0-9a-f]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\b|'
    r'(?<![\w])(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b')
def gather():
    entries={}
    for sub, names in LIST.items():
        for name in names.split():
            f=ROOT/sub/name
            if not f.is_file() or f.is_symlink() or f.resolve()!=f:
                raise ValueError('Unexpected source '+name)
            raw=f.read_bytes()
            if b'\0' in raw or len(raw)>128*1024 or FORBIDDEN.search(raw.decode('utf8')):
                raise ValueError('Manual review required for '+name)
            data=raw.replace(b'\r\n',b'\n')
            if name.endswith('.cmd'):
                data=data.replace(b'\n',b'\r\n')
            entries[f.relative_to(ROOT).as_posix()]=data
    return entries


def create(dst):
    files=gather()
    with ZipFile(dst,'x') as z:
        for name, data in sorted(files.items()):
            item=ZipInfo('HarmonyCodex/'+name,(2024,1,1,0,0,0))
            item.create_system=3
            item.external_attr=0o100644<<16
            z.writestr(item,data,compress_type=ZIP_DEFLATED,compresslevel=9)
    with ZipFile(dst) as z:
        if len(z.infolist())!=len(files) or z.testzip() is not None:
            raise ValueError('Archive check failed')
        for name, data in files.items():
            if z.read('HarmonyCodex/'+name)!=data:
                raise ValueError(name)
    print(len(files),'files / SHA-256',hashlib.sha256(dst.read_bytes()).hexdigest())


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('zip',type=Path)
    create(parser.parse_args().zip)
