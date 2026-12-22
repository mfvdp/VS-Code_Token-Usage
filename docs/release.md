<!--
SPDX-FileCopyrightText: 2026 Frederik Marx
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Releasing

Part of the [Token Pace documentation](../README.md#documentation).

One tag push publishes everywhere: a GitHub release with the `.vsix` attached, the Visual
Studio Marketplace and Open VSX. This page is the recipe and the account upkeep around it —
the two things that fail silently are an expired token and a store page that nobody
re-published.

## The recipe

Everything below happens on `roadmap-1.0`, and nothing is pushed before Frederik says so.

1. **Gates green.** `npx tsc --noEmit -p .`, `node build.mjs`,
   `CI=true TZ=UTC LANG=en_US.UTF-8 HOME=$(mktemp -d) npm test`, `node scripts/check-privacy.mjs`, and the
   extension-host smoke test on a display, `DISPLAY=:0 npm run test:e2e` — ten checks, ending in *10/10 checks
   passed* (the [development page](development.md) says what each one proves).
2. **CHANGELOG.** A new section at the top, written for a reader of the store page, not for a
   reader of the diff.
3. **Version.** `npm version <x.y.z> --no-git-tag-version` — the tag comes from git, not from
   npm, so the working tree stays the single place the number is decided.
4. **Package and try it.** On Node 22 or later — `@vscode/vsce` 4 needs it (2.1.2). `npm run package` builds, runs the privacy check and writes
   `token-pace-<x.y.z>.vsix`; install it into the isolated profile *and* the real one
   (`code --install-extension token-pace-<x.y.z>.vsix`, then *Restart Extensions*) and look at
   the result in a real window before any of it leaves the machine.
5. **Commit and push** the release commit to `roadmap-1.0` and `main`.
6. **Tag.** `git tag v<x.y.z> && git push origin v<x.y.z>`. The tag push is what triggers
   `.github/workflows/release.yml`; a push of the branch alone publishes nothing.
7. **Watch the run.** Since 2.1.4 it first runs the whole CI on Ubuntu, macOS and Windows; one red platform and
   nothing is published. Then the workflow type-checks, builds, tests, runs the privacy check,
   packages, creates the GitHub release, then publishes to the Marketplace and to Open VSX. It runs the Node patch line
   `release.yml` pins (22.23.x since 2.1.3); a new line goes into `ci.yml` and `release.yml` together, after the suite
   ran green on it — the date tests depend on the runtime's CLDR.
   The Marketplace step authenticates with **Trusted Publishing** (since 2.1.3): the job may request an
   OpenID Connect token from GitHub (`id-token: write`), and `vsce publish --oidc` exchanges it for a
   Marketplace credential that lives fifteen minutes — no secret is involved, nothing expires. The Open
   VSX step runs only `if: env.HAS_OVSX_PAT == 'true'` — a flag the job sets from whether the secret is
   configured; the token itself reaches that one step only —, so a missing secret **skips** the step
   instead of failing the job — a green run is not by itself proof that anything was
   published. Read the step list. The two store steps run independently of each other (`!cancelled()`
   in front of the condition, since 2.1.3): a failed Marketplace publish does not skip Open VSX, and the
   job still ends red. Each step first asks its store whether it already has the version and publishes
   only when it does not, so a re-run of a failed job publishes exactly what is still missing.
8. **Confirm on both stores.** Open VSX usually shows the new version after a few minutes,
   the Marketplace after roughly ten. Without a login:
   `https://open-vsx.org/api/frederik/token-pace` returns the published version as JSON, and
   the Marketplace answers a `POST` to
   `https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery` with filter
   type 7 for `frederik.token-pace` and flags 1.

**The store overview is the packaged `README.md`.** It is only ever updated by publishing a
new version — editing the file on GitHub changes nothing on either store page. That is why a
docs-only release (1.2.3 was one) is a normal release with a version bump, a CHANGELOG entry
and a tag.

Relative links in the README are rewritten by `vsce` against the repository URL, so every
`docs/*.md` and `media/*.png` link on the store page resolves against
`https://github.com/mfvdp/VS-Code_Token-Usage` — and only if that file exists **on the default
branch**. A picture or a docs page added in a release commit that has not reached `main` is a
404 on the store page.

## Store credentials

| Store | How the workflow authenticates | Where it is set up |
|---|---|---|
| Visual Studio Marketplace | **Trusted Publishing** — no secret. The job's OpenID Connect token (`permissions: id-token: write`) is exchanged by `vsce publish --oidc` for a short-lived Marketplace credential | A *Trusted Publishing* policy on the publisher's [manage page](https://marketplace.visualstudio.com/manage): *Trusted Publishing → Create* with the repository owner `mfvdp`, the repository `VS-Code_Token-Usage`, the workflow file `release.yml` and no environment. The policy names the workflow **file**: a renamed workflow, a moved repository or a new publisher needs a new policy |
| Open VSX | The secret `OVSX_PAT` in the repository's *Settings → Secrets and variables → Actions* | An access token created in the Open VSX user settings of the account that owns the namespace |

Until 2.1.3 the Marketplace step used an Azure DevOps personal access token in a secret named `VSCE_PAT`.
Such tokens expire — a year at most, and the page offers much shorter defaults; the 2.1.3 release met one
that had run out after the 90-day default, `vsce` failed with *Access Denied: The Personal Access Token
used has expired*, and Microsoft retires that kind of token altogether on 27 January 2027. That secret
is retired: delete it from the repository settings, and the token in Azure DevOps with it. Anything about
the remaining token — its account, its dates — is deliberately **not** written here: this is a public
repository and nothing about a token belongs in it.

`ovsx` and `@vscode/vsce` are devDependencies, locked in `package-lock.json` (since 2.1.3): the workflow's
`npx` calls run the copies `npm ci` installed and resolve no package tree of their own while a token is
in the environment. The `ovsx@…` in `release.yml` names the exact version in `package.json`; the two
move together, and a test holds them to it.

`ovsx publish` needs the **namespace to exist**; `release.yml` has no create-namespace step.
The namespace `frederik` was created by hand once (Open VSX → *Namespaces* → create, with the
account that holds `OVSX_PAT`). A brand-new namespace, or a publisher name change, has to be
created again by hand before the first publish under it.

## Publisher verification on the Marketplace

The publisher `frederik` is **not verified** yet, so the store page shows the name without a
verified badge. Verification is a domain check, not a company check:

1. Open the publisher's [manage page](https://marketplace.visualstudio.com/manage) and sign in
   with the account that owns the publisher.
2. Choose *Verify* beside the publisher name and enter the domain to verify: **`pdvfm.de`**.
3. The page hands out a **TXT record**. Add it to the DNS zone of `pdvfm.de` at the name the
   page states (`_vsmarketplace` or the apex, whichever it asks for) with the value it shows,
   verbatim and unquoted.
4. Wait for the record to propagate — minutes with a low TTL, up to a day with a long one —
   then press *Verify* again on the same page.
5. The badge appears on the store page once the check passes. The record has to stay in the
   zone: the Marketplace re-checks it, and removing it removes the badge.

The domain must match the `publisher` account, not the extension: nothing in `package.json`
changes, and no re-publish is needed for the badge to appear.

## When something goes wrong

* **The Open VSX step was skipped.** `OVSX_PAT` is missing or empty. Add it and re-run the
  failed job from the GitHub UI (or `gh run rerun <run id> --failed`) — the same tag, the same `.vsix`;
  a store that already has the version is left alone, the other one gets it.
* **The Marketplace step failed on authentication.** The Trusted Publishing policy does not match this
  run — the repository owner, the repository name or the workflow file name changed, the policy was
  deleted, or the job lost `id-token: write`. Fix the policy on the publisher's manage page (a fresh one
  takes effect at once for a public repository) and re-run the failed job. `vsce` does not fall back to
  a token when the exchange fails.
* **Open VSX rejects the namespace.** The namespace does not exist yet, or `OVSX_PAT` belongs
  to an account without access to it. Create it, then re-run.
* **The store page still shows the old text.** Nothing published, or the version was not
  bumped — the stores refuse a second upload of a version they already have.
* **A picture or a docs link 404s on the store page.** The file is not on the default branch.
  Push it to `main` and republish.
