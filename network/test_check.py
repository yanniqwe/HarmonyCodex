"""Offline tests. Never connect to a phone or a public website."""
from pathlib import Path
import runpy, unittest
from unittest.mock import patch
import subprocess, ssl

check=runpy.run_path(str(Path(__file__).with_name('check.py')))
class LinkTest(unittest.TestCase):
    def test_virtual(self):
        for x in ('198.18.0.1','198.19.255.255'):
            self.assertEqual(check['address_kind'](x),'virtual-range')
        self.assertNotEqual(check['address_kind']('198.20.0.1'),'virtual-range')
        self.assertEqual(check['address_kind']('bad'),'unknown')

    def test_one_device(self):
        def devices(_exe,*args,**kwargs):
            return 'abc USB Connected\n123 TCP Connected\n456 TCP Offline'
        with patch.dict(check['only_device'].__globals__,hdc=devices):
            self.assertEqual(check['only_device']('explicit'),'abc')
            self.assertEqual(check['only_device']('explicit','TCP'),'123')
        for text in ('','1 USB Offline','1 USB Connected\n2 USB Connected'):
            with patch.dict(check['only_device'].__globals__,hdc=lambda *a:text):
                with self.assertRaises(ValueError):check['only_device']('explicit')

    def test_tablet(self):
        mock=['0','1 SSL','124','1 response 403','1','1 bad address']
        records='\n'.join(h+' virtual-range '+v for h,v in zip(check['SITES'].values(),mock))
        with patch.dict(check['tablet_test'].__globals__,hdc=lambda *a,**kw:records,only_device=lambda *a:'paired'):
            vals=check['tablet_test']('explicit')
            self.assertEqual([r['stage'] for r in vals],['download-ok','TLS','timeout','response','unknown','DNS'])
            self.assertEqual(vals[3]['http'],403)
            self.assertNotIn('已取到网页',check['classify'](vals[3]))

    def test_ambiguous(self):
        with patch.dict(check['tablet_test'].__globals__,hdc=lambda *a,**kw:'some private exception',only_device=lambda *a:'paired'):
            rows=check['tablet_test']('explicit')
        self.assertTrue(all(r['stage']=='unknown' for r in rows))
        self.assertNotIn('private',str(rows))

    def test_tls_error(self):
        with patch('socket.getaddrinfo',return_value=[(0,0,0,0,('198.18.0.1',443))]),patch('socket.create_connection'),patch('ssl.create_default_context')as ctx:
            ctx.return_value.wrap_socket.side_effect=ssl.SSLCertVerificationError()
            result=check['host_test'](('demo','example.invalid'))
        self.assertEqual(result['error'],'certificate')
        self.assertEqual(result['stage'],'TLS')

    def test_ip_not_stored(self):
        with patch('socket.getaddrinfo',return_value=[(0,0,0,0,('198.19.0.9',443))]),patch('socket.create_connection',side_effect=TimeoutError('network secret')):
            result=check['host_test'](('demo','example.invalid'))
        self.assertEqual(result['stage'],'TCP')
        self.assertNotIn('198.19.0.9',str(result))
        self.assertNotIn('network secret',str(result))

    def test_opt_in(self):
        with patch('sys.argv',['check.py']),patch('socket.getaddrinfo') as dns,patch.object(subprocess,'run') as proc,patch('argparse.ArgumentParser.print_help'):
            check['main']()
            dns.assert_not_called()
            proc.assert_not_called()
    def test_target_changes(self):
        with patch.dict(check['tablet_test'].__globals__,only_device=lambda *a:'next'),patch.object(subprocess,'run') as proc:
            with self.assertRaises(ValueError):
                check['tablet_test']('fake','TCP','original')
            proc.assert_not_called()

    def test_repeated(self):
        import tempfile, json
        run=check['main']
        with tempfile.TemporaryDirectory() as td:
            output=Path(td)/'report.json'
            args=['check.py','--probe','--repeat','3','--interval','10','--out',str(output)]
            with patch('sys.argv',args),patch('time.sleep') as sleep,patch('builtins.print'),patch.dict(run.__globals__,measure=lambda *a:{'pc':[{'site':'web-a','stage':'response','http':200}]}):
                run()
                self.assertEqual(len(json.loads(output.read_text('utf8'))['rounds']),3)
                self.assertEqual(sleep.call_count,2)
                sleep.assert_called_with(10)

if __name__=='__main__':
    unittest.main()
