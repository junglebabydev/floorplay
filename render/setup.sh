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

run services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com iam.googleapis.com

run artifacts repositories describe floorimate --location "$REGION" >/dev/null 2>&1 ||
  run artifacts repositories create floorimate --repository-format docker --location "$REGION"
# light-worker is who the job runs as. It has no rights at all, because it opens homes from strangers.
# light-starter is who our server signs in as. It may start this one job, and nothing else.
for name in light-worker light-starter; do
  run iam service-accounts describe "$(account $name)" >/dev/null 2>&1 || run iam service-accounts create "$name"
done

echo "Building. This takes a while the first time."
run builds submit --config render/cloudbuild.yaml .
# server/light.ts (LIGHT_COST) counts on these numbers. Change them together.
run run jobs deploy light --image "$IMAGE" --region "$REGION" --service-account "$(account light-worker)" \
  --cpu 8 --memory 16Gi --task-timeout 40m --max-retries 0 --tasks 1 --parallelism 1
run run jobs add-iam-policy-binding light --region "$REGION" \
  --member "serviceAccount:$(account light-starter)" --role roles/run.jobsExecutorWithOverrides >/dev/null

echo
echo "Done. In Supabase, add this secret for the edge functions:"
echo "  LIGHT_JOB = projects/$PROJECT/locations/$REGION/jobs/light"
echo "Then make the key for LIGHT_KEY (step 3 in the README)."
