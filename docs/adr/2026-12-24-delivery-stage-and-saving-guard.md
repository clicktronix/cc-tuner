# Delivery is its own stage, and the guard saves instead of guessing

**Date:** 2026-12-24
**Status:** accepted

Two parts of [the native-first lifecycle](2026-08-13-native-first-lifecycle.md) no longer describe the plugin.

**Delivery.** `/run` owned everything up to the merge, so a pull request it did not open, or one resumed in a new
session, had no procedure. The `delivery` skill now owns the reviews, their fixes, CI, the merge and the reconcile, for
any pull request. `/run` invokes it for a verified candidate. `merge.sh` remains the one checked path on GitHub.

**The guard.** The hooks module (`hooks/register.ts`, `hooks/peers.ts`) reads Bash commands before they run. Git does
not record who changed a file, so the guard does not infer it. Before a command that discards uncommitted files, it
saves them under `refs/cc-tuner/saved/` and lets the command run. It stops only for what cannot be saved and for steps
that would disturb another live session.

**Consequences.** Reading a command as text stays a heuristic: the guard prevents accidents and is no security
boundary, and its known limits are listed in the plugin README. Saved files take disk space until their refs expire.
