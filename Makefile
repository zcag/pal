# What CI runs (.github/workflows/ci.yml, the check job), in its order, so
# a green `make test` is a green push: clippy with warnings as errors, the
# Rust workspace, the SDK's declarations (the app's typecheck reads them),
# the app's typecheck and vitest, the host's typecheck (which covers the
# examples) and bun test, the SDK's pack. The host's tests are its own
# (the contract every extension is held to, run over the extension repos'
# checkouts) and the bundled extensions' from the pal-extensions checkout
# (app/scripts/extension-repos.mjs: ../pal-extensions and ../pal-games beside
# this one, or PAL_EXTENSION_REPOS); those repos run all of theirs. The
# host's files run in parallel workers, one per core up to 8 (CI: one per
# core), and host/test/budget.ts fails a file over its time budget:
# host/test/README.md.
.PHONY: test
test:
	cargo clippy --workspace --all-targets -- -D warnings
	cargo test --workspace
	npm --prefix sdk run build
	cd app && npx tsc --noEmit && npx vitest run
	cd host && bunx tsc --noEmit && bunx tsc --noEmit -p tsconfig.surface.json && bunx tsc --noEmit -p ../web && bun test --parallel=$$(n=$$(getconf _NPROCESSORS_ONLN); echo $$(( n < 8 ? n : 8 ))) --reporter=junit --reporter-outfile=$${TMPDIR:-/tmp}/pal-host-tests.xml test/*.test.ts $$(bun ../app/scripts/extension-repos.mjs bundled-tests) && bun test/budget.ts $${TMPDIR:-/tmp}/pal-host-tests.xml
	cd sdk && npm pack --dry-run

# Sets one version everywhere it is written (tauri.conf.json is what the
# bundle and the tag guard in release.yml read; the two Cargo.toml,
# app/package.json and sdk/package.json (`@zcag/pal` on npm, published by
# hand: docs/releasing.md) follow, and their lockfiles; host/package.json
# carries no version), commits that bump alone, tags v$(VERSION) and pushes
# the branch and the tag, which starts release.yml (it publishes), and
# creates the draft release with its notes (app/scripts/release-notes.sh):
# the workflow's token was refused creating one for v0.4.4 (403) while
# uploading to one that exists works, so the workflow only uploads. Then it
# syncs pal.cagdas.io (`pal-site sync` on hermes) so /changelog carries the
# new section at once: the landing's version comes from the releases API, the
# changelog from the site's hourly repo sync, and the two disagreed for an
# hour after v0.7.0. DRY_RUN=1 prints every
# step (`+ ...`) and runs none. Refuses a dirty tree (the commit would sweep
# it up) and a tag that exists here or on origin. docs/releasing.md has the rest.
.PHONY: release
release:
	@[ -n "$(VERSION)" ] || { echo "usage: make release VERSION=x.y.z [DRY_RUN=1]"; exit 1; }
	@echo "$(VERSION)" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$$' || { echo "VERSION must be x.y.z (or x.y.z-pre)"; exit 1; }
	@set -e; tag=v$(VERSION); \
	run() { echo "+ $$*"; [ -n "$(DRY_RUN)" ] || "$$@"; }; \
	if git rev-parse -q --verify "refs/tags/$$tag" >/dev/null || git ls-remote --exit-code --tags origin "$$tag" >/dev/null 2>&1; then echo "$$tag exists already (here or on origin)"; exit 1; fi; \
	[ -n "$(DRY_RUN)" ] || [ -z "$$(git status --porcelain)" ] || { echo "working tree is dirty: commit or stash first, the release commit is the version bump alone"; exit 1; }; \
	grep -q "^## $(VERSION) · " docs/changelog.md || { echo "docs/changelog.md has no \"## $(VERSION) · <date>\" section: write what changed for users first (the release notes and pal.cagdas.io/changelog are made from it)"; exit 1; }; \
	run perl -pi -e 's/^(  "version": ")[^"]*/$${1}$(VERSION)/' app/src-tauri/tauri.conf.json app/package.json sdk/package.json; \
	run perl -pi -e 's/^(version = ")[^"]*/$${1}$(VERSION)/' app/src-tauri/Cargo.toml core/Cargo.toml; \
	run cargo update --workspace --offline -q; \
	run npm --prefix app install --package-lock-only --ignore-scripts --silent; \
	run bun install --lockfile-only; \
	run git commit -qam "$$tag"; \
	run git tag -a "$$tag" -m "$$tag"; \
	run git push origin HEAD "$$tag"; \
	run gh release create "$$tag" --draft --verify-tag --title "$$tag" --notes "$$(app/scripts/release-notes.sh "$$tag" 2>/dev/null || true)"; \
	run ssh -o ConnectTimeout=10 hermes /usr/local/bin/pal-site sync --data-dir /home/cagdas/.local/share/pal-site --ref main || echo "pal.cagdas.io not synced (its hourly sync picks the changelog up)"; \
	echo "$$tag pushed: https://github.com/zcag/pal/actions/workflows/release.yml (published as the latest release once every bundle is on it)"

