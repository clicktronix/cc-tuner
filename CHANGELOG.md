# Changelog

All notable changes to this project are documented in this file.

## [0.34.2](https://github.com/clicktronix/cc-tuner/compare/v0.34.1...v0.34.2) (2026-12-31)


### Bug Fixes

* **delivery:** keep the spec's Codex review under --review none ([#120](https://github.com/clicktronix/cc-tuner/issues/120)) ([46b1650](https://github.com/clicktronix/cc-tuner/commit/46b16501149b092702373e294cfe86882c31d7a3)), closes [#79](https://github.com/clicktronix/cc-tuner/issues/79)

## [0.34.1](https://github.com/clicktronix/cc-tuner/compare/v0.34.0...v0.34.1) (2026-12-28)


### Bug Fixes

* **delivery:** publish only verdicts and retry interrupted reviews ([#118](https://github.com/clicktronix/cc-tuner/issues/118)) ([d436848](https://github.com/clicktronix/cc-tuner/commit/d4368489bd4a6b6dad085f7605e2e75cb86f1059))

## [0.34.0](https://github.com/clicktronix/cc-tuner/compare/v0.33.0...v0.34.0) (2026-12-28)


### Features

* **spec:** plan defects, refactors and rollout from evidence ([#115](https://github.com/clicktronix/cc-tuner/issues/115)) ([74b4112](https://github.com/clicktronix/cc-tuner/commit/74b41129ab362560013fc93acb98151520d4b850))


### Bug Fixes

* **delivery:** hold the merge only for what must be saved before it ([#117](https://github.com/clicktronix/cc-tuner/issues/117)) ([511f1ba](https://github.com/clicktronix/cc-tuner/commit/511f1ba4d8a686c946b74428b46fb23ab9f8228f))

## [0.33.0](https://github.com/clicktronix/cc-tuner/compare/v0.32.0...v0.33.0) (2026-12-28)


### Features

* **verify:** name the checks that pass on broken code ([#114](https://github.com/clicktronix/cc-tuner/issues/114)) ([c977a2e](https://github.com/clicktronix/cc-tuner/commit/c977a2ec3da64b05be4b26181795260738f0553a))


### Bug Fixes

* **delivery:** limit comment fixes and recheck GitLab targets ([#112](https://github.com/clicktronix/cc-tuner/issues/112)) ([5b45a33](https://github.com/clicktronix/cc-tuner/commit/5b45a337dd4dfc0387933f4936d41147452ddf81))
* **guard:** protect unsaved files and verify the live PR target ([#111](https://github.com/clicktronix/cc-tuner/issues/111)) ([b7364c3](https://github.com/clicktronix/cc-tuner/commit/b7364c38d327f7376a39f7a889ca9ea69c961b61))

## [0.32.0](https://github.com/clicktronix/cc-tuner/compare/v0.31.2...v0.32.0) (2026-12-24)


### Features

* **delivery:** add a delivery stage for any pull request and shorten the skills ([#109](https://github.com/clicktronix/cc-tuner/issues/109)) ([86aff2b](https://github.com/clicktronix/cc-tuner/commit/86aff2ba0514ea6cbb9a609f8cc3282f5c8011e3))

## [0.31.2](https://github.com/clicktronix/cc-tuner/compare/v0.31.1...v0.31.2) (2026-12-16)


### Bug Fixes

* **setup:** share the SDLC rule across Claude Code and Codex ([#107](https://github.com/clicktronix/cc-tuner/issues/107)) ([35484ff](https://github.com/clicktronix/cc-tuner/commit/35484ff0627ecfab6c66bc3be4f6d7903fa28e6a))

## [0.31.1](https://github.com/clicktronix/cc-tuner/compare/v0.31.0...v0.31.1) (2026-12-12)


### Bug Fixes

* **hooks:** judge a lone slice-unit by what overlapped it ([#105](https://github.com/clicktronix/cc-tuner/issues/105)) ([2f2b620](https://github.com/clicktronix/cc-tuner/commit/2f2b620f140ccdf8653a5f5717a5a5b4c2fb4f79))

## [0.31.0](https://github.com/clicktronix/cc-tuner/compare/v0.30.0...v0.31.0) (2026-12-10)


### Features

* **hooks:** note a slice-unit dispatched with nothing beside it ([#103](https://github.com/clicktronix/cc-tuner/issues/103)) ([a1145d5](https://github.com/clicktronix/cc-tuner/commit/a1145d5e381cc4508731866e6a2b9b9d7b3f9f68))


### Bug Fixes

* **setup:** doctor diagnoses codex config errors, stale checkouts, formatted rules; reports hook commands that discard exit status ([#102](https://github.com/clicktronix/cc-tuner/issues/102)) ([258a78c](https://github.com/clicktronix/cc-tuner/commit/258a78c20e236ae66fcd88c3bab0ec2a4024c925))

## [0.30.0](https://github.com/clicktronix/cc-tuner/compare/v0.29.0...v0.30.0) (2026-12-07)


### ⚠ BREAKING CHANGES

* setup doctor and the SDLC rule ([#99](https://github.com/clicktronix/cc-tuner/issues/99)) (#100)

### Features

* setup doctor and the SDLC rule ([#99](https://github.com/clicktronix/cc-tuner/issues/99)) ([#100](https://github.com/clicktronix/cc-tuner/issues/100)) ([cb017a6](https://github.com/clicktronix/cc-tuner/commit/cb017a64def1a08ea32554cde46f746dcd7c7a8c))

## [0.29.0](https://github.com/clicktronix/cc-tuner/compare/v0.28.0...v0.29.0) (2026-12-07)


### ⚠ BREAKING CHANGES

* thin plugin — five skills, the rest as references ([#96](https://github.com/clicktronix/cc-tuner/issues/96)) (#97)

### Features

* thin plugin — five skills, the rest as references ([#96](https://github.com/clicktronix/cc-tuner/issues/96)) ([#97](https://github.com/clicktronix/cc-tuner/issues/97)) ([5b5c141](https://github.com/clicktronix/cc-tuner/commit/5b5c1419389131d68c96c8734d017c2b8eb06cd1))

## [0.28.0](https://github.com/clicktronix/cc-tuner/compare/v0.27.0...v0.28.0) (2026-12-06)


### Features

* **run:** spend heavy checks once and keep executors on focused ones ([#93](https://github.com/clicktronix/cc-tuner/issues/93)) ([#94](https://github.com/clicktronix/cc-tuner/issues/94)) ([9720871](https://github.com/clicktronix/cc-tuner/commit/9720871129ccd72da6fb00493fae4119cfff2c84))

## [0.27.0](https://github.com/clicktronix/cc-tuner/compare/v0.26.0...v0.27.0) (2026-11-24)


### Features

* **spec:** design steps leave a record the spec-lint checks ([#91](https://github.com/clicktronix/cc-tuner/issues/91)) ([d387b51](https://github.com/clicktronix/cc-tuner/commit/d387b5164d1a106a8456ab49deaf9e02003eac13))

## [0.26.0](https://github.com/clicktronix/cc-tuner/compare/v0.25.1...v0.26.0) (2026-11-24)


### Features

* **run:** size a review renewal with --rounds when the user names a number ([#89](https://github.com/clicktronix/cc-tuner/issues/89)) ([1be5e43](https://github.com/clicktronix/cc-tuner/commit/1be5e436a970c12fab408e2b0b8f6791a627beb6))

## [0.25.1](https://github.com/clicktronix/cc-tuner/compare/v0.25.0...v0.25.1) (2026-11-23)


### Bug Fixes

* **peers:** take the lease of an exclusive resource under a kernel file lock ([#87](https://github.com/clicktronix/cc-tuner/issues/87)) ([a5b02da](https://github.com/clicktronix/cc-tuner/commit/a5b02da90800e6736682466534a31d5f33614a5d))

## [0.25.0](https://github.com/clicktronix/cc-tuner/compare/v0.24.1...v0.25.0) (2026-11-23)


### Features

* show running subagent models in the usage statusline ([#85](https://github.com/clicktronix/cc-tuner/issues/85)) ([c78fe37](https://github.com/clicktronix/cc-tuner/commit/c78fe379b271d032f12dec1313f4103e06406116))

## [0.24.1](https://github.com/clicktronix/cc-tuner/compare/v0.24.0...v0.24.1) (2026-11-22)


### Bug Fixes

* lighter /run path, approval marker with spaces, no dollar accounting ([#83](https://github.com/clicktronix/cc-tuner/issues/83)) ([8679e93](https://github.com/clicktronix/cc-tuner/commit/8679e93f8d1f828d97f0e3f854e23ba0b30d5666))

## [0.24.0](https://github.com/clicktronix/cc-tuner/compare/v0.23.0...v0.24.0) (2026-11-18)


### Features

* **run:** work in the checkout without commits or publication under --local-only ([df15656](https://github.com/clicktronix/cc-tuner/commit/df156562e0e19c635ffaa8e0b7b1131ed84db83f))


### Bug Fixes

* **hooks:** restore a --local-only plan at session start and name a working copy that differs from HEAD ([df15656](https://github.com/clicktronix/cc-tuner/commit/df156562e0e19c635ffaa8e0b7b1131ed84db83f))
* **merge:** name the repository searched when the pull request is missing ([df15656](https://github.com/clicktronix/cc-tuner/commit/df156562e0e19c635ffaa8e0b7b1131ed84db83f))
* respect delivery permissions and preserve review evidence ([#81](https://github.com/clicktronix/cc-tuner/issues/81)) ([df15656](https://github.com/clicktronix/cc-tuner/commit/df156562e0e19c635ffaa8e0b7b1131ed84db83f))

## [0.23.0](https://github.com/clicktronix/cc-tuner/compare/v0.22.1...v0.23.0) (2026-11-16)


### Features

* fresh-machine onboarding and delivery routes beyond GitHub ([#71](https://github.com/clicktronix/cc-tuner/issues/71)) ([45795a7](https://github.com/clicktronix/cc-tuner/commit/45795a7977be8dd4e397525add955f2cf074beb6))
* **heavy:** start heavy checks by machine capacity ([#72](https://github.com/clicktronix/cc-tuner/issues/72)) ([#75](https://github.com/clicktronix/cc-tuner/issues/75)) ([bc3b965](https://github.com/clicktronix/cc-tuner/commit/bc3b965c119a2b8776ac1d2fce2500215f843d49))
* **peers:** sessions of one product see each other and do not break each other's work ([#73](https://github.com/clicktronix/cc-tuner/issues/73)) ([#80](https://github.com/clicktronix/cc-tuner/issues/80)) ([26def89](https://github.com/clicktronix/cc-tuner/commit/26def890b0bebb7b47fe1e4be3307bfd79cd219e))

## [0.22.1](https://github.com/clicktronix/cc-tuner/compare/v0.22.0...v0.22.1) (2026-11-08)


### Bug Fixes

* settle groom decisions only from a record by someone with access ([#67](https://github.com/clicktronix/cc-tuner/issues/67)) ([cd2f579](https://github.com/clicktronix/cc-tuner/commit/cd2f57953870c5bb8f62a4590f9ea672828988ee))
* synchronize heavy slot owner publication ([#69](https://github.com/clicktronix/cc-tuner/issues/69)) ([43453b9](https://github.com/clicktronix/cc-tuner/commit/43453b907cd660317a36cd2f17dd5261bef94bd1))

## [0.22.0](https://github.com/clicktronix/cc-tuner/compare/v0.21.0...v0.22.0) (2026-11-03)


### Features

* card moves outside spec and run in the rule; atomic heavy-slot owner file; release PR re-validation ([#65](https://github.com/clicktronix/cc-tuner/issues/65)) ([e66e9dd](https://github.com/clicktronix/cc-tuner/commit/e66e9ddd535501472ec378b1c7f5364faf6c64d5))

## [0.21.0](https://github.com/clicktronix/cc-tuner/compare/v0.20.1...v0.21.0) (2026-10-31)


### Features

* board moves in spec and run, a blind-spots lens, grooming without a branch ([#63](https://github.com/clicktronix/cc-tuner/issues/63)) ([d3e0876](https://github.com/clicktronix/cc-tuner/commit/d3e0876da88cf414ae2d7dfdcac74f95f011363c))

## [0.20.1](https://github.com/clicktronix/cc-tuner/compare/v0.20.0...v0.20.1) (2026-10-24)


### Documentation

* trim duplicated and over-long agent prose ([#59](https://github.com/clicktronix/cc-tuner/pull/59))

## [0.20.0](https://github.com/clicktronix/cc-tuner/compare/v0.19.0...v0.20.0) (2026-10-24)


### Features

* give Matt Pocock skills their moments and compare the task-flow rule in doctor ([#57](https://github.com/clicktronix/cc-tuner/issues/57)) ([c1ee226](https://github.com/clicktronix/cc-tuner/commit/c1ee226ef7e85c648fb784f12e9c38fbf61437b6))

## [0.19.0](https://github.com/clicktronix/cc-tuner/compare/v0.18.0...v0.19.0) (2026-10-23)


### Features

* behaviour wave 1 — heavy checks, resources, verify record, secret guard ([#55](https://github.com/clicktronix/cc-tuner/issues/55)) ([8fa82f0](https://github.com/clicktronix/cc-tuner/commit/8fa82f02f2d6a75c182c6e96cf2c582ce447b194))

## [0.18.0](https://github.com/clicktronix/cc-tuner/compare/v0.17.0...v0.18.0) (2026-10-22)


### Features

* subagent models in the status line, PR body via pr, GLOSSARY.md ([#53](https://github.com/clicktronix/cc-tuner/issues/53)) ([e5fb52a](https://github.com/clicktronix/cc-tuner/commit/e5fb52a76a2186a25a315f2fe6ae7b2817a0de4e))

## [0.17.0](https://github.com/clicktronix/cc-tuner/compare/v0.16.0...v0.17.0) (2026-10-22)


### Features

* native resource lifecycle, skill audit fixes and Haiku readers ([#49](https://github.com/clicktronix/cc-tuner/issues/49)) ([7b4561d](https://github.com/clicktronix/cc-tuner/commit/7b4561de7990ae64d59853491870177a6b12df71))

## [0.16.0](https://github.com/clicktronix/cc-tuner/compare/v0.15.0...v0.16.0) (2026-09-29)


### ⚠ BREAKING CHANGES

* /cc-tuner:task-flow-setup and /cc-tuner:statusline-setup are removed; use the task-flow and statusline nodes of /cc-tuner:setup.

### Features

* one continuous delivery flow with machine-wide heavy-check slots ([#47](https://github.com/clicktronix/cc-tuner/issues/47)) ([c74de52](https://github.com/clicktronix/cc-tuner/commit/c74de5261e1aed2d5cd3d11f3e141c3123f0a961))

## [0.15.0](https://github.com/clicktronix/cc-tuner/compare/v0.14.1...v0.15.0) (2026-09-20)


### Features

* **deep-review:** shard file-local lenses over a large candidate ([#45](https://github.com/clicktronix/cc-tuner/issues/45)) ([32c55de](https://github.com/clicktronix/cc-tuner/commit/32c55dee67368f82a968d31a014c912eaa07fb92))

## [0.14.1](https://github.com/clicktronix/cc-tuner/compare/v0.14.0...v0.14.1) (2026-09-19)


### Bug Fixes

* **setup:** check the review contract where merge.sh reads it ([#43](https://github.com/clicktronix/cc-tuner/issues/43)) ([6f403db](https://github.com/clicktronix/cc-tuner/commit/6f403db717cf6e20e6f1a8e7a2a1497f740236ad)), closes [#42](https://github.com/clicktronix/cc-tuner/issues/42)

## [0.14.0](https://github.com/clicktronix/cc-tuner/compare/v0.13.0...v0.14.0) (2026-09-19)


### Features

* enforce read-only lenses and spawn depth through the platform, not the brief ([#39](https://github.com/clicktronix/cc-tuner/issues/39)) ([cc6a42a](https://github.com/clicktronix/cc-tuner/commit/cc6a42a5fd5814f7a8e639da5ba621534bf7f35e))
* **run:** cap slice units with a shipped agent definition and own the partial return ([#40](https://github.com/clicktronix/cc-tuner/issues/40)) ([afc4f62](https://github.com/clicktronix/cc-tuner/commit/afc4f6256cda0435b322212fc0ee005c6f176483))

## [0.13.0](https://github.com/clicktronix/cc-tuner/compare/v0.12.0...v0.13.0) (2026-09-10)


### Features

* decide once, before discovery, whether Codex research reads alongside ([2d41106](https://github.com/clicktronix/cc-tuner/commit/2d41106f13a5f30fbe95945c719adaea026c7b40))
* one setup command run as nodes ([e77f836](https://github.com/clicktronix/cc-tuner/commit/e77f836339ad86f9aae9f6b59724a6d3aa53b5f1))
* read tracker from repository policy and present branch/commit rules as defaults ([e016c24](https://github.com/clicktronix/cc-tuner/commit/e016c24e4d5a4d559783055259714e293fbb31f6))
* rolling dispatch with a parser-owned active set ([cc5676d](https://github.com/clicktronix/cc-tuner/commit/cc5676d32fffc2872817f9b049fd3a3afbd8a3e1))


### Bug Fixes

* drop private provenance from instruction, template, scenario and eval surfaces ([32f27c2](https://github.com/clicktronix/cc-tuner/commit/32f27c24d61f9bfdf35d5e4d43bb75997d384560))
* spec no longer dies without the bridge; writer, setup and placement follow-ups ([4ba37fa](https://github.com/clicktronix/cc-tuner/commit/4ba37fa2472e44e843c340ffeebe48e8d7084353))

## [0.12.0](https://github.com/clicktronix/cc-tuner/compare/v0.11.0...v0.12.0) (2026-09-09)


### ⚠ BREAKING CHANGES

* The smoke-verify Stop hook is removed, together with its per-repo config, its attestation writer, its installer and the `smoke-verify-setup` skill. Verification is now the `verify-feature` stage of `/cc-tuner:run`, which picks the proof from the behaviour instead of the changed file's path. Outside a run, nothing blocks a turn that never exercised its change. After upgrading, remove any leftover smoke-verify hook entry and per-repo config ([#25](https://github.com/clicktronix/cc-tuner/issues/25)) ([29ca584](https://github.com/clicktronix/cc-tuner/commit/29ca584efc6b0543c3fc40b2f82c9eb6c47fe5ef))


### Features

* Fit the merge gate, the verification gate and the run loop to other repositories: `merge.sh` takes `--ci required|any|none:<reason>` instead of assuming branch protection, `/cc-tuner:run` delegates each slice to a dynamic subagent while keeping every stop, and `/cc-tuner:setup` offers the `CLAUDE_CODE_ENABLE_TODO_TOOLS` settings line ([#25](https://github.com/clicktronix/cc-tuner/issues/25)) ([29ca584](https://github.com/clicktronix/cc-tuner/commit/29ca584efc6b0543c3fc40b2f82c9eb6c47fe5ef))
* add agent-rules and repository setup ([#29](https://github.com/clicktronix/cc-tuner/issues/29)) ([67cf44a](https://github.com/clicktronix/cc-tuner/commit/67cf44a2cf34ce4b78aebffafc707edaae9e8077))


### Bug Fixes

* **claude-md-writer:** CLAUDE.md has a hard 4 MiB limit, not "any length" ([#26](https://github.com/clicktronix/cc-tuner/issues/26)) ([0eb0e32](https://github.com/clicktronix/cc-tuner/commit/0eb0e3242b53080f53b8b7e9e41c7f7846aeabfd))
* **task-flow,claude-md-writer:** make the plugin's own advice followable and checkable ([#27](https://github.com/clicktronix/cc-tuner/issues/27)) ([72fef0b](https://github.com/clicktronix/cc-tuner/commit/72fef0bf1d08f066a9313d0336b0ddb8ebe7be3f))

## [0.11.0](https://github.com/clicktronix/cc-tuner/compare/v0.10.0...v0.11.0) (2026-08-29)


### Features

* simplify native-first lifecycle ([#21](https://github.com/clicktronix/cc-tuner/issues/21)) ([7746c61](https://github.com/clicktronix/cc-tuner/commit/7746c61c27b6af30af2613d65a1c08fa4e5b26c4))


### Bug Fixes

* ignore release-only version in eval gate ([#24](https://github.com/clicktronix/cc-tuner/issues/24)) ([904c78a](https://github.com/clicktronix/cc-tuner/commit/904c78addb460d6ae39b2124357fe91737c00e50))
* preserve release validation provenance ([#23](https://github.com/clicktronix/cc-tuner/issues/23)) ([d4e0388](https://github.com/clicktronix/cc-tuner/commit/d4e0388c4be92ea1edaccea3589d2920818430d7))

## [0.10.0](https://github.com/clicktronix/cc-tuner/compare/v0.9.0...v0.10.0) (2026-08-11)


### ⚠ BREAKING CHANGES

* run guards now bind to a journaled run ID and immutable target SHA.
* spec/run split, effort tiering, /delegate and smoke-verify skill removed ([#11](https://github.com/clicktronix/cc-tuner/issues/11))

### Features

* enforce run lifecycle state ([6e2b06b](https://github.com/clicktronix/cc-tuner/commit/6e2b06bcaf2025e4538c069b57e1d9c983e29b62))
* enforce run lifecycle state ([e83dc34](https://github.com/clicktronix/cc-tuner/commit/e83dc3455fba4c7d179ccf99236b0442373f785f))
* runctl owns the prepared-file location ([7770172](https://github.com/clicktronix/cc-tuner/commit/7770172c6ea9cfb21988306d8755ecf03c35aa7d))
* spec/run split, effort tiering, /delegate and smoke-verify skill removed ([#11](https://github.com/clicktronix/cc-tuner/issues/11)) ([0c97e96](https://github.com/clicktronix/cc-tuner/commit/0c97e96f949e12ffb070e2e3c1ddd47879e85f86))


### Bug Fixes

* bind delivery to live pull request ([8a9c048](https://github.com/clicktronix/cc-tuner/commit/8a9c04851d2a24a6e083b8b2b8bf30de53a616ca))
* close the fence escapes and stop overstating the gate ([fb1c601](https://github.com/clicktronix/cc-tuner/commit/fb1c60132647a006c6de019c6ed72524a7a1d44b))
* complete spec-run delivery lifecycle ([f9bd5d6](https://github.com/clicktronix/cc-tuner/commit/f9bd5d6e1cf72802f3727dc2318ab8cfabd3cfb1))
* enforce complete lifecycle plan ([f6ebab2](https://github.com/clicktronix/cc-tuner/commit/f6ebab2d0b19884ac73426e901f760c3d3c1a56e))
* fence the hard-link escape and fix install precedence ([5f0cacc](https://github.com/clicktronix/cc-tuner/commit/5f0caccdb38d355bded2f51dc8a3d419706211c4))
* freeze completed lifecycle evidence ([1e9767a](https://github.com/clicktronix/cc-tuner/commit/1e9767a47b664de2de81ad49b3a75987724e5352))
* harden lifecycle delivery guards ([250fa7a](https://github.com/clicktronix/cc-tuner/commit/250fa7a26ddead2353a396334d2c67a0847eded5))
* isolate prepared files by repository ([cc3b576](https://github.com/clicktronix/cc-tuner/commit/cc3b576c7bf29e93991b137566a9ec760c77ab10))
* journal the unblock decision instead of discarding it ([42b26db](https://github.com/clicktronix/cc-tuner/commit/42b26dba288776ddcd3d67f369c05bbb9ebe9ed5))
* make a blocked run survive the phase loop ([6ba048f](https://github.com/clicktronix/cc-tuner/commit/6ba048f5a05b4a4b8dd4cb93f7b4ca4cfdbd0762))
* read the link count portably in the mutation fence ([c07a869](https://github.com/clicktronix/cc-tuner/commit/c07a8694617ea8031d376963e50755d8ffb499f1))
* require verified Codex approval ([cd63e3d](https://github.com/clicktronix/cc-tuner/commit/cd63e3dcfee6ac92652ce7bf834a5e2c85157212))
* stop the delivery gate reading its own address from a test hook ([8132bd7](https://github.com/clicktronix/cc-tuner/commit/8132bd7caa42991ae2471ee0abe940e541aa652e))
* take run evidence from stdin before the state lock ([15dae66](https://github.com/clicktronix/cc-tuner/commit/15dae661e0eafd3d42458b2cd782926a63dc7052))
* validate review fingerprint contract ([214c603](https://github.com/clicktronix/cc-tuner/commit/214c603f3e4c3482adb4a96e1336a4a6104bef8f))
* verify Codex approval and post-implementation content ([54cf747](https://github.com/clicktronix/cc-tuner/commit/54cf7475bd3221d6d8845913fcd6cc7b12b5806b))
* verify post-merge completion ([ec018f1](https://github.com/clicktronix/cc-tuner/commit/ec018f1d21a1831bc7fe4e62aa4987f5e3bc98ff))

## [0.9.0](https://github.com/clicktronix/cc-tuner/compare/v0.8.0...v0.9.0) (2026-07-31)


### Features

* /cc-tuner:setup entry point + release-please for versioning ([#8](https://github.com/clicktronix/cc-tuner/issues/8)) ([d8f3f73](https://github.com/clicktronix/cc-tuner/commit/d8f3f73a1443012f9e102dc5a8f6ff922ba5bffb))


### Bug Fixes

* **claude-md-writer:** refresh against current memory docs, correct the /memory claim ([#10](https://github.com/clicktronix/cc-tuner/issues/10)) ([0cb3c7c](https://github.com/clicktronix/cc-tuner/commit/0cb3c7cfdb06ee502beb852a08ba3203f4a76f8b))

## [0.8.0] - 2026-07-31

Ports two PRs (#2, #3) that were authored against the pre-rename `git-flow` files and stranded when
0.7.0 deleted them. Four verification behaviours, each from a documented production incident, each
now measured on a two-arm probe rather than shipped on the incident alone.

### Added

- **Four anti-pattern case studies in the `task-flow` skill.**
  - *Test that could never fail* (2026-07-28) — a regression test built its second patch from the
    already-merged state while every production handler closes over the render snapshot, so it passed
    against the broken implementation and could not have caught the defect it guarded. Inlining the
    old implementation as a throwaway mutant showed red/green in under two minutes.
  - *"Not my file" as a scope rebuttal* (2026-07-28) — a cross-writer race was deferred as
    pre-existing because the cited file was outside the diff, while the branch's own new writers were
    what made the collision reachable. Symmetrically, a "product decision" turned out to be a
    branch-introduced default. Provenance of the **defect** decides, not provenance of the file.
  - *Trusting autofix output* (2026-07-28, twice in one session) — `eslint --fix` folded value
    imports into an `import type` block and the formatter moved a comment past a bare `return`.
    Neither appeared in the fixer's zero-error report; both surfaced on the next typecheck.
  - *Branch continued after its PR merged* (2026-07-26) — a squash-merged branch that kept receiving
    commits reads as "5 commits ahead" while 3 of them are already in `main` under another SHA. A
    trial rebase conflicted in 6 files on the first commit; cherry-picking the 2 genuinely-new commits
    onto a fresh branch applied clean. Replaces the thinner *Stale base* entry from 0.7.0.
- **Two pre-PR checklist items**, folded rather than appended: one covering "nothing is trusted on its
  own success report" (mutant check + post-autofix typecheck/lint), one for deferrals claimed as
  pre-existing.

### Changed

- **The force-push invariant now names the harm.** It read as a tooling restriction; the harm is
  rewriting history others may have reviewed or built on, and the force-push is only the mechanism.
  Behaviour is unchanged — force-with-lease still needs explicit sign-off.
- **Eval scenarios carry a measured RED arm.** The four new `task-flow` scenarios were probed in two
  arms (guidance present vs. withheld) across two framings. `autofix-trusted-blindly` reproduces in
  both framings; `regression-test-never-red` and `pre-existing-scope-rebuttal` hold unaided when
  unhurried and fail under deadline; `branch-continued-after-merge` did not reproduce and is kept as
  insurance, with its own query identified as telegraphing the diagnosis. Each scenario records the
  method caveat that probe subagents inherited the host project's instructions, making the control
  stronger than neutral and the measured effects lower bounds.

## [0.7.0] - 2026-07-31

### Changed

- **Breaking.** Renamed the `git-flow` skill, rule and setup command to `task-flow`. The old name is
  the name of Vincent Driessen's branching model, with its `develop` and `release` branches — the one
  thing the rule explicitly forbids. The scope had also outgrown git: the board, epics, worktrees and
  release notes are not git operations. `/cc-tuner:task-flow-setup` migrates a repo on the old name,
  moving `git-flow.local.md` to `task-flow.local.md` so cached board field IDs survive, and removing
  the superseded `git-flow.md`.
- **The rule now carries invariants only.** Nine prohibitions across 52 lines became five: the ones
  whose violation loses work, leaks secrets or breaks history. Everything procedural moved into the
  skill, which loads when needed instead of sitting in every session's context. Dropped from
  always-on: the 48-hour branch-lifetime cap with its rebase-versus-merge decision tree, and the
  tiny-doc-PR policy — the latter survives as a case study in the skill, since it encodes real user
  feedback but is a judgement call rather than an invariant.
- **`/cc-tuner:task-flow-setup` no longer detects a plans root.** With plan lifecycle moved to the
  skill, the template has no `{{PLANS_ROOT}}` token left to substitute, so the rule installs verbatim
  and the "re-run me after migrating docs to `wiki/`" advice is gone with it. The skill resolves the
  root (`wiki/` if present, else `docs/`) when it actually needs it.
- **PR bodies link the CI run instead of pasting its output.** The old rule demanded a checkbox list
  carrying "real output", which is why measured PR bodies run to 4,137 characters on average in one
  repo, with 9 of 15 over 4,000 and a 15,966-character outlier in another. The output is already in
  the CI logs; in the body it buries the part a human has to read.

### Added

- **Epics and sub-issues** in the skill. An epic is an issue whose type is `Epic` — Issue Types are
  org-level and render as a filterable badge, so no title-prefix convention is needed. Decomposition
  uses native sub-issues, which give the parent a real progress bar. Branch and PR attach to the
  sub-issue; the epic closes when its children do.
- **Post-merge cleanup procedure**: sync local `main` with `--ff-only`, remove the merged branch's
  worktree, prune stale registrations, delete merged local branches, prune remote-tracking refs.
  Previously absent entirely, while worktree-per-task is the working mode.
- **Release-notes guidance**: `release-please` versus `.github/release.yml`, and why an off-format
  commit is a commit missing from the notes.
- **Stale-base anti-pattern**: a branch whose work was squash-merged reads as "ahead" while its base
  is behind, and the conflicts surface only at merge time.
- **`tests/run.sh` validates eval-scenario references.** Every scenario's `tests_reference` has to
  name a file that exists, and a `path#anchor` reference has to name a heading that is still there.
  This rename produced two dangling references and nothing failed. Root-level `*.md` files are now
  in the markdown-link check too; previously only `plugins/` and `docs/` were.

## [0.6.0] - 2026-07-19

Two cost/quality levers: cheaper models for mechanical implementation work,
and a hard gate against "fixed" frontend changes that were never actually run.

### Added

- **`smoke-verify` Stop-hook gate** (per-repo opt-in via
  `/cc-tuner:smoke-verify-setup`). A turn with uncommitted changes matching
  the repo's frontend patterns cannot end until the change was exercised for
  real and attested with one line of evidence (`scripts/smoke-verify/mark.sh
  verified|skip`). The attestation binds to branch + worktree-content
  fingerprint — editing again re-arms the gate; staging/committing identical
  content does not. Scope is the uncommitted delta (verify → attest →
  commit). Fail-open on: no config, no matched changes, malformed counter,
  detached HEAD, and after `cap` blocks (default 3) per unchanged delta. Hook
  and attestation writer share one fingerprint lib so they can never
  disagree. New `smoke-verify` skill documents what counts as verification
  evidence (rendering/running — not typecheck/lint). Regression tests:
  `tests/smoke-verify/` (macOS bash 3.2 + Linux). Those suites now run in CI: `tests/run.sh`
  executes every `plugins/cc-tuner/tests/*/test_*.sh` and asserts the manifest invariants a release
  depends on — version agreement across `plugin.json` and both `marketplace.json` fields, a CHANGELOG
  section for the shipped version, existence of every `${CLAUDE_PLUGIN_ROOT}` path, skill bodies under
  500 lines, and resolvable markdown links. `.github/workflows/validate.yml` runs it on ubuntu-latest
  and macos-latest, so the claimed bash 3.2 support is exercised rather than asserted. Each check is
  mutation-verified. Adds the one missing case: a detached HEAD releases the gate, since
  `rev-parse --abbrev-ref` yields the literal `HEAD` and an attestation has no stable branch to scope
  to. Fixes the release blocker where `marketplace.json` still advertised 0.5.1.
- **`/cc-tuner:delegate`** — free-form task in, tiered fan-out: the main
  model decomposes and verifies, sonnet/opus subagents implement per the
  shared tier table `assets/delegate/tiering.md` (mechanical → sonnet,
  standard → opus, architectural/sensitive → main model; unsure → higher).
  Verification contract per unit: full diff read + cheap gate + acceptance
  criteria; one redispatch on failure, then a tier escalation — never a
  third blind retry.

### Changed

- **execute-task step 3 model tiering** — new `model_tiering` config key
  (default `on`): implementation units dispatch on the tier table's models;
  planning, reviews, and acceptance judgment always stay on the main model.

## [0.5.1] - 2026-07-17

### Fixed

- **statusline: honor `retry-after` on HTTP 429 from the usage endpoint.** The
  unofficial oauth/usage endpoint's throttle window extends on repeated hits
  (observed `retry-after` growing 180s → 1827s under the old fixed 5-min TTL
  retries), so the script's own retries could keep the 5h/7d segment hidden
  indefinitely. On 429 the refresh now records the server's `retry-after`
  (clamped 5–60 min, 15 min when the header is absent) and suspends refresh
  attempts for that window; a successful refresh clears it. Everything else
  (graceful degradation, 30-min staleness gate) is unchanged.

## [0.5.0] - 2026-07-16

Git workflow moves into the plugin: one canonical rule instead of 11 hand-copied
`git-flow.md` files across marqa/stokli workspaces (two drifted variants with
contradictory tiny-PR policies).

### Added

- **`git-flow` skill** — on-demand procedures: GitHub Projects recipes
  (create-on-board, field-ID caching, card lifecycle), merge strategies incl.
  stacked PRs, plan lifecycle (`wiki/PLANS/` → `ARCHIVE`, `docs/` fallback),
  anti-pattern case studies with dated incidents.
- **`/cc-tuner:git-flow-setup`** — installs/updates the canonical
  `.claude/rules/git-flow.md` from a versioned template (plans root detected
  per repo layout), keeps repo deltas in an untouched `git-flow.local.md`,
  offers cleanup of the legacy `no-tiny-doc-prs.md`.
- **Eval scenarios** `tests/scenarios/git-flow/` — both REDs are documented
  production incidents (2026-06-05); GREEN probes recorded (flip 2/2 each).

### Changed

- **`/execute-task`** — board integration: intake moves the card to In
  Progress (journaling the prior status for rollback); after a verified
  MERGED result, a `Closes`/`Fixes` link moves the card to Done while a
  partial `Refs` link keeps it In Progress; step 8
  archives a completed plan inside the same PR. New optional config key
  `board` (blank = board steps skipped).

Canonical policy decisions: advisory-only (no enforcement hooks), tiny doc-PRs
are batched (3+) per direct user feedback 2026-06-05, plans live in
`wiki/PLANS/` with `docs/PLANS/` fallback. Design:
`docs/superpowers/specs/2026-07-16-git-flow-design.md`.

## [0.4.0] - 2026-07-01

Tuning of `/execute-task`'s review stage after two more cross-agent review passes.

### Changed

- **`/execute-task` review is now diff-scaled.** Step 5 (`/code-review` at
  `xhigh`) is **skipped for small, non-sensitive diffs** — within the config's
  budget (default ≤ 50 changed lines and ≤ 5 files) and touching none of:
  auth/secrets/crypto, migrations or destructive data ops, public API,
  money/payments/pricing, infra/CI/deploy config, or security-relevant input
  handling. Codex `/review` (always on) covers those, so small diffs keep one
  full review engine instead of two. Any sensitive-surface touch runs `xhigh`
  regardless of size. Tunable via the config's `review_passes`.
- **Step 4 (smoke/acceptance) is explicit about behavior verification** —
  exercise the DoR/DoD acceptance criteria (`[machine]` via chrome-devtools MCP
  for UI flows and the config's `test` scripts for backend, `[eyes]` a human
  hard-stop), running the full smoke rather than just the cheap unit gate. The
  old undefined `verify` token was dropped.

### Added

- **Step 1.5 — Research** between intake and plan: pull current library/API docs
  via Context7 MCP (WebFetch fallback when Context7 isn't configured) and
  web-search unfamiliar territory, skippable when no lookup would change the
  plan. Read-only and autonomous, with an egress caveat (send generic technical
  queries, never proprietary ticket text).

## [0.3.0] - 2026-06-26

### Added

- **`/execute-task`** — a task-lifecycle playbook command (intake → plan →
  implement → review → CI/CD → merge) driven by the main agent, with a
  start-time autonomy level (`brainstorm-only` / `checkpoints` / `supervised`)
  and honest hard-stops (prereq, dirty tree, red gate, human-eye acceptance,
  CD/merge). Five bundled bash scripts (prereq-check, config-init, preflight,
  journal, guard-artifacts) handle the deterministic git/fs work; per-project
  settings live in `.claude/execute-task.md`. Requires the `superpowers` and
  `cc-codex-triage` plugins (prereq-checked at runtime; cc-tuner still installs
  standalone).
- The gate scripts are **fail-closed**: a filesystem or git error never reads as
  a clean tree / created config / empty change set. Runs-dir detection uses git
  pathspecs (not substring matching); the artifact guard is **history-aware**
  (rejects run artifacts hiding in `<target>..HEAD` that a non-squash merge would
  publish); and the run-journal survives re-runs, monorepo subdirs, linked
  worktrees, and unborn/detached HEAD. Hardened across six review passes, each
  gated to APPROVE with regression tests (26 checks on bash 3.2.57).

## [0.2.1] - 2026-06-15

Hardening of the 0.2.0 statusline after a 3-round cross-agent (Codex) review.

### Fixed

- **Git staged/modified counts were always zero** — `--no-optional-locks` was
  passed as a `git diff` option, which git rejects; the env form
  `GIT_OPTIONAL_LOCKS=0` is used now.
- **Stale rate-limit data could show forever** on a permanent fetch failure. A
  `fetched_at` stamp now gates rendering; the 5h/7d segment is dropped once data
  is older than 30 min.
- **Fresh-install fetch failures retried every render** (paying the 5s timeout)
  because there was no cache to touch — a negative cache marker now suppresses
  retries until the TTL.
- **Insecure shared `/tmp` cache** — the cache + lock now live in a private
  per-user dir (`chmod 700`) keyed by uid and a hash of the effective
  `CLAUDE_CONFIG_DIR`, so usage data can't leak across users or accounts.
- **`/cc-tuner:statusline-setup` could report success while failing** — the
  install/remove `settings.json` edits now require valid JSON, guard the backup
  and the `jq`/`mv` steps, use a same-directory temp file for an atomic replace,
  and only claim success after it lands. The remove path validates JSON before
  touching anything.
- **Reset-time parsing** normalizes a trailing `Z` so it works on Python < 3.11.

## [0.2.0] - 2026-06-15

### Added

- **`statusline` skill + `/cc-tuner:statusline-setup` command** — a two-line,
  usage-focused statusline for Claude Code. Line 1: dir, git branch with
  staged/modified/untracked counts, model + reasoning effort, session duration.
  Line 2: 5h/7d rate-limit windows (utilization %, colored bar, local reset
  time) and context-window %. Since plugins can't register a statusline
  themselves, the setup command copies the bundled script to
  `~/.claude/cc-tuner-statusline.sh` and wires `statusLine` into the user's
  `settings.json` (with a backup); `update` / `remove` / `status` supported.
- The statusline script is **cross-platform**: reads the OAuth token from the
  macOS Keychain or `~/.claude/.credentials.json` on Linux/Windows (honoring
  `$CLAUDE_CONFIG_DIR`), and uses portable file-mtime (`stat -f` / `stat -c`).

### Notes

- The 5h/7d figures come from Claude Code's **unofficial** OAuth usage endpoint
  (`api/oauth/usage`); it may change without notice and the segment degrades
  silently if unavailable. The token is read locally and only sent to
  `api.anthropic.com`.

## [0.1.0] - 2026-06-14

Initial release. Centralizes the `claude-md-writer` skill that had drifted across
~10 hand-copied project folders into one doc-verified plugin.

### Added

- **`claude-md-writer` skill** — create, refactor, and audit `CLAUDE.md` /
  `.claude/rules/` memory files for Claude Code. Universal (no project- or
  domain-specific content), Claude Code only.
- `reference.md` companion with the layered-docs example, corrected common
  mistakes, path-scoped-rule behaviour, and the verified source list.

### Fixed (vs the drifted per-project copies)

- **Import recursion depth: 5 → 4** (the documented maximum).
- **Memory hierarchy corrected.** The copies listed `CLAUDE.local.md` as
  "lowest" priority and inserted "rules" as a precedence tier. Now: documented
  load order managed → user → project → local, framed as the docs do — files
  are **concatenated, not overriding**, the more-specific one is read later,
  and conflicts are resolved *arbitrarily* (so the fix is to remove the
  conflict, not to rely on precedence). `.claude/rules/` and subdirectory
  CLAUDE.md are *separate mechanisms*, not precedence tiers.
- **"No code-style/lint rules in memory" removed — it contradicted the docs.**
  The official memory docs list "coding standards" and "code styling
  preferences" as valid CLAUDE.md content and use "use 2-space indentation" as
  the model instruction. The skill now says conventions (incl. code style)
  belong in CLAUDE.md; only what must be *blocked* goes to hooks / settings,
  and you simply shouldn't re-paste an enforceable linter config into prose.
- **Import syntax in the reference fixed** from a literal `@import` to the
  documented `@path/to/file` form (a reader could otherwise emit an invalid
  directive).
- **"user-level path-scoped rules never load" removed** — it's backwards;
  `~/.claude/rules/` rules load for every project (before project rules).
- **"Rules files < 500 lines (official)" removed** — no such number is
  documented; only the CLAUDE.md < 200-line target is official.
- **`paths:` frontmatter scope made explicit** — only `.claude/rules/*.md`
  support it; CLAUDE.md loads by directory hierarchy and never takes `paths`.
- **Dropped find-replace rename artifacts** that a naive port had left in some
  copies (an invalid non-Claude rules path among them); the shipped skill is
  Claude Code only.
- Internal threshold inconsistency (200 / 100 / 300 lines across sections)
  normalized to the single documented target (< 200).

### Verified and kept (doc-backed)

- `claudeMdExcludes` setting, HTML block-comment stripping, `CLAUDE_CODE_NEW_INIT=1`
  interactive `/init`, auto memory (`MEMORY.md`, first 200 lines / 25 KB,
  machine-local, `autoMemoryEnabled`), managed CLAUDE.md paths per platform,
  path-scoped rules triggering on read.
