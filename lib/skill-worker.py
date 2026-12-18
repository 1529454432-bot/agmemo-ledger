"""Run the reviewed Gemini CLI and its browser host from the same snapshot."""

import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import sys


def verified_root():
    # A desktop launch can be delayed. Recheck the exact release digest before
    # importing bridge code, using the same file order as skill-release.mjs.
    root = Path.cwd().resolve(strict=True)
    if (root.parent.name != "skill-releases" or root.parent.parent.name != ".private"
            or not re.fullmatch("[a-f0-9]{64}", root.name)):
        raise SystemExit(2)
    if {p.name for p in root.iterdir()} != {"run_bridge.py", "gemini_worker.py", "gemini_delegate", ".agents"}:
        raise SystemExit(2)
    files = []
    remaining = 8 * 1024 * 1024

    def add(name):
        nonlocal remaining
        file = root / name
        stat = file.lstat()
        if (file.is_symlink() or file.resolve(strict=True) != file or not file.is_file()
                or stat.st_nlink != 1 or stat.st_size > min(remaining, 1024 * 1024)):
            raise SystemExit(2)
        remaining -= stat.st_size
        files.append([name, hashlib.sha256(file.read_bytes()).hexdigest()])

    add("run_bridge.py")
    modules = root / "gemini_delegate"
    for file in sorted(modules.iterdir(), key=lambda item: item.name):
        if len(files) > 128 or file.suffix.lower() not in (".py", ".js"):
            raise SystemExit(2)
        add("gemini_delegate/" + file.name)
    add("gemini_worker.py")
    for skill in ("codex-secondary", "gemini-web-delegate"):
        add(".agents/skills/" + skill + "/SKILL.md")
    digest = hashlib.sha256(json.dumps(files, separators=(",", ":")).encode()).hexdigest()
    if digest != root.name:
        raise SystemExit(2)
    return root


def main():
    if not sys.flags.isolated or not sys.dont_write_bytecode or len(sys.argv) not in (3, 4):
        raise SystemExit(2)
    scope, command = sys.argv[1:3]
    if not re.fullmatch("[a-f0-9]{64}", scope):
        raise SystemExit(2)
    host = command == "host"
    if host:
        if len(sys.argv) != 4 or sys.argv[3] not in ("msedge", "chrome"):
            raise SystemExit(2)
        # The Windows desktop launcher inherits its own environment. Keep the
        # same minimal runtime inputs as the CLI, even for a long-lived host.
        allowed = {
            "PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "PROGRAMFILES",
            "PROGRAMFILES(X86)", "PROGRAMDATA", "PROCESSOR_ARCHITECTURE", "COMSPEC",
            "USERPROFILE", "LOCALAPPDATA", "APPDATA", "HOMEDRIVE", "HOMEPATH",
            "USERDOMAIN", "USERNAME", "HOME", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL",
            "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "HTTP_PROXY", "HTTPS_PROXY",
            "NO_PROXY", "ALL_PROXY",
        }
        for name in list(os.environ):
            if name.upper() not in allowed:
                del os.environ[name]
        os.environ["GWD_BROWSER"] = sys.argv[3]
    elif len(sys.argv) != 3 or command not in ("ask", "metrics", "warmup", "shutdown"):
        raise SystemExit(2)
    root = verified_root()
    sys.path.insert(0, str(root))
    from gemini_delegate import worker

    if Path(worker.__file__).resolve() != root / "gemini_delegate" / "worker.py":
        raise SystemExit(2)
    directory = worker.location()
    worker.location = lambda: directory.with_name(directory.name + "-am-" + scope)

    def launch():
        # The reviewed interpreter lives outside the immutable snapshot.
        # Preserve the bridge's desktop lifetime and dedicated profile lock.
        import pythoncom
        from win32com.client import Dispatch

        browser, executable = worker.find_browser()
        if not executable or browser not in ("msedge", "chrome"):
            raise worker.BridgeError("browser_missing")
        args = ["-I", "-B", str(Path(__file__).resolve()), scope, "host", browser]
        pythoncom.CoInitialize()
        try:
            desktop = Dispatch("Shell.Application").Windows().FindWindowSW(0, 0, 8, 0, 1)
            desktop.Document.Application.ShellExecute(
                sys.executable, subprocess.list2cmdline(args), str(root), "open", 0
            )
        finally:
            pythoncom.CoUninitialize()

    worker.launch = launch
    script = root / ("gemini_worker.py" if host else "run_bridge.py")
    sys.argv = [str(script), sys.argv[3] if host else command]
    runpy.run_path(str(script), run_name="__main__")


if __name__ == "__main__":
    main()
