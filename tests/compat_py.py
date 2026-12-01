"""Lado Python do teste de compatibilidade (ver tests/compat_js.js).
Uso: python tests/compat_py.py <arquivo.json>   abre o que o JS gravou e acrescenta o que o Python cifrou."""
import base64
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from nacl.signing import SigningKey  # noqa: E402

from arasaka_holo import crypto, identity  # noqa: E402

f = sys.argv[1]
d = json.load(open(f, encoding="utf-8"))
a_sk = SigningKey(base64.b64decode(d["a"]["seed"]))
b_sk = SigningKey(base64.b64decode(d["b"]["seed"]))
assert crypto.b64(bytes(a_sk.verify_key)) == d["a"]["pk"], "chave publica diferente"
assert identity.fingerprint(bytes(a_sk.verify_key)) == d["a"]["fp"], "impressao digital diferente"
key = crypto.room_key("Sala Teste", "senha forte")
assert crypto.room_id(key) == d["roomId"], "id da sala diferente"
assert crypto.room_id(crypto.room_key("Lobby", "")) == d["publicRoomId"], "id da sala publica diferente"
r = crypto.open_room(key, d["room"])
assert r and r["t"] == "olá da web ✓" and r["ttl"] == 30 and r["p"]["a"] == 3, f"sala: {r}"
m = crypto.open_dm(b_sk, d["a"]["pk"], d["dm"])
assert m and m["t"] == "direta da web", f"direta: {m}"
assert crypto.check_auth(d["a"]["pk"], "abc123", d["a"]["nick"], d["auth"], "piphin.online", legacy=False), "login"
imp = identity.import_identity.__wrapped__ if hasattr(identity.import_identity, "__wrapped__") else None
# backup com senha feito no JS: abre com a mesma rotina do Python (sem gravar a chave no disco)
bk = json.loads(d["backup"])
from nacl import pwhash  # noqa: E402
from nacl.secret import SecretBox  # noqa: E402
k = pwhash.argon2id.kdf(32, b"segredo", base64.b64decode(bk["salt"]), opslimit=pwhash.argon2id.OPSLIMIT_MODERATE, memlimit=pwhash.argon2id.MEMLIMIT_MODERATE)
inner = json.loads(SecretBox(k).decrypt(base64.b64decode(bk["box"])))
assert inner["sk"] == d["a"]["seed"], "backup"
print("Python abriu o que o JS cifrou: ok")

a = identity.Identity(d["a"]["nick"], a_sk, "teste")
d["py_room"] = crypto.seal_room(key, a_sk, a.nick, "olá do python")
d["py_dm"] = crypto.seal_dm(a_sk, a.nick, d["b"]["pk"], "direta do python")
d["py_backup"] = a.export("segredo2")
d["py_roomId"] = crypto.room_id(key)
d["py_publicRoomId"] = crypto.room_id(crypto.room_key("Lobby", ""))
json.dump(d, open(f, "w", encoding="utf-8"))
