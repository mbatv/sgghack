"""Signed receipts. A receipt is the dated record of what a page said, signed with Ed25519 (cryptography).

The body is canonical JSON (sorted keys, no spaces). The public key is published, so anyone can verify a
receipt offline; the snapshot's sha256 lets anyone with Time Machine access re-read the same copy and compare.
"""

from __future__ import annotations

import base64
import json
import secrets
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

from .db import Database, now_iso


def canonical(body: dict) -> bytes:
    return json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


class Signer:
    def __init__(self, key_path: Path):
        key_path = Path(key_path)
        if key_path.exists():
            self._key = serialization.load_pem_private_key(key_path.read_bytes(), password=None)
        else:
            key_path.parent.mkdir(parents=True, exist_ok=True)
            self._key = Ed25519PrivateKey.generate()
            key_path.write_bytes(self._key.private_bytes(
                serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
            key_path.chmod(0o600)
        assert isinstance(self._key, Ed25519PrivateKey)

    @property
    def public_key_b64(self) -> str:
        raw = self._key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
        return base64.b64encode(raw).decode()

    def sign(self, body: dict) -> str:
        return base64.b64encode(self._key.sign(canonical(body))).decode()


def verify_signature(body: dict, signature_b64: str, public_key_b64: str) -> bool:
    try:
        pub = Ed25519PublicKey.from_public_bytes(base64.b64decode(public_key_b64))
        pub.verify(base64.b64decode(signature_b64), canonical(body))
        return True
    except (InvalidSignature, ValueError):
        return False


def issue(db: Database, signer: Signer, *, url: str, kind: str, as_of_requested: str | None, acquired_at: str,
          sha256: str, title: str | None, facts: list[dict], dropped: int, model: str, extractor_version: str,
          snapshot_url: str | None) -> dict:
    body = {
        "id": "rcpt_" + secrets.token_hex(12),
        "issued_at": now_iso(),
        "issuer": "naughty-or-nice",
        "page": {"url": url, "kind": kind, "title": title},
        "as_of_requested": as_of_requested,
        "snapshot": {"source": "keenable_time_machine", "acquired_at": acquired_at, "sha256": sha256, "view": snapshot_url},
        "facts": [{k: f[k] for k in f if k != "key"} for f in facts],
        "facts_dropped_unverifiable": dropped,
        "extractor": {"model": model, "version": extractor_version},
    }
    sig = signer.sign(body)
    db.run("INSERT INTO receipts (id, body_json, signature, created_at) VALUES (?, ?, ?, ?)",
           (body["id"], canonical(body).decode(), sig, body["issued_at"]))
    return {"receipt": body, "signature": sig, "algorithm": "ed25519", "public_key": signer.public_key_b64}
