"""Build the local PurismCore verification CLI. No network, SDK or VTS access."""
from pathlib import Path
import os
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
WORK = ROOT.parent / "work"
WORK.mkdir(parents=True, exist_ok=True)
OUTPUT = "purism_harness.exe"  # same path on all platforms
files = [ROOT / "purism_harness.c", *sorted((ROOT / "src").glob("*.c"))]
includes = [ROOT / "include", ROOT / "src"]
defines = ["PSM_COMPAT_VERSION=0x05010000L", 'PSM_GIT_HASH="local"']


def vc_environment():
    if os.environ.get("INCLUDE") and os.environ.get("LIB") and shutil.which("cl"):
        return os.environ
    roots = list(Path(shutil.which("cl")).parents) if shutil.which("cl") else []
    vswhere = Path(os.environ.get("ProgramFiles(x86)", "")) / "Microsoft Visual Studio/Installer/vswhere.exe"
    if vswhere.is_file():
        installation = subprocess.check_output(
            [vswhere, "-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
             "-property", "installationPath", "-utf8"], encoding="utf-8"
        ).strip()
        if installation:
            roots.append(Path(installation) / "VC")
    for parent in roots:
        init = parent / "Auxiliary/Build/vcvars64.bat"
        if init.is_file():
            lines = subprocess.check_output(
                 'cmd.exe /d /u /c call "%LOCAL_VCVARS%" >nul && set',
                env={**os.environ, "LOCAL_VCVARS": str(init)}, encoding="utf-16-le", cwd=WORK
            )
            return {k: v for line in lines.splitlines() if "=" in line
                    for k, v in [line.split("=", 1)] if k}
    sys.exit("Install MSVC x64 C++ Build Tools, or run in an x64 Native Tools command prompt.")


if sys.platform == "win32":
    env = vc_environment()
    compiler = shutil.which("cl", path=next(v for k, v in env.items() if k.upper() == "PATH"))
    cmd = [compiler, "/nologo", "/O2", "/std:c11", "/utf-8", *("/D" + d for d in defines),
           *("/I" + str(d) for d in includes), *files, "/Fe:" + OUTPUT]
else:
    env = os.environ
    cmd = [os.environ.get("CC", "cc"), "-std=c11", "-O2", "-D_POSIX_C_SOURCE=200809L", "-D_DEFAULT_SOURCE",
           *("-D" + d for d in defines), *("-I" + str(d) for d in includes), *files, "-lm", "-o", OUTPUT]
subprocess.run(cmd, env=env, cwd=WORK, check=True)
