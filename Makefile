HOST_IMAGE ?= ghcr.io/kamiagent/kami-host:latest
CONTROLLER_IMAGE ?= ghcr.io/kamiagent/kami-controller:latest
KEEPER_IMAGE ?= ghcr.io/kamiagent/kami-keeper:latest
# What an image was built from, and the recovery service that it needs.
IMAGE_LABELS = --label org.opencontainers.image.revision=$(shell git rev-parse HEAD) \
	--label io.kami.dirty=$(if $(shell git status --porcelain),true,false) \
	--label io.kami.keeper-protocol=$(shell sed -n 's/.*Version = "\(.*\)"/\1/p' internal/keeper/protocol/protocol.go)
.PHONY: build build-web image image-controller image-keeper test race vet run check ci ci-changed ci-fast ci-full ci-nightly
build:
	mkdir -p bin
	go build -trimpath -o bin/controller ./cmd/controller
	go build -trimpath -o bin/host ./cmd/host
	go build -trimpath -o bin/kami ./cmd/kami
	go build -trimpath -o bin/buildeci ./cmd/buildeci
	go build -trimpath -o bin/keeper ./cmd/keeper
build-web:
	npm --prefix frontend ci --prefer-offline
	npm --prefix frontend run build
	mkdir -p bin
	go build -tags webui -trimpath -o bin/controller ./cmd/controller
image:
	docker build -f build/Dockerfile.host $(IMAGE_LABELS) -t $(HOST_IMAGE) .
image-controller:
	docker build -f build/Dockerfile.controller $(IMAGE_LABELS) -t $(CONTROLLER_IMAGE) .
image-keeper:
	docker build -f build/Dockerfile.keeper $(IMAGE_LABELS) -t $(KEEPER_IMAGE) .
test:
	go test -timeout 20m ./...
race:
	./scripts/ci.sh fast --only race
vet:
	go vet ./...
run:
	./scripts/start.sh
check:
	./scripts/check-dependencies.sh
ci:
	./scripts/ci.sh all
# The everyday check: only what the changed files need.
ci-changed:
	./scripts/ci.sh changed
ci-fast:
	./scripts/ci.sh fast
ci-full:
	./scripts/ci.sh full
# Everything again, whatever passed before. scripts/ci-nightly.sh install runs it every night.
ci-nightly:
	./scripts/ci-nightly.sh run
