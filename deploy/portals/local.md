# The four desks next to the local Sand Bench stack

The engine's `sand-bench-local` environment looks for four standalone desks on this machine
(`apps/api/src/seed-realistic-catalog.ts`, `HOST_VARS`):

| Desk | Engine variable | Host address | Compose project | What stands behind it |
| --- | --- | --- | --- | --- |
| API desk | `{{apiPortal}}` | `http://127.0.0.1:18093` | `gavriq-api-desk` | its own Postgres (record of received messages), and the Sand Bench API |
| Kafka desk | `{{kafkaPortal}}` | `http://127.0.0.1:8105` | `gavriq-kafka-desk` | a Redpanda broker (Kafka 19192, REST proxy 18182), and the Sand Bench test hub |
| MQ desk | `{{mqPortal}}` | `http://127.0.0.1:18092` | `gavriq-mq-desk` | an IBM MQ queue manager QM1 (MQ 19414, REST 19443) |
| FTP desk | `{{ftpPortal}}` | `http://127.0.0.1:18102` | `gavriq-ftp-desk` | a pure-ftpd server and the Sand Bench FTP data volume |

These are also the addresses the local Sand Bench API uses by default (`docker-compose.yml` of Sand
Bench, service `api`): it delivers to `host.docker.internal:18093`, sends to the MQ REST endpoint on
`19443` and to the Kafka REST proxy on `18182`, and transfers files to a host called `ftp` on its own
network. So nothing in Sand Bench has to be configured, as long as its `.env` leaves those settings
alone.

`deploy.mjs` and `ftp-desk.override.yaml` in this folder are for the **staging** layout (other
ports, other Sand Bench). For the local stack use the `local.*.override.yaml` files below.

Every published port is bound to `127.0.0.1`. Workers in containers reach them through
`host.docker.internal`, as they do for Sand Bench itself.

## Before you start

- Sand Bench must be running first (`deploy/sandbench-local/README.md`): the FTP server joins the
  Sand Bench network `sand-bench-enterprise_default`, and the desks are pointed at the test hub on
  host port 8091 and at the API on the port named by `SB_LOCAL_API_PORT` in this checkout's `.env`.
- The desk checkouts sit next to this one: `../gavriq-api-desk`, `../gavriq-kafka-desk`,
  `../gavriq-mq-desk`, `../gavriq-ftp-desk`. Nothing in them is changed.
- A scheduled clean-up on this machine removes stopped containers and then unused images within
  minutes. Always build and start in one command (`up -d --build`), and never leave a desk stopped.
- The data volumes are kept between deployments. Never use `down -v` and never remove them:
  `gavriq-api-desk_apidesk-pg`, `gavriq-kafka-desk_broker-data`, `gavriq-kafka-desk_desk-state`,
  `gavriq-mq-desk_mqmgr-data`, `gavriq-mq-desk_sandbench-logs`, `sand-bench-enterprise_ftp-data`.

## Start or update (run from this checkout, Git Bash)

```bash
P=deploy/portals

# MQ desk and its queue manager
docker compose -f ../gavriq-mq-desk/compose.yaml -f $P/local.mq-desk.override.yaml up -d --build

# Kafka desk and its Redpanda broker (the bundled test hub stub and the Kafka console stay out)
docker compose -f ../gavriq-kafka-desk/compose.yaml -f $P/local.kafka-desk.override.yaml \
  --profile kafka up -d --build redpanda kafkaportal
# the topics Sand Bench writes to (safe to repeat; an existing topic is reported, not changed)
MSYS_NO_PATHCONV=1 docker compose -f ../gavriq-kafka-desk/compose.yaml -f $P/local.kafka-desk.override.yaml \
  --profile kafka exec -T redpanda rpk topic create sandbench.out fraud.events sandbench.events.v1 -p 1 -r 1

# API desk and its Postgres (the engine's .env supplies SB_LOCAL_API_PORT)
docker compose --env-file .env -f ../gavriq-api-desk/compose.yaml -f $P/local.api-desk.override.yaml up -d --build

# FTP desk and the FTP server Sand Bench delivers to
docker compose -f ../gavriq-ftp-desk/compose.yaml -f $P/local.ftp-desk.override.yaml up -d --build
```

