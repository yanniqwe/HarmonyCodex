"""Optional shortcut target for Windows. No registration or network changes."""
from pathlib import Path
import subprocess
import shutil
import os

if __name__=='__main__' and os.name=='nt':
    node=shutil.which('node.exe')
    if node:
        subprocess.run([node,Path(__file__).resolve().with_name('session.cjs'),'resume'],
                       stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                       creationflags=subprocess.CREATE_NO_WINDOW)
