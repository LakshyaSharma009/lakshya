"""Tests run against a temporary copy of the seeded artifacts so the demo database is never modified."""
import os
import shutil
import sys
import tempfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
SRC = BACKEND / "artifacts"
if not (SRC / "models.joblib").exists():
    raise SystemExit("Run `python -m lakshya.seed` before the tests.")

_tmp = Path(tempfile.mkdtemp(prefix="lakshya-test-"))
shutil.copytree(SRC, _tmp, dirs_exist_ok=True)
os.environ["LAKSHYA_ARTIFACTS"] = str(_tmp)
os.environ["DATABASE_URL"] = f"sqlite:///{(_tmp / 'lakshya.db').as_posix()}"
os.environ["LAKSHYA_SIMS"] = "3000"
os.environ["LAKSHYA_STAFF_PIN"] = "2468"
sys.path.insert(0, str(BACKEND))
