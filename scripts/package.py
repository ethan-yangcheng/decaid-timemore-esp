#!/usr/bin/env python3
"""Produce a Decaid ZIP with exactly one top-level plugin directory."""
import hashlib
import json
from pathlib import Path
import zipfile

root = Path(__file__).resolve().parent.parent
folder = root / 'timemore-esp.reaplugin'
manifest = json.loads((folder / 'manifest.json').read_text())
assert manifest['id'] == folder.name
assert manifest['apiVersion'] == 1
assert (folder / 'plugin.js').is_file()
output = root / 'dist'
output.mkdir(exist_ok=True)
destination = output / f"{folder.name}-{manifest['version']}.zip"
def add(archive, source, name):
    # Reproducible ZIP: identical source produces the same checksum in local/CI builds.
    info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o100644 << 16
    info.create_system = 3
    archive.writestr(info, source.read_bytes())


with zipfile.ZipFile(destination, 'w', zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(folder.rglob('*')):
        if path.is_file():
            add(archive, path, str(path.relative_to(root)))
    add(archive, root / 'LICENSE', folder.name + '/LICENSE')
    add(archive, root / 'README.zh-CN.md', folder.name + '/README.zh-CN.md')
with zipfile.ZipFile(destination) as archive:
    assert {name.split('/')[0] for name in archive.namelist()} == {folder.name}
    assert json.loads(archive.read(folder.name + '/manifest.json')) == manifest
digest = hashlib.sha256(destination.read_bytes()).hexdigest()
destination.with_suffix('.zip.sha256').write_text(digest + '  ' + destination.name + '\n')
print(destination)
print('SHA256', digest)
