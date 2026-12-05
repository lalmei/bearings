.DEFAULT_GOAL := reinstall

CARGO_TARGET_DIR ?= $(CURDIR)/target
INSTALL_DIR ?= $(HOME)/Applications
BEARINGS_BUNDLE := $(abspath $(CARGO_TARGET_DIR))/debug/bundle/macos/Bearings.app
BEARINGS_SIDECARS := frontend/src-tauri/binaries
PNPM := npm exec --yes --package=pnpm@9.15.9 -- pnpm

.PHONY: reinstall
reinstall:
	@test "$$(uname -sm)" = "Darwin arm64" || { echo "Bearings reinstall requires Apple silicon macOS." >&2; exit 1; }
	@test -x "$(BEARINGS_SIDECARS)/bearings-diarizer-aarch64-apple-darwin" || ./scripts/setup-bearings-nemotron.sh
	cargo build -p llama-helper --target-dir "$(abspath $(CARGO_TARGET_DIR))"
	install -m 755 "$(abspath $(CARGO_TARGET_DIR))/debug/llama-helper" "$(BEARINGS_SIDECARS)/llama-helper-aarch64-apple-darwin"
	cd frontend && CARGO_TARGET_DIR="$(abspath $(CARGO_TARGET_DIR))" $(PNPM) exec tauri build --debug --config src-tauri/tauri.bearings.conf.json --features metal --bundles app
	@test -f "$(BEARINGS_BUNDLE)/Contents/Info.plist"
	mkdir -p "$(INSTALL_DIR)"
	rsync -a --delete "$(BEARINGS_BUNDLE)/" "$(INSTALL_DIR)/Bearings.app/"
	@echo "Installed $(INSTALL_DIR)/Bearings.app"