# Promotes the registry's edge builds to stable, the index every pal
# follows (docs/registry.md): `make ext-release` for every extension,
# `make ext-release NAMES="weather timer"` for some. It dispatches
# .github/workflows/extensions.yml on main with `promote` and watches that
# run to the end, failing when it fails; the run's summary lists what was
# promoted, with hashes. Edge is what green pushes to main built, so push
# and let ci pass first. docs/releasing.md has the rest.
.PHONY: ext-release
ext-release:
	@set -e; out=$$(gh workflow run extensions.yml --ref main -f promote="$(or $(strip $(NAMES)),all)" 2>&1); echo "$$out"; \
	id=$$(echo "$$out" | grep -Eo 'actions/runs/[0-9]+' | cut -d/ -f3); \
	[ -n "$$id" ] || { sleep 5; id=$$(gh run list --workflow extensions.yml --event workflow_dispatch -L 1 --json databaseId -q '.[0].databaseId'); }; \
	gh run watch "$$id" --exit-status

# Builds the macOS app and installs it to /Applications, signed with the
# "pal-dev" identity every release is signed with too (release.yml), so a
# local build, a release and an update are one app to macOS and keep its
# Accessibility and other grants. A keychain without it imports it from
# PAL_DEV_P12 (default: the Syncthing secrets, the password beside it in
# pal-dev.env); with neither, nothing is built: an ad-hoc pal would drop
# every grant. Quits the running instance, swaps the bundle, relaunches
# through LaunchServices.
# Keeps its symbols (releases strip them): a hang's sample (watchdog.rs) then
# names pal's own frames. The bundled extensions are built from the
# checkouts beside this one (../pal-extensions; build-extensions.sh's local
# mode, offline); PAL_BUNDLE=registry takes stable's builds as a release does.
PAL_DEV_P12 ?= $(HOME)/Sync/.secrets/pal/pal-dev.p12
PAL_BUNDLE ?= local
TARGET_DIR = $(shell cargo metadata --format-version 1 --no-deps | jq -r .target_directory)
.PHONY: app
app:
	@security find-identity -p codesigning 2>/dev/null | grep -q '"pal-dev"' || { \
		[ -f "$(PAL_DEV_P12)" ] || { echo "no pal-dev signing identity and no $(PAL_DEV_P12) to import it from (docs/releasing.md)"; exit 1; }; \
		. "$(dir $(PAL_DEV_P12))pal-dev.env" && app/scripts/signing-key.sh "$(PAL_DEV_P12)" "$$PAL_DEV_P12_PASSWORD"; }
	cd app && PAL_BUNDLE=$(PAL_BUNDLE) CARGO_PROFILE_RELEASE_STRIP=false npm run tauri build -- --config '{"bundle":{"createUpdaterArtifacts":false,"macOS":{"signingIdentity":"pal-dev"}}}'
	-pal quit 2>/dev/null; sleep 1
	rm -rf /Applications/pal.app && cp -R $(TARGET_DIR)/release/bundle/macos/pal.app /Applications/pal.app
	open -a /Applications/pal.app
	@codesign -dv /Applications/pal.app 2>&1 | grep -E '^Authority|^Signature' | head -2