## Check

```bash
curl -s http://127.0.0.1:18093/health       # {"status":"ok","service":"apiportal","decoupled":true,"mode":"postgres"}
curl -s http://127.0.0.1:18093/app/status   # app.ok true: the desk reaches the Sand Bench API
curl -s http://127.0.0.1:8105/health        # {"status":"ok","service":"kafkaportal",...}
curl -s http://127.0.0.1:8105/app/status    # testhub.ok true, defaultWire "redpanda"
curl -s http://127.0.0.1:18092/health       # {"status":"ok","service":"mqdesk"}
curl -s http://127.0.0.1:18092/app/status   # mqmgr.ok true
curl -s http://127.0.0.1:18102/health       # {"status":"ok","service":"ftpdesk","root":"/ftp/sandbench"}
docker ps --filter name=gavriq- --format '{{.Names}}\t{{.Status}}'
```

One round trip per desk, none of which signs in to Sand Bench:

```bash
# MQ: put one message on a spare queue and get it back
curl -s -H 'content-type: application/json' -d '{"queue":"DEV.QUEUE.3","payload":{"echo":"check-1"}}' http://127.0.0.1:18092/app/send
curl -s -H 'content-type: application/json' -d '{"queue":"DEV.QUEUE.3"}' http://127.0.0.1:18092/app/receive

# Kafka: produce one message to the broker and read it back from the topic
curl -s -H 'content-type: application/json' -d '{"target":"redpanda","topic":"sandbench.out","payload":{"echo":"check-1"}}' http://127.0.0.1:8105/app/send
curl -s 'http://127.0.0.1:8105/app/inbox?q=check-1'

# API: deliver one message and find it in the desk's record
curl -s -H 'content-type: application/json' -d '{"echo":"check-1"}' http://127.0.0.1:18093/inbound/check-1
curl -s 'http://127.0.0.1:18093/app/ledger?q=check-1'

# FTP: upload one file over FTP, as Sand Bench does, and find it in the desk
MSYS_NO_PATHCONV=1 docker run --rm --network sand-bench-enterprise_default --entrypoint perl stilliard/pure-ftpd:latest \
  -MNet::FTP -e '$f=Net::FTP->new("ftp",Passive=>1) or die $@; $f->login("sandbench","sandbench") or die $f->message;
                 open($h,"<",\ "check-1\n"); $f->put($h,"check-1.txt") or die $f->message; $f->quit'
curl -s 'http://127.0.0.1:18102/app/ledger?q=check-1'
```

## Things to know

- **The FTP server lives in the desk's project, on Sand Bench's network.** Sand Bench has the same
  server as an optional service of its own (`--profile ftp up -d ftp`). The local stack is started
  without it, so `local.ftp-desk.override.yaml` runs it here under the network name `ftp`. If Sand
  Bench's own `ftp` service is started one day, remove this one first
  (`docker compose -f ../gavriq-ftp-desk/compose.yaml -f deploy/portals/local.ftp-desk.override.yaml rm -sf ftp`):
  two servers would answer to the same name. If the Sand Bench network is ever removed and created
  again, run the FTP `up -d` line again so the server joins the new network.
- **The MQ and FTP passwords are the developer defaults** of the two images' compose files. Sand
  Bench's API must use the same ones (it does when its `.env` keeps `SBE_FTP_URL` at its default and
  sets `SBE_MQ_REST_PASSWORD` to the queue manager's `app` password).
- **Memory.** The overlays cap each container: Redpanda 1536 MB, queue manager 1 GB, API desk
  Postgres 512 MB, the desks 128 to 256 MB. In use after start: about 0.7 GB for all nine containers.
- **Stop one desk** (containers only, data kept):
  `docker compose -f ../gavriq-<name>-desk/compose.yaml -f deploy/portals/local.<name>-desk.override.yaml down`
  (add `--profile kafka` for the Kafka desk; never add `-v`).
