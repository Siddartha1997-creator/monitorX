"""Project scaffolding and PlatformIO build/package operations."""

from __future__ import annotations

import configparser
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Optional, Sequence


DEFAULT_ENV = "esp32"
DEFAULT_BOARD = "esp32-s3-devkitc-1"
SUPPORTED_BOARDS = (DEFAULT_BOARD, "esp32dev")
PROJECT_CONFIG = """[platformio]
src_dir = src

[env:esp32]
platform = espressif32
board = esp32-s3-devkitc-1
framework = arduino
monitor_speed = 115200
upload_speed = 921600

; Defaults based on the Waveshare ESP32-S3 e-Paper board.
board_build.mcu = esp32s3
board_build.f_cpu = 240000000L
board_build.f_flash = 80000000L
board_build.flash_mode = dio
board_upload.flash_size = 16MB
board_build.partitions = default_16MB.csv
board_build.arduino.memory_type = dio_opi

build_flags =
    -DBOARD_HAS_PSRAM
    -DARDUINO_USB_CDC_ON_BOOT=1
    -DARDUINO_USB_MODE=1

lib_deps =
"""
ESP32_DEV_MODULE_CONFIG = """[platformio]
src_dir = src

[env:esp32]
platform = espressif32
board = esp32dev
framework = arduino
monitor_speed = 115200
upload_speed = 460800

board_build.mcu = esp32
board_build.f_cpu = 240000000L
board_build.f_flash = 40000000L
board_build.flash_mode = dio
board_upload.flash_size = 4MB

lib_deps =
"""
STARTER_SKETCH = """#include <Arduino.h>

#define FIRMWARE_VERSION "0.1.0"

void setup() {
  Serial.begin(115200);
}

void loop() {
  delay(1000);
}
"""
GITIGNORE = """.pio/
.esp32fw/
dist/
"""


def initialize_project(directory: Path, board: str = DEFAULT_BOARD) -> Path:
    """Create a starter PlatformIO project without overwriting existing files."""
    project_configs = {
        DEFAULT_BOARD: PROJECT_CONFIG,
        "esp32dev": ESP32_DEV_MODULE_CONFIG,
    }
    if board not in project_configs:
        raise ValueError(
            f"Unsupported board '{board}'. Choose one of: {', '.join(SUPPORTED_BOARDS)}"
        )

    project_dir = directory.expanduser().resolve()
    required_files = [
        project_dir / "platformio.ini",
        project_dir / "src" / "main.ino",
    ]
    existing = [path for path in required_files if path.exists()]
    if existing:
        raise FileExistsError(
            "Refusing to overwrite existing project file(s): "
            + ", ".join(str(path) for path in existing)
        )

    project_dir.mkdir(parents=True, exist_ok=True)
    (project_dir / "src").mkdir(exist_ok=True)
    (project_dir / "src" / "main.ino").write_text(STARTER_SKETCH, encoding="utf-8")
    (project_dir / "platformio.ini").write_text(project_configs[board], encoding="utf-8")
    gitignore = project_dir / ".gitignore"
    if not gitignore.exists():
        gitignore.write_text(GITIGNORE, encoding="utf-8")
    readme = project_dir / "README.md"
    if not readme.exists():
        readme.write_text(
            "# ESP32 firmware project\n\n"
            "Build a sketch with `esp32fw build src/main.ino` and flash it with "
            "`esp32fw flash src/main.ino`.\n"
            "Edit `platformio.ini` to change the board, flash, or library settings.\n",
            encoding="utf-8",
        )
    return project_dir


def _read_project_settings(project_dir: Path) -> tuple[str, configparser.ConfigParser]:
    config_path = project_dir / "platformio.ini"
    if not config_path.is_file():
        raise FileNotFoundError(f"No platformio.ini found in {project_dir}; run 'esp32fw init' first")

    parser = configparser.ConfigParser(interpolation=None, strict=False)
    parser.read(config_path, encoding="utf-8")
    environments = [section[4:] for section in parser.sections() if section.startswith("env:")]
    if not environments:
        raise ValueError(f"No [env:name] section found in {config_path}")
    env_name = DEFAULT_ENV if DEFAULT_ENV in environments else environments[0]
    return env_name, parser


