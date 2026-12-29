# Owner payout setup validation

The owner fields accept a Lightning address such as `you@wallet.example`, not a raw LNURL string. The backend owns address validation and persistence.

The admin accepts owner setup only after an explicit successful save and a fresh `auth_status` reporting `owner_lightning_set: true`. First-run setup also requires an explicit success, cleared provisional state, and a fresh owner fact. Unsupported/unknown owner facts do not trap existing owners on an unsupported setter. They are not represented as a confirmed unset destination.

The rpcd first-run path validates credential inputs, saves and verifies the owner destination, then uses the existing verified password/WiFi write path. A refused, empty or stale owner result changes no credentials. Pre-auth `auth_status` emits only the boolean owner fact; missing backend support omits the field. The authenticated setter remains absent from the pre-auth ACL.

## Offline checks

```sh
npm ci
npm test
npm run build
npm run test:admin
TMPDIR=/var/tmp/build/c08rad0r/opencode sh packaging/tests/test-rpcd-tollgate-credential-guard.sh
TMPDIR=/var/tmp/build/c08rad0r/opencode python3 packaging/tests/test-rpcd-owner-setup.py
```

The shell and Python rpcd harnesses execute the shipped plugin against sandboxed commands. They verify CLI argument/result handling, not the backend's actual Cobra command registration. Backend integration must exercise the real `tollgate --json config set-owner-lightning ADDRESS` executable and `config get` response; a stub cannot prove CLI support.

## Remaining acceptance

- Deployed-router acceptance belongs to the backend and physical-router automation lanes against the final pinned portal revision. Verify backend command registration, disk state, public API privacy, admin save/reload, and guest warning behavior there.
- Human/router validation is still required. Offline mocks do not prove that the management-only pre-auth endpoint is unreachable from guest/WAN networks, nor physical ownership during the provisional setup window. First-run claiming remains intentionally unauthenticated while the admin marker stands; production safety relies on the existing management-network boundary.
- `tests/unit/renew-after-expiry.test.jsx` has five baseline failures (`/usage` called twice where once is expected), reproduced at original PR112 commit `ab34ff9` before these fixes. This unrelated renewal issue is not repaired here.
- Dependency installation reports existing audit advisories and an engine mismatch in this environment (Node 22.22.1/npm 9.2.0 versus declared 22.17.0/10.9.2). No dependency upgrade is bundled with this owner-setup fix.
