"""System hardware and compute resource monitor for COCKPIT."""

import os
import platform
import socket
import subprocess
import time
from pathlib import Path
from typing import Any, Dict, Optional

import psutil


def get_local_ip() -> str:
    """Detect the laptop's active LAN IP address."""
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.settimeout(0.3)
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        sock.close()
        return ip
    except Exception:
        try:
            return socket.gethostbyname(socket.gethostname())
        except Exception:
            return "127.0.0.1"


def detect_gpu_info() -> Dict[str, Any]:
    """Detect CUDA availability via PyTorch and query NVIDIA GPU details if present."""
    cuda_available = False
    torch_installed = False
    torch_version = "Not installed"
    device_name = "None"
    active_compute = "CPU"

    try:
        import torch

        torch_installed = True
        torch_version = getattr(torch, "__version__", "Installed")
        cuda_available = bool(torch.cuda.is_available())
        if cuda_available:
            device_name = torch.cuda.get_device_name(0)
            active_compute = f"CUDA ({device_name})"
    except ImportError:
        pass

    physical_gpu = device_name
    gpu_util_pct: Optional[float] = None
    gpu_mem_used_mb: Optional[int] = None
    gpu_mem_total_mb: Optional[int] = None

    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=name,utilization.gpu,memory.used,memory.total",
                "--format=csv,noheader,nounits",
            ],
            stderr=subprocess.DEVNULL,
            timeout=1.5,
            text=True,
        ).strip()
        if out:
            parts = [p.strip() for p in out.splitlines()[0].split(",")]
            if len(parts) >= 4:
                if not cuda_available and parts[0]:
                    physical_gpu = parts[0]
                try:
                    gpu_util_pct = float(parts[1])
                    gpu_mem_used_mb = int(float(parts[2]))
                    gpu_mem_total_mb = int(float(parts[3]))
                except ValueError:
                    pass
    except Exception:
        pass

    return {
        "torch_installed": torch_installed,
        "torch_version": torch_version,
        "cuda_available": cuda_available,
        "gpu_device_name": device_name if cuda_available else physical_gpu,
        "active_compute": active_compute,
        "gpu_util_percent": gpu_util_pct,
        "gpu_mem_used_mb": gpu_mem_used_mb,
        "gpu_mem_total_mb": gpu_mem_total_mb,
    }


class SystemMonitor:
    """Collects CPU, memory, disk, storage, network, and GPU diagnostics."""

    def __init__(self, captures_dir: Optional[Path] = None, db_path: Optional[Path] = None):
        self.captures_dir = Path(captures_dir) if captures_dir else None
        self.db_path = Path(db_path) if db_path else None
        self._started_mono = time.monotonic()
        self._gpu_cache = detect_gpu_info()

    def refresh_gpu(self) -> Dict[str, Any]:
        self._gpu_cache = detect_gpu_info()
        return self._gpu_cache

    def _storage_stats(self) -> Dict[str, Any]:
        root_drive = str(self.captures_dir.anchor) if self.captures_dir and self.captures_dir.anchor else os.getcwd()
        disk = psutil.disk_usage(root_drive)

        cap_count = 0
        cap_bytes = 0
        if self.captures_dir and self.captures_dir.exists():
            for f in self.captures_dir.iterdir():
                if f.is_file() and f.suffix.lower() in (".jpg", ".jpeg", ".png"):
                    cap_count += 1
                    try:
                        cap_bytes += f.stat().st_size
                    except OSError:
                        pass

        db_size_kb = 0.0
        db_ok = False
        if self.db_path and self.db_path.exists():
            db_ok = True
            try:
                db_size_kb = round(self.db_path.stat().st_size / 1024.0, 1)
            except OSError:
                pass

        return {
            "disk_percent": round(disk.percent, 1),
            "disk_free_gb": round(disk.free / (1024 ** 3), 1),
            "disk_total_gb": round(disk.total / (1024 ** 3), 1),
            "captures_count": cap_count,
            "captures_size_mb": round(cap_bytes / (1024 ** 2), 2),
            "db_ready": db_ok,
            "db_size_kb": db_size_kb,
        }

    def get_info(self, include_live_gpu: bool = False) -> Dict[str, Any]:
        vm = psutil.virtual_memory()
        cpu_pct = psutil.cpu_percent(interval=None)
        gpu_info = self.refresh_gpu() if include_live_gpu else self._gpu_cache
        return {
            "os": f"{platform.system()} {platform.release()}",
            "cpu_name": platform.processor() or platform.machine(),
            "python_version": platform.python_version(),
            "local_ip": get_local_ip(),
            "uptime_sec": int(time.monotonic() - self._started_mono),
            "cpu_percent": round(cpu_pct, 1),
            "memory_percent": round(vm.percent, 1),
            "memory_used_gb": round(vm.used / (1024 ** 3), 2),
            "memory_total_gb": round(vm.total / (1024 ** 3), 2),
            "gpu": gpu_info,
            "storage": self._storage_stats(),
        }
