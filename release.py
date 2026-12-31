"""Signs the package and packs it for central.sonatype.com/publishing.   GNUPGHOME=... python3 release.py <key id>"""
import hashlib, re, subprocess, sys, tempfile, zipfile
from pathlib import Path

HERE = Path(__file__).parent
subprocess.run([sys.executable, str(HERE / 'build.py')], check=True)
version = re.search(r'<version>(.*?)</version>', (HERE / 'pom.xml').read_text())[1]
name = f'automatio-xwiki-{version}'
folder = f'io/github/automatio-co/automatio-xwiki/{version}/'


def jar(path, files):
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as out:
        out.writestr('META-INF/MANIFEST.MF', 'Manifest-Version: 1.0\n\n')
        for one in files:
            out.write(one, one.relative_to(HERE))


with tempfile.TemporaryDirectory() as work:
    work = Path(work)
    (work / f'{name}.xar').write_bytes((HERE / 'dist' / f'{name}.xar').read_bytes())
    (work / f'{name}.pom').write_bytes((HERE / 'pom.xml').read_bytes())
    jar(work / f'{name}-sources.jar', [*sorted((HERE / 'pages').iterdir()), HERE / 'build.py', HERE / 'LICENSE', HERE / 'README.md'])
    jar(work / f'{name}-javadoc.jar', [HERE / 'README.md', HERE / 'LICENSE'])
    with zipfile.ZipFile(HERE / 'dist' / f'{name}-bundle.zip', 'w', zipfile.ZIP_DEFLATED) as bundle:
        for file in sorted(work.iterdir()):
            subprocess.run(['gpg', '--batch', '--yes', '--local-user', sys.argv[1], '-ab', str(file)], check=True)
            bundle.write(file, folder + file.name)
            bundle.write(f'{file}.asc', folder + file.name + '.asc')
            for kind in ('md5', 'sha1'):
                bundle.writestr(folder + file.name + '.' + kind, hashlib.new(kind, file.read_bytes()).hexdigest())
print(HERE / 'dist' / f'{name}-bundle.zip')