def _prepare_build_project(project_dir: Path, sketch: Path, parser: configparser.ConfigParser) -> Path:
    sketch_path = sketch.expanduser().resolve()
    if not sketch_path.is_file():
        raise FileNotFoundError(f"Sketch not found: {sketch_path}")
    if sketch_path.suffix.lower() != ".ino":
        raise ValueError(f"Expected an Arduino .ino sketch, got: {sketch_path}")

    build_project = project_dir / ".esp32fw" / "build"
    source_dir = build_project / "src"
    source_dir.mkdir(parents=True, exist_ok=True)
    (source_dir / "main.ino").write_bytes(sketch_path.read_bytes())

    staged_parser = configparser.ConfigParser(interpolation=None, strict=False)
    staged_parser.add_section("platformio")
    staged_parser.set("platformio", "src_dir", "src")
    for section in parser.sections():
        if section == "platformio":
            continue
        staged_parser.add_section(section)
        for key, value in parser.items(section, raw=True):
            staged_parser.set(section, key, value)
    with (build_project / "platformio.ini").open("w", encoding="utf-8") as config_file:
        staged_parser.write(config_file)
    return build_project


def _find_executable(name: str) -> str:
    executable = shutil.which(name)
    if executable:
        return executable
    raise FileNotFoundError(
        f"Could not find '{name}' on PATH. Install project dependencies with "
        "'python -m pip install esp32-firmware-framework'."
    )


def _find_boot_app0() -> Optional[Path]:
    platformio_dir = Path(os.environ.get("PLATFORMIO_CORE_DIR", Path.home() / ".platformio"))
    candidates = [platformio_dir / "packages/framework-arduinoespressif32/tools/partitions/boot_app0.bin"]
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return None


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _setting(parser: configparser.ConfigParser, section: str, key: str, default: str) -> str:
    return parser.get(section, key, fallback=default).strip()


def _flash_frequency(parser: configparser.ConfigParser, section: str) -> str:
    value = _setting(parser, section, "board_build.f_flash", "40000000L")
    hz = re.sub(r"[^\d]", "", value)
    if not hz:
        raise ValueError(f"Invalid board_build.f_flash value: {value}")
    return f"{int(hz) // 1_000_000}m"


def _firmware_version(sketch: Path) -> str:
    contents = sketch.read_text(encoding="utf-8", errors="replace")
    match = re.search(
        r'^\s*#\s*define\s+FIRMWARE_VERSION\s+"([^"]+)"',
        contents,
        flags=re.MULTILINE,
    )
    return match.group(1) if match else "0.1.0"


