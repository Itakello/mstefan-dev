"""Extract the credential-free, prebuilt Workshop as inert files, never run it."""
import pathlib
import stat
import sys
import zipfile

root = pathlib.Path(sys.argv[1])
root.mkdir(mode=0o700)
with zipfile.ZipFile(sys.argv[2]) as archive:
    entries = archive.infolist()
    if len(entries) > 5000 or sum(entry.file_size for entry in entries) > 200 * 1024 * 1024:
        raise ValueError('Chromatic artifact expansion limit')
    seen = set()
    for entry in entries:
        path = pathlib.PurePosixPath(entry.filename)
        mode = entry.external_attr >> 16
        if (path.is_absolute() or not path.parts or '..' in path.parts or '\\' in entry.filename
                or any(part.startswith('.') or part == 'node_modules' for part in path.parts)
                or stat.S_ISLNK(mode) or entry.filename in seen):
            raise ValueError('Unsafe Chromatic artifact path')
        seen.add(entry.filename)
        if path.parts[0] != 'workshop' and not (
                entry.is_dir() and entry.filename in ('playwright/', 'playwright/evidence/')
                or entry.filename == 'playwright/evidence/metadata.json'):
            raise ValueError('Unexpected Chromatic artifact entry')
        target = root.joinpath(*path.parts)
        if entry.is_dir():
            target.mkdir(parents=True, exist_ok=True)
        else:
            if stat.S_IFMT(mode) not in (0, stat.S_IFREG):
                raise ValueError('Non-regular Chromatic artifact entry')
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry) as source, target.open('xb') as destination:
                while chunk := source.read(1024 * 1024):
                    destination.write(chunk)
