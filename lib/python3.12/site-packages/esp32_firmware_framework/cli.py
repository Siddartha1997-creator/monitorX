"""Command-line entry point for the ESP32 firmware framework."""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

from . import __version__
from .project import (
    DEFAULT_BOARD,
    SUPPORTED_BOARDS,
    build_project,
    flash_factory,
    initialize_project,
)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="esp32fw",
        description="Scaffold, build, package, and flash ESP32 Arduino firmware.",
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    commands = parser.add_subparsers(dest="command", required=True)

    init = commands.add_parser("init", help="create a reusable ESP32 firmware project")
    init.add_argument("directory", nargs="?", type=Path, default=Path("."))
    init.add_argument(
        "--board",
        choices=SUPPORTED_BOARDS,
        default=DEFAULT_BOARD,
        help=f"PlatformIO board ID (default: {DEFAULT_BOARD})",
    )

    build = commands.add_parser("build", help="build an .ino sketch and package factory binaries")
    build.add_argument("sketch", type=Path, help="path to the Arduino .ino sketch to build")
    build.add_argument("--project", type=Path, default=Path("."), help="project directory (default: current directory)")

    flash = commands.add_parser("flash", help="build a sketch and flash its factory image")
    flash.add_argument("sketch", type=Path, help="path to the Arduino .ino sketch to build and flash")
    flash.add_argument("--project", type=Path, default=Path("."), help="project directory (default: current directory)")
    flash.add_argument("-p", "--port", help="serial port; auto-selects when exactly one port is connected")
    flash.add_argument(
        "-b",
        "--baud",
        type=int,
        help="esptool baud rate (defaults to upload_speed in platformio.ini)",
    )
    flash.add_argument("-e", "--erase", action="store_true", help="erase the flash chip before writing")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        if args.command == "init":
            directory = initialize_project(args.directory, board=args.board)
            print(f"Created ESP32 firmware project: {directory}")
            print("Next: add a sketch, then run `esp32fw build path/to/sketch.ino`.")
        elif args.command == "build":
            factory = build_project(args.project, args.sketch)
            print(f"Build and packaging complete: {factory}")
        else:
            build_project(args.project, args.sketch)
            flash_factory(args.project, args.port, args.baud, erase=args.erase)
            print("Flashing complete.")
        return 0
    except (FileNotFoundError, FileExistsError, RuntimeError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"esp32fw: error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
