# The light job for near-photo homes. Build it from the main folder: docker build -f render/Dockerfile .
# mirror.gcr.io is a copy of Docker Hub without its download limit. node and npm come from nodejs-wheel in requirements.txt.
FROM mirror.gcr.io/library/python:3.13-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
    libx11-6 libxi6 libxxf86vm1 libxfixes3 libxrender1 libxkbcommon0 libgl1 libegl1 libsm6 libice6 libgomp1 \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /work
COPY render/requirements.txt render/
RUN pip install --no-cache-dir -r render/requirements.txt \
  && npm install --global --prefix /opt/gltf @gltf-transform/cli@4.5.1
ENV GLTF_TRANSFORM=/opt/gltf/bin/gltf-transform
# The furniture comes along in the image, so no job waits for it.
COPY render/prepare.py render/library.json render/
RUN python render/prepare.py /assets /tmp/models && rm -rf /tmp/models
COPY render/textures render/textures
COPY render/nearphoto.py render/worker.py render/
COPY public/nearphoto/outside.jpg public/nearphoto/
CMD ["python", "render/worker.py"]