def _package_build(
    project_dir: Path,
    build_project: Path,
    env_name: str,
    parser: configparser.ConfigParser,
    sketch: Path,
    runner: Callable[..., subprocess.CompletedProcess[str]],
) -> Path:
    build_dir = build_project / ".pio" / "build" / env_name
    artifacts = {
        "bootloader.bin": build_dir / "bootloader.bin",
        "partitions.bin": build_dir / "partitions.bin",
        "firmware.bin": build_dir / "firmware.bin",
    }
    missing = [str(path) for path in artifacts.values() if not path.is_file()]
    if missing:
        raise FileNotFoundError("PlatformIO did not produce required binaries: " + ", ".join(missing))

    dist_dir = project_dir / "dist"
    dist_dir.mkdir(parents=True, exist_ok=True)
    for name, source in artifacts.items():
        shutil.copy2(source, dist_dir / name)

    boot_app0 = _find_boot_app0()
    if boot_app0:
        shutil.copy2(boot_app0, dist_dir / "boot_app0.bin")

    env_section = f"env:{env_name}"
    chip = _setting(parser, env_section, "board_build.mcu", "esp32")
    flash_size = _setting(parser, env_section, "board_upload.flash_size", "4MB")
    flash_mode = _setting(parser, env_section, "board_build.flash_mode", "dio")
    flash_freq = _flash_frequency(parser, env_section)
    factory_path = dist_dir / f"factory_firmware_{flash_size.replace(' ', '')}.bin"
    esptool = [sys.executable, "-m", "esptool"]
    merge_args: list[str] = esptool + [
        "--chip", chip,
        "merge_bin",
        "--flash_mode", flash_mode,
        "--flash_size", flash_size,
        "--flash_freq", flash_freq,
        "-o", str(factory_path),
        "0x0000", str(dist_dir / "bootloader.bin"),
        "0x8000", str(dist_dir / "partitions.bin"),
    ]
    if boot_app0:
        merge_args.extend(["0xe000", str(dist_dir / "boot_app0.bin")])
    merge_args.extend(["0x10000", str(dist_dir / "firmware.bin")])
    result = runner(merge_args, cwd=project_dir, check=False, text=True)
    if result.returncode:
        raise subprocess.CalledProcessError(result.returncode, merge_args)
    if not factory_path.is_file():
        raise FileNotFoundError(f"esptool completed without creating {factory_path}")

    manifest = {
        "version": _firmware_version(sketch),
        "board": _setting(parser, env_section, "board", "unknown"),
        "flash_size": flash_size,
        "bin_file": "firmware.bin",
        "firmware_sha256": _sha256(dist_dir / "firmware.bin"),
        "factory_bin_file": factory_path.name,
        "factory_sha256": _sha256(factory_path),
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    (dist_dir / "version.json").write_text(
        json.dumps(manifest, indent=2) + "\n",
        encoding="utf-8",
    )
    return factory_path


def build_project(
    project: Path,
    sketch: Path,
    runner: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run,
) -> Path:
    """Build a sketch using the project's PlatformIO settings and package its binaries."""
    project_dir = project.expanduser().resolve()
    sketch_path = sketch.expanduser().resolve()
    env_name, parser = _read_project_settings(project_dir)
    build_project_dir = _prepare_build_project(project_dir, sketch_path, parser)
    pio = _find_executable("pio")
    result = runner([pio, "run", "-e", env_name], cwd=build_project_dir, check=False, text=True)
    if result.returncode:
        raise subprocess.CalledProcessError(result.returncode, result.args)
    return _package_build(project_dir, build_project_dir, env_name, parser, sketch_path, runner)


def flash_factory(
    project: Path,
    port: Optional[str],
    baud: Optional[int] = None,
    erase: bool = False,
    runner: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run,
) -> None:
    """Flash the packaged factory image to one explicitly selected serial port."""
    project_dir = project.expanduser().resolve()
    env_name, parser = _read_project_settings(project_dir)
    env_section = f"env:{env_name}"
    flash_size = _setting(parser, env_section, "board_upload.flash_size", "4MB")
    upload_baud = baud if baud is not None else int(_setting(parser, env_section, "upload_speed", "921600"))
    factory_path = project_dir / "dist" / f"factory_firmware_{flash_size.replace(' ', '')}.bin"
    if not factory_path.is_file():
        raise FileNotFoundError(f"No factory image found at {factory_path}; build first")
    if not port:
        try:
            from serial.tools import list_ports
        except ImportError as exc:
            raise RuntimeError("Install pyserial or pass --port to select a serial device") from exc
        ports = []
        for item in list_ports.comports():
            device = (item.device or "").lower()
            description = (item.description or "").lower()
            hwid = (item.hwid or "").lower()
            if (
                any(token in device for token in ("usbmodem", "usbserial", "ttyacm", "ttyusb"))
                or any(token in description for token in ("esp32", "usb jtag", "cp210", "ch340", "uart"))
                or "303a:" in hwid
            ):
                ports.append(item)
        if len(ports) != 1:
            choices = ", ".join(item.device for item in ports) or "none"
            raise RuntimeError(f"Could not select one serial port automatically (found: {choices}); pass --port")
        port = ports[0].device

    chip = _setting(parser, env_section, "board_build.mcu", "esp32")
    flash_mode = _setting(parser, env_section, "board_build.flash_mode", "dio")
    args: Sequence[str] = [
        sys.executable, "-m", "esptool",
        "--chip", chip,
        "--port", port,
        "--baud", str(upload_baud),
        "--before", "default_reset",
        "--after", "hard_reset",
    ]
    if erase:
        result = runner(list(args) + ["erase_flash"], cwd=project_dir, check=False, text=True)
        if result.returncode:
            raise subprocess.CalledProcessError(result.returncode, result.args)
    write_args = list(args) + [
        "write_flash", "-z",
        "--flash_mode", flash_mode,
        "--flash_freq", _flash_frequency(parser, env_section),
        "--flash_size", flash_size,
        "0x0", str(factory_path),
    ]
    result = runner(write_args, cwd=project_dir, check=False, text=True)
    if result.returncode:
        raise subprocess.CalledProcessError(result.returncode, write_args)
