from pathlib import Path
import tempfile
import sys
import unittest
from zipfile import ZipFile
import json

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import adapt as a
from patches import apply


class AdapterTests(unittest.TestCase):
    def test_overlap(self):
        self.assertEqual(apply(b'a--b', [(1, 2, 'x')]), b'axb')
        with self.assertRaises(ValueError):
            apply(b'abc', [(1, 1, 'x'), (1, 1, 'y')])
        with self.assertRaises(ValueError):
            apply(b'abc', [(3, 1, 'x')])

    def test_unknown(self):
        with tempfile.TemporaryDirectory() as td:
            f = Path(td)/'input.hap'
            f.write_bytes(b'not the reference')
            with self.assertRaises(ValueError):
                a.check_base(f)

    def test_relocation(self):
        lib = (a.LIB+'/electron.bin').encode() + b'\0'
        moved = a.node_path(lib)
        self.assertEqual(len(moved), len(lib))
        self.assertEqual(moved.rstrip(b'\0'), (a.BIN+'/electron.bin').encode())
        for bad in (b'', lib*2):
            with self.assertRaises(ValueError):
                a.node_path(bad)

    def test_private_tools(self):
        with tempfile.TemporaryDirectory() as td:
            path = Path(td)/'mock.hap'
            bins = a.KEEP + [a.ABI+x+'.bin' for x in ('node','git','rg','cli','pty','a','b')]
            with ZipFile(path, 'x') as z:
                for n, _ in a.hnp_files(bins):
                    z.writestr(n, (a.LIB+'/electron.bin').encode()+b'\0' if n.endswith('/node.bin') else b'x')
                z.writestr('module.json', a.dump({'app':{'bundleName':a.BUNDLE,'versionName':'0.4.21'},
                    'module':{'requestPermissions':[], 'executableBinaryPaths':[{'path':s} for s in bins]}}))
                z.writestr('pack.info', a.dump({'summary':{'modules':[{'deviceType':['2in1']}]},
                                              'packages':[{'deviceType':['2in1']}]}))
            with ZipFile(path) as z:
                targets=[]
                for n in ('a','b'):
                    h=Path(td)/n
                    a.build_tools(z,bins,h)
                    a.verify_tools(z,bins,h)
                    targets.append(a.sha(h))
                self.assertEqual(targets[0],targets[1])
                self.assertNotIn('pack.info',a.manifest(z,'desktop')[1])
                dual=a.manifest(z,'dual')[1]
                p=json.loads(dual['pack.info'])
                self.assertEqual(p['packages'][0]['deviceType'],['2in1','tablet'])
                self.assertEqual(json.loads(dual['module.json'])['module']['deviceTypes'],['2in1','tablet'])
                tampered=Path(td)/'b'
                with ZipFile(tampered,'a') as h:
                    h.writestr('extra', b'x')
                with self.assertRaises(ValueError):
                    a.verify_tools(z,bins,tampered)


if __name__ == '__main__':
    unittest.main()
