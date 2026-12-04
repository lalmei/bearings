.DEFAULT_GOAL := reinstall

CARGO_TARGET_DIR ?= $(CURDIR)/target
INSTALL_DIR ?= $(HOME)/Applications
MOOTILY_BUNDLE := $(abspath $(CARGO_TARGET_DIR))/debug/bundle/macos/Mootily.app
MOOTILY_SIDECARS := frontend/src-tauri/binaries
PNPM := npm exec --yes --package=pnpm@9.15.9 -- pnpm

.PHONY: reinstall
reinstall:
	@test "$$(uname -sm)" = "Darwin arm64" || { echo "Mootily reinstall requires Apple silicon macOS." >&2; exit 1; }
	@test -x "$(MOOTILY_SIDECARS)/mootily-diarizer-aarch64-apple-darwin" || ./scripts/setup-mootily-nemotron.sh
	cargo build -p llama-helper --target-dir "$(abspath $(CARGO_TARGET_DIR))"
	install -m 755 "$(abspath $(CARGO_TARGET_DIR))/debug/llama-helper" "$(MOOTILY_SIDECARS)/llama-helper-aarch64-apple-darwin"
	cd frontend && CARGO_TARGET_DIR="$(abspath $(CARGO_TARGET_DIR))" $(PNPM) exec tauri build --debug --config src-tauri/tauri.mootily.conf.json --features metal --bundles app
	@test -f "$(MOOTILY_BUNDLE)/Contents/Info.plist"
	mkdir -p "$(INSTALL_DIR)"
	rsync -a --delete "$(MOOTILY_BUNDLE)/" "$(INSTALL_DIR)/Mootily.app/"
	@echo "Installed $(INSTALL_DIR)/Mootily.app"
