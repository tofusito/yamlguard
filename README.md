# YamlGuard

Audit and harden `docker-compose.yml` files and Kubernetes manifests in your browser. Nothing is uploaded: there is no server, no tracking and no dependencies.

**[Try it live](https://tofusito.github.io/yamlguard/)**

## What it does

1. Paste, load or drop a Compose file or Kubernetes YAML (multi-document files work).
2. Get a security score from 0 to 100 and a list of findings, each with severity, scope and how to fix it.
3. See an auto-fix diff and download a hardened version of your file.
4. Copy a Markdown report to paste into a pull request or ticket.

## Checks

| Docker Compose | Kubernetes |
| --- | --- |
| Hardcoded secrets in `environment` | Hardcoded secrets in `env` |
| `privileged: true` | Privileged containers |
| Docker socket mounted into a container | `hostNetwork`, `hostPID`, `hostIPC` |
| Host network or PID namespace | `allowPrivilegeEscalation` not `false` |
| Database and admin ports published on all interfaces | Linux capabilities not dropped |
| `latest` or untagged images | Writable root filesystem |
| No restart policy | `latest` or untagged images |
| No `no-new-privileges` / `cap_drop` | Missing CPU/memory requests or limits |
| No CPU/memory limits | Missing liveness or readiness probes |
| Writable root filesystem | |
| No healthcheck | Running as root or `runAsNonRoot` not enforced |
| No non-root `user` | |

Auto-fix adds hardening such as `no-new-privileges`, dropped capabilities, non-root settings and resource limits, and moves hardcoded secrets out of the file (Kubernetes values become a `secretKeyRef`, so you create the Secret). It does not change your images. Review the diff before you use the hardened file: some fixes, like a read-only root filesystem, may need extra writable volumes.

## Run it yourself

Clone the repo and open `index.html` in a browser. No build step.

The audit logic lives in `auditor.js` and also works in Node:

```js
const { auditManifest } = require('./auditor.js');
const result = auditManifest(require('fs').readFileSync('docker-compose.yml', 'utf8'));
console.log(result.score, result.findings.map((f) => f.id));
```

## Limits

- It reads common YAML, not every corner of the spec (anchors and complex multi-line values may be skipped).
- It is a quick first pass, not a replacement for a full scanner or a security review.

## License

MIT
