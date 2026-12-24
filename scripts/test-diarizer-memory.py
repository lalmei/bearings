"""Apple silicon integration regression. Run after setup-bearings-nemotron.sh."""
import json
import pathlib
import re
import subprocess
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
HELPER = ROOT / "frontend/src-tauri/binaries/bearings-diarizer-aarch64-apple-darwin"
MODELS = pathlib.Path.home() / "Library/Application Support/com.terreaux.bearings/nemotron-3"
SECONDS = 2 * 3600


def footprint(pid):
    summary = subprocess.check_output(["vmmap", "-summary", str(pid)], text=True, timeout=60)
    match = re.search(r"Physical footprint:\s*([0-9.]+)([KMGT])", summary)
    if not match:
        raise RuntimeError("Could not measure the helper footprint")
    return float(match[1]) * 1024 ** ("KMGT".index(match[2]) - 1)


def check(mode, directory):
    turns = directory / "turns.json"
    command = [HELPER, mode, MODELS]
    if mode == "--final":
        command.append(turns)
    with tempfile.TemporaryFile() as windows, subprocess.Popen(
        command, stdin=subprocess.PIPE, stdout=windows
    ) as child:
        try:
            # Different Core ML execution backends have different fixed costs.
            # Measure growth after warmup, including compressed pages. The old
            # input buffer alone retained another 403 MiB between 10 and 120 min.
            block = bytes(38_400)
            child.stdin.write(block[:1])
            samples = []
            for i in range(1, SECONDS * 10 // 6 + 1):
                child.stdin.write(block[1:] if i == 1 else block)
                if i in (1000, 6000, 12000):
                    child.stdin.flush()
                    samples.append(footprint(child.pid))
                    print(f"{mode} {i // 100} min: {samples[-1]:.1f} MiB", flush=True)
            child.stdin.close()
            assert child.wait(timeout=120) == 0
            assert max(samples) - samples[0] < 96, samples
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()
        if mode == "--live":
            windows.seek(0)
            end = 0
            for line in windows:
                window = json.loads(line)
                assert end < window["end"] <= end + 2.561
                end = window["end"]
            assert abs(end - SECONDS) < 0.02
        else:
            assert json.loads(turns.read_text()) == []


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as directory:
        for mode in ("--live", "--final"):
            check(mode, pathlib.Path(directory))
