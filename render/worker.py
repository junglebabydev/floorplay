"""Works out one home on a rented server. It runs in a container (render/Dockerfile) and only needs two addresses:

    HOME_URL    where to fetch the home, as gzipped JSON
    RESULT_URL  where to PUT the finished file, or the word "failed" as plain text

Nothing here belongs to one hosting company, so the container can run anywhere. server/cloudrun.ts starts it.
"""
import json
import os
import subprocess
import sys
import tempfile
import urllib.request
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
MOST = 200_000_000


def fetch(url):
    with urllib.request.urlopen(url, timeout=60) as r:
        d = zlib.decompressobj(31)
        text = d.decompress(r.read(20_000_000), MOST)
    if d.unconsumed_tail:
        raise ValueError("too big")
    json.loads(text)
    return text


def put(url, data, kind):
    for left in (2, 1, 0):
        try:
            req = urllib.request.Request(url, data=data, method="PUT", headers={"content-type": kind, "x-upsert": "true"})
            return urllib.request.urlopen(req, timeout=120).close()
        except OSError as e:
            print("LOG could not hand over the file", type(e).__name__, getattr(e, "code", ""), flush=True)
            if not left:
                raise


def work(text, limit):
    with tempfile.TemporaryDirectory() as folder:
        source, target = os.path.join(folder, "home.json"), os.path.join(folder, "out.bin")
        with open(source, "wb") as f:
            f.write(text)
        # The home comes from a stranger, so the part that opens it does not get the two addresses.
        env = {k: v for k, v in os.environ.items() if k not in ("HOME_URL", "RESULT_URL")}
        args = [sys.executable, os.path.join(HERE, "nearphoto.py"), source, target, os.environ.get("ASSETS", "/assets"), os.environ.get("QUALITY", "1")]
        subprocess.run(args, env=env, timeout=limit, check=True, stdout=sys.stdout, stderr=sys.stderr)
        with open(target, "rb") as f:
            return f.read()


if __name__ == "__main__":
    try:
        # Stops a little before the server's own limit (40 minutes), so there is time to say that it failed.
        done = work(fetch(os.environ["HOME_URL"]), float(os.environ.get("LIMIT_SECONDS", 2280)))
    except Exception as e:
        print("LOG failed", type(e).__name__, flush=True)
        put(os.environ["RESULT_URL"], b"failed", "text/plain")
        sys.exit(1)
    put(os.environ["RESULT_URL"], done, "application/octet-stream")