# The Linux twin of `make app`: builds the .deb from this checkout and
# installs it into PAL_PREFIX (bin/, lib/pal/), where pal.service runs it,
# then restarts the service. How a fix reaches a Linux box without a release.
PAL_PREFIX ?= $(HOME)/.local/share/pal
.PHONY: install-linux
install-linux:
	cd app && PAL_BUNDLE=$(PAL_BUNDLE) npm run tauri build -- --bundles deb --config '{"bundle":{"createUpdaterArtifacts":false}}'
	@set -e; deb=$$(realpath "$$(ls -t $(TARGET_DIR)/release/bundle/deb/*.deb | head -1)"); x=$$(mktemp -d); \
		trap 'rm -rf "$$x"; systemctl --user start pal.service' EXIT; cd "$$x"; bsdtar -xf "$$deb"; bsdtar -xf data.tar.*; \
		systemctl --user stop pal.service; \
		mkdir -p $(PAL_PREFIX)/bin $(PAL_PREFIX)/lib; cp usr/bin/pal usr/bin/pal-bun $(PAL_PREFIX)/bin/; \
		rm -rf $(PAL_PREFIX)/lib/pal; cp -R usr/lib/pal $(PAL_PREFIX)/lib/pal; \
		echo "installed $$(basename $$deb) into $(PAL_PREFIX)"

# The store screenshots, both themes (docs/design/screenshots.md), of the
# extension repos' checkouts beside this one (each repo's own `make shots`
# is the same): `make shots` for every extension, `make shots EXT="privacy timer"` for some;
# `DESIGN=ink` renders them in a built-in design into $TMPDIR/pal-shots-ink/
# to look at, the store's pictures untouched.
.PHONY: shots
shots:
	EXT="$(EXT)" DESIGN="$(DESIGN)" app/scripts/make-shots.sh

# The Android app (docs/android.md): `android` tests, builds and signs android/dist/pal.apk with the
# version.json that names it; `android-publish` puts both where the pal on this machine serves
# /app/ from. APP_CA=<pem> goes with them when a private authority signs pal's address.
ifeq ($(shell uname),Darwin)
ANDROID_JAVA ?= /opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
ANDROID_HOME ?= $(HOME)/Library/Android/sdk
APP_DIR ?= $(HOME)/Library/Application Support/io.cagdas.pal/app
else
ANDROID_JAVA ?= $(HOME)/.local/opt/jdk17
ANDROID_HOME ?= $(HOME)/Android/sdk
APP_DIR ?= $(HOME)/.local/share/io.cagdas.pal/app
endif
.PHONY: android android-publish
android:
	cd android && rm -rf app/build/outputs/apk/release && JAVA_HOME="$(ANDROID_JAVA)" ANDROID_HOME="$(ANDROID_HOME)" ./gradlew -q testReleaseUnitTest assembleRelease
	@test -f android/app/build/outputs/apk/release/app-release.apk || { echo "unsigned: no key in ~/.config/pal-android (or -Ppal.secrets=DIR)"; exit 1; }
	mkdir -p android/dist && cp android/app/build/outputs/apk/release/app-release.apk android/dist/pal.apk
	android/version-json.sh > android/dist/version.json

android-publish:
	install -d "$(APP_DIR)"
	install -m644 android/dist/pal.apk "$(APP_DIR)/pal.apk"
	install -m644 android/dist/version.json "$(APP_DIR)/version.json"
	$(if $(APP_CA),install -m644 "$(APP_CA)" "$(APP_DIR)/ca.crt")
