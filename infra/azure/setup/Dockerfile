# The jobs that set the Azure sandbox up, once each (infra/azure/jobs.bicep): the check of the file share, the maker
# of the keys and the first start; the fraud lab's program, which runs every night (services/fraudLab-job.bicep), and the
# backup's drill, which runs every week (services/backup-job.bicep). On top of the server's own image, so the check opens ledgers with exactly the Node and the SQLite the server has.
#   npx tsx infra/azure/setup/build.ts out/azure-setup
#   docker build -f infra/azure/setup/Dockerfile --build-arg SERVER=<the server's image> -t purser-setup out/azure-setup
# As root, and only here: a new share belongs to root, and the check hands the server's folder on it to the server's user, as
# which the first start then runs. The server itself never serves from this image.
ARG SERVER
FROM ${SERVER}
COPY --chown=0:0 --chmod=0555 . /app/
USER 0:0
HEALTHCHECK NONE
CMD ["share-check.mjs"]
