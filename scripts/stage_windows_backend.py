"""Stage a Windows x64 backend on a non-Windows builder in a fresh directory."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys
from urllib.request import urlretrieve
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("runtime_zip", type=Path)
    args = parser.parse_args()
    target = args.output.resolve()
    target.mkdir(parents=True, exist_ok=False)
    if not args.runtime_zip.exists():
        urlretrieve("https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip", args.runtime_zip)
    with ZipFile(args.runtime_zip) as archive:
        archive.extractall(target)
    runtime = [
        line.replace("uvicorn[standard]", "uvicorn")
        for line in (ROOT / "requirements.txt").read_text().splitlines()
        if line and not line.startswith("pyinstaller")
    ]
    subprocess.run([
        sys.executable, "-m", "pip", "install", "--no-compile", "--only-binary=:all:",
        "--target", str(target / "site-packages"), "--platform", "win_amd64",
        "--implementation", "cp", "--python-version", "3.12", *runtime,
    ], check=True)
    (target / "python312._pth").write_text("python312.zip\n.\nsite-packages\nimport site\n")
    shutil.copy2(ROOT / "backend_entry.py", target)
    for directory in ("backend", "core"):
        for source in (ROOT / directory).rglob("*.py"):
            dest = target / source.relative_to(ROOT)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, dest)


if __name__ == "__main__":
    main()
