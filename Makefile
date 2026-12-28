HOST_IMAGE ?= ghcr.io/danduma/kami-host:latest
CONTROLLER_IMAGE ?= ghcr.io/danduma/kami-controller:latest
.PHONY: build build-web image image-controller test race vet run check ci ci-changed ci-fast ci-full ci-nightly
build:
	mkdir -p bin
	go build -trimpath -o bin/controller ./cmd/controller
	go build -trimpath -o bin/host ./cmd/host
	go build -trimpath -o bin/kami ./cmd/kami
	go build -trimpath -o bin/buildeci ./cmd/buildeci
build-web:
	npm --prefix frontend ci --prefer-offline
	npm --prefix frontend run build
	mkdir -p bin
	go build -tags webui -trimpath -o bin/controller ./cmd/controller
image:
	docker build -f build/Dockerfile.host -t $(HOST_IMAGE) .
image-controller:
	docker build -f build/Dockerfile.controller -t $(CONTROLLER_IMAGE) .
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
