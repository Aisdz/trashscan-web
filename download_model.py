"""Download the deployment model once at build time; never fetch arbitrary code."""
import hashlib
import os
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import urlopen

BASE = Path(__file__).resolve().parent
url = os.environ.get("MODEL_URL", "")
if urlparse(url).scheme != "https":
    raise SystemExit("Set MODEL_URL to the public HTTPS model.keras release download URL.")
target = BASE / "models" / "fine_tuned" / "model.keras"
target.parent.mkdir(parents=True, exist_ok=True)
temporary = target.with_suffix(".download")
expected = (BASE / "model.sha256").read_text().strip()
digest = hashlib.sha256()
try:
    with urlopen(url, timeout=120) as response, temporary.open("wb") as output:
        while block := response.read(1024 * 1024):
            digest.update(block)
            output.write(block)
    if digest.hexdigest() != expected:
        raise SystemExit("Model checksum mismatch: upload the active model.keras, not best.keras.")
    temporary.replace(target)
    print("Model downloaded and verified.")
finally:
    temporary.unlink(missing_ok=True)
