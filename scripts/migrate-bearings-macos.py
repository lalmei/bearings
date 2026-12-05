#!/usr/bin/env python3
"""Prepare new Bearings folders while retaining the original files for verification."""

import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile


def relocated(value, old_root, new_root):
    if not isinstance(value, str):
        return value
    relative = Path(value)
    if not relative.is_relative_to(old_root):
        return value
    return str(new_root / relative.relative_to(old_root))


def update_json(path, keys, old_root, new_root, section=None):
    if not path.is_file():
        return
    document = json.loads(path.read_text())
    values = document.get(section, {}) if section else document
    for key in keys:
        if key in values:
            values[key] = relocated(values[key], old_root, new_root)
    path.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n")


def update_profile(staging, old_recordings, new_recordings):
    update_json(
        staging / "recording_preferences.json",
        ("save_folder",),
        old_recordings,
        new_recordings,
        section="preferences",
    )
    database = staging / "meeting_minutes.sqlite"
    if not database.is_file():
        return
    with sqlite3.connect(database) as connection:
        if connection.execute("PRAGMA quick_check").fetchone() != ("ok",):
            raise RuntimeError("The copied meeting database did not pass its integrity check.")
        tables = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meetings'"
        ).fetchone()
        if tables:
            for meeting_id, folder in connection.execute("SELECT id, folder_path FROM meetings"):
                new_folder = relocated(folder, old_recordings, new_recordings)
                if folder != new_folder:
                    connection.execute(
                        "UPDATE meetings SET folder_path = ? WHERE id = ?",
                        (new_folder, meeting_id),
                    )


def main():
    running = subprocess.run(
        ["/usr/bin/pgrep", "-f", r"/Contents/MacOS/(meetily|bearings)( |$)"],
        capture_output=True,
        check=False,
    )
    if running.returncode != 1:
        raise RuntimeError("Quit Bearings, Mootily, and any previews before migrating.")
    home = Path.home()
    library = home / "Library"
    support = library / "Application Support"
    old_id = "com.terreaux.mootily"
    new_id = "com.terreaux.bearings"
    old_recordings = home / "Movies/mootily-recordings"
    new_recordings = home / "Movies/bearings-recordings"
    old_profiles = {support / old_id, support / f"{old_id}.actions-preview"}
    pairs = [
        (support / old_id, support / new_id),
        (support / f"{old_id}.actions-preview", support / f"{new_id}.actions-preview"),
        (support / "meetily", support / "bearings"),
        (library / "WebKit" / old_id, library / "WebKit" / new_id),
        (library / "WebKit" / f"{old_id}.actions-preview", library / "WebKit" / f"{new_id}.actions-preview"),
        (old_recordings, new_recordings),
    ]
    pairs = [(source, target) for source, target in pairs if source.exists()]
    for source, target in pairs:
        if not source.is_dir() or source.is_symlink() or target.exists() or target.is_symlink():
            raise RuntimeError(f"Cannot copy {source} to {target} without replacing a path.")
    if not pairs:
        return

    # Prepare independent copies on the same volume so each final rename is atomic.
    with tempfile.TemporaryDirectory(prefix=".bearings-migration-", dir=home) as directory:
        staging = Path(directory)
        for index, (source, _) in enumerate(pairs):
            copy = staging / str(index)
            subprocess.run(["/bin/cp", "-cRp", str(source), str(copy)], check=True)
            if source in old_profiles:
                update_profile(copy, old_recordings, new_recordings)
            if source == old_recordings:
                for metadata in copy.glob("*/metadata.json"):
                    update_json(metadata, ("audio_file", "transcript_file"), old_recordings, new_recordings)

        installed = []
        try:
            for index, (_, target) in enumerate(pairs):
                copy = staging / str(index)
                if target.exists() or target.is_symlink():
                    raise RuntimeError(f"Destination appeared during migration: {target}")
                copy.rename(target)
                installed.append((target, copy))
        except BaseException:
            for target, copy in reversed(installed):
                target.rename(copy)
            raise

    for _, target in pairs:
        print(target)


if __name__ == "__main__":
    if sys.platform != "darwin":
        sys.exit("This migration is for macOS.")
    main()
