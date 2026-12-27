#!/usr/bin/env bash
# Puts the light job on Google Cloud Run, or updates it. Run it in Google Cloud Shell, from the main folder:
#   bash render/setup.sh PROJECT_ID
# It is safe to run again. See "Near-photo walking" in the README for what to do before and after.
set -euo pipefail
PROJECT=${1:?Give the id of your Google Cloud project}
REGION=us-central1 # the free monthly use is worked out with this region's prices
IMAGE=$REGION-docker.pkg.dev/$PROJECT/floorimate/light
run() { gcloud --project "$PROJECT" --quiet "$@"; }
account() { echo "$1@$PROJECT.iam.gserviceaccount.com"; }

run services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com iam.googleapis.com \
  storage.googleapis.com logging.googleapis.com cloudresourcemanager.googleapis.com

run artifacts repositories describe floorimate --location "$REGION" >/dev/null 2>&1 ||
  run artifacts repositories create floorimate --repository-format docker --location "$REGION"
# light-worker is who the job runs as. It has no rights at all, because it opens homes from strangers.
# light-starter is who our server signs in as. It may start this one job, and nothing else.
# light-builder builds the container. Google's own account for that may be missing or have no rights in a new project.
new=
for name in light-worker light-starter light-builder; do
  run iam service-accounts describe "$(account $name)" >/dev/null 2>&1 || { run iam service-accounts create "$name"; new=yes; }
done

# Google can take a minute or more to notice a new account, so this tries again for a while.
again() {
  for _ in 1 2 3 4 5 6 7 8; do
    if "$@" >/dev/null 2>/tmp/light-setup.log; then return; fi
    echo "Waiting for Google to notice the new accounts..."
    sleep 20
  done
  cat /tmp/light-setup.log >&2
  return 1
}
BUILDER=serviceAccount:$(account light-builder)
again run projects add-iam-policy-binding "$PROJECT" --condition None --member "$BUILDER" --role roles/logging.logWriter
again run projects add-iam-policy-binding "$PROJECT" --condition None --member "$BUILDER" --role roles/storage.objectViewer
again run artifacts repositories add-iam-policy-binding floorimate --location "$REGION" --member "$BUILDER" --role roles/artifactregistry.writer
if [ -n "$new" ]; then
  echo "Waiting two minutes, so the new rights work everywhere."
  sleep 120
fi

# Written here with every name filled in, so nothing depends on how Google fills in names.
CONFIG=$(mktemp --suffix .yaml)
trap 'rm -f "$CONFIG"' EXIT
cat > "$CONFIG" <<END
steps:
  - name: gcr.io/cloud-builders/docker
    args: [build, -f, render/Dockerfile, -t, $IMAGE, .]
images: [$IMAGE]
serviceAccount: projects/$PROJECT/serviceAccounts/$(account light-builder)
options: {logging: CLOUD_LOGGING_ONLY}
timeout: 3600s
END
echo "Building. This can take 20 minutes, and may show nothing new for most of it."
if ! run builds submit --region global --config "$CONFIG" .; then
  echo
  echo "The build failed. Its last lines:"
  sleep 10
  run logging read 'resource.type="build"' --freshness 2h --limit 40 --order desc --format 'value(textPayload)' | tac
  exit 1
fi

# server/light.ts (LIGHT_COST) counts on these numbers. Change them together.
run run jobs deploy light --image "$IMAGE" --region "$REGION" --service-account "$(account light-worker)" \
  --cpu 8 --memory 16Gi --task-timeout 40m --max-retries 0 --tasks 1 --parallelism 1
again run run jobs add-iam-policy-binding light --region "$REGION" \
  --member "serviceAccount:$(account light-starter)" --role roles/run.jobsExecutorWithOverrides

echo
echo "Done. In Supabase, add this secret for the edge functions:"
echo "  LIGHT_JOB = projects/$PROJECT/locations/$REGION/jobs/light"
echo "Then make the key for LIGHT_KEY (step 3 in the README)."
