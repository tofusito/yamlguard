// YamlGuard Core — 100% offline Docker Compose & Kubernetes YAML Auditor + Auto-Hardener
// Zero external dependencies. Runs entirely in the browser.

(function (global) {
  'use strict';

  const SECRET_KEY_RE = /(pass(word|wd)?|secret|token|api[_-]?key|private[_-]?key|jwt|auth[_-]?key|client[_-]?secret|db[_-]?pass|access[_-]?key|webhook[_-]?secret)/i;
  const SENSITIVE_PORTS = new Set([3306, 5432, 6379, 27017, 9200, 9300, 2375, 2376, 5984, 11211, 1433, 1521, 9090, 9000, 2379]);

  // --- Lightweight indentation-based YAML parser (supports multi-doc, lists, maps, inline lists) ---
  function stripInlineComment(str) {
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle && str[i - 1] !== '\\') inDouble = !inDouble;
      else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(str[i - 1]))) {
        return str.slice(0, i).trimEnd();
      }
    }
    return str.trimEnd();
  }

  function parseScalar(raw) {
    const s = raw.trim();
    if (s === '' || s === 'null' || s === '~') return null;
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      return s.slice(1, -1);
    }
    if (s.startsWith('[') && s.endsWith(']')) {
      const inner = s.slice(1, -1).trim();
      if (!inner) return [];
      return inner.split(',').map((part) => parseScalar(part));
    }
    if (s.startsWith('{') && s.endsWith('}')) {
      const inner = s.slice(1, -1).trim();
      if (!inner) return {};
      const out = {};
      inner.split(',').forEach((pair) => {
        const idx = pair.indexOf(':');
        if (idx > 0) {
          out[pair.slice(0, idx).trim()] = parseScalar(pair.slice(idx + 1));
        }
      });
      return out;
    }
    return s;
  }

  function splitKeyVal(text) {
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle && text[i - 1] !== '\\') inDouble = !inDouble;
      else if (ch === ':' && !inSingle && !inDouble) {
        if (i + 1 === text.length || /\s/.test(text[i + 1])) {
          return [text.slice(0, i).trim().replace(/^["']|["']$/g, ''), text.slice(i + 1).trim()];
        }
      }
    }
    return null;
  }

  function parseSingleDoc(lines) {
    const tokens = [];
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const cleaned = stripInlineComment(raw);
      if (!cleaned.trim() || cleaned.trim() === '...') continue;
      const indent = cleaned.match(/^ */)[0].length;
      tokens.push({ indent, text: cleaned.trim(), line: i + 1 });
    }
    if (!tokens.length) return null;

    let pos = 0;

    function parseBlock(minIndent) {
      if (pos >= tokens.length || tokens[pos].indent < minIndent) return null;
      const isSeq = tokens[pos].text.startsWith('- ') || tokens[pos].text === '-';
      return isSeq ? parseSeq(tokens[pos].indent) : parseMap(tokens[pos].indent);
    }

    function parseSeq(seqIndent) {
      const arr = [];
      while (pos < tokens.length && tokens[pos].indent === seqIndent) {
        const t = tokens[pos];
        if (!(t.text.startsWith('- ') || t.text === '-')) break;
        const rest = t.text === '-' ? '' : t.text.slice(2).trim();
        pos++;
        if (!rest) {
          if (pos < tokens.length && tokens[pos].indent > seqIndent) {
            arr.push(parseBlock(tokens[pos].indent));
          } else {
            arr.push(null);
          }
        } else {
          const kv = splitKeyVal(rest);
          if (kv) {
            const obj = {};
            const itemIndent = seqIndent + 2;
            const [k, v] = kv;
            if (v === '' || v === '|' || v === '>') {
              if (v === '|' || v === '>') {
                obj[k] = collectMultiline(itemIndent);
              } else if (pos < tokens.length && tokens[pos].indent > itemIndent) {
                obj[k] = parseBlock(tokens[pos].indent);
              } else {
                obj[k] = null;
              }
            } else {
              obj[k] = parseScalar(v);
            }
            while (pos < tokens.length && tokens[pos].indent >= itemIndent) {
              if (tokens[pos].indent === itemIndent && !(tokens[pos].text.startsWith('- ') || tokens[pos].text === '-')) {
                const kv2 = splitKeyVal(tokens[pos].text);
                if (!kv2) { pos++; continue; }
                const [k2, v2] = kv2;
                pos++;
                if (v2 === '|' || v2 === '>') {
                  obj[k2] = collectMultiline(itemIndent);
                } else if (v2 === '') {
                  if (pos < tokens.length && tokens[pos].indent > itemIndent) {
                    obj[k2] = parseBlock(tokens[pos].indent);
                  } else {
                    obj[k2] = null;
                  }
                } else {
                  obj[k2] = parseScalar(v2);
                }
              } else {
                break;
              }
            }
            arr.push(obj);
          } else {
            arr.push(parseScalar(rest));
          }
        }
      }
      return arr;
    }

    function collectMultiline(parentIndent) {
      const parts = [];
      while (pos < tokens.length && tokens[pos].indent > parentIndent) {
        parts.push(tokens[pos].text);
        pos++;
      }
      return parts.join('\n');
    }

    function parseMap(mapIndent) {
      const obj = {};
      while (pos < tokens.length && tokens[pos].indent === mapIndent) {
        const t = tokens[pos];
        if (t.text.startsWith('- ') || t.text === '-') break;
        const kv = splitKeyVal(t.text);
        if (!kv) { pos++; continue; }
        const [k, v] = kv;
        pos++;
        if (v === '|' || v === '>') {
          obj[k] = collectMultiline(mapIndent);
        } else if (v === '') {
          if (pos < tokens.length && tokens[pos].indent > mapIndent) {
            obj[k] = parseBlock(tokens[pos].indent);
          } else if (pos < tokens.length && tokens[pos].indent === mapIndent && (tokens[pos].text.startsWith('- ') || tokens[pos].text === '-')) {
            // Sequence aligned at same indent as parent key (valid YAML!)
            obj[k] = parseSeq(mapIndent);
          } else {
            obj[k] = null;
          }
        } else {
          obj[k] = parseScalar(v);
        }
      }
      return obj;
    }

    return parseBlock(tokens[0].indent);
  }

  function parseYAML(text) {
    const rawLines = text.replace(/\r\n/g, '\n').split('\n');
    const docs = [];
    let current = [];
    let docStartLine = 1;

    for (let i = 0; i < rawLines.length; i++) {
      if (/^---\s*(#.*)?$/.test(rawLines[i])) {
        if (current.some((l) => stripInlineComment(l).trim() !== '')) {
          docs.push({ data: parseSingleDoc(current), startLine: docStartLine, raw: current.join('\n') });
        }
        current = [];
        docStartLine = i + 2;
      } else {
        current.push(rawLines[i]);
      }
    }
    if (current.some((l) => stripInlineComment(l).trim() !== '')) {
      docs.push({ data: parseSingleDoc(current), startLine: docStartLine, raw: current.join('\n') });
    }
    return docs.filter((d) => d.data && typeof d.data === 'object');
  }

  function isLiteralSecret(val) {
    if (val === null || val === undefined) return false;
    const s = String(val).trim();
    if (!s) return false;
    if (/^\$\{.+\}$/.test(s) || /^\$[A-Z0-9_]+$/.test(s)) return false;
    if (/^(true|false|0|1|none|null|changeme_via_env)$/i.test(s)) return false;
    return true;
  }

  function parseComposePort(entry) {
    const s = typeof entry === 'string' || typeof entry === 'number'
      ? String(entry).trim()
      : (entry && entry.published ? `${entry.host_ip ? entry.host_ip + ':' : ''}${entry.published}:${entry.target || ''}` : '');
    if (!s) return null;
    const clean = s.split('/')[0];
    const parts = clean.split(':');
    if (parts.length === 1) {
      return { hostIp: '0.0.0.0', hostPort: Number(parts[0]), raw: s };
    }
    if (parts.length === 2) {
      return { hostIp: '0.0.0.0', hostPort: Number(parts[0]), containerPort: Number(parts[1]), raw: s };
    }
    if (parts.length >= 3) {
      const hostIp = parts.slice(0, parts.length - 2).join(':');
      return { hostIp, hostPort: Number(parts[parts.length - 2]), containerPort: Number(parts[parts.length - 1]), raw: s };
    }
    return null;
  }

  function hasMutableTag(image) {
    if (!image || typeof image !== 'string') return false;
    if (image.includes('@sha256:')) return false;
    const lastSegment = image.split('/').pop();
    if (!lastSegment.includes(':')) return true;
    const tag = lastSegment.split(':').pop().toLowerCase();
    return tag === 'latest' || tag === 'edge' || tag === 'dev' || tag === 'main' || tag === 'master';
  }

  function detectType(docs) {
    let hasCompose = false;
    let hasK8s = false;
    for (const d of docs) {
      if (d.data.services && typeof d.data.services === 'object') hasCompose = true;
      if (d.data.apiVersion && d.data.kind) hasK8s = true;
    }
    if (hasCompose && hasK8s) return 'mixed';
    if (hasCompose) return 'compose';
    if (hasK8s) return 'kubernetes';
    return 'unknown';
  }

  // --- Audit Rules ---
  function auditCompose(doc) {
    const findings = [];
    const services = doc.data.services || {};
    const names = Object.keys(services);

    for (const name of names) {
      const svc = services[name];
      if (!svc || typeof svc !== 'object') continue;
      const scope = `service:${name}`;

      // DC001: Hardcoded secrets in environment
      if (svc.environment) {
        const pairs = Array.isArray(svc.environment)
          ? svc.environment.map((e) => {
              const str = String(e);
              const idx = str.indexOf('=');
              return idx > 0 ? [str.slice(0, idx).trim(), str.slice(idx + 1).trim()] : [str.trim(), ''];
            })
          : Object.entries(svc.environment);

        for (const [k, v] of pairs) {
          if (SECRET_KEY_RE.test(k) && isLiteralSecret(v)) {
            findings.push({
              id: 'DC001',
              severity: 'critical',
              scope,
              title: `Hardcoded secret in environment (${k})`,
              detail: `Literal value assigned to ${k}. Committing this file leaks credentials.`,
              fix: `Replace with \${${k}} from a gitignored .env file or Docker secrets.`,
              autoFixable: true
            });
          }
        }
      }

      // DC002: privileged: true
      if (svc.privileged === true) {
        findings.push({
          id: 'DC002',
          severity: 'critical',
          scope,
          title: 'Container runs in privileged mode',
          detail: 'privileged: true grants nearly full root capabilities on the host kernel.',
          fix: 'Remove privileged: true and grant only specific Linux capabilities via cap_add if needed.',
          autoFixable: true
        });
      }

      // DC003: Docker socket mount
      if (Array.isArray(svc.volumes)) {
        for (const vol of svc.volumes) {
          const vStr = typeof vol === 'string' ? vol : (vol && vol.source ? String(vol.source) : '');
          if (vStr.includes('/var/run/docker.sock')) {
            const isRo = vStr.endsWith(':ro') || (typeof vol === 'object' && vol.read_only === true);
            findings.push({
              id: 'DC003',
              severity: isRo ? 'high' : 'critical',
              scope,
              title: isRo ? 'Docker socket mounted read-only' : 'Writable Docker socket mounted',
              detail: 'Access to /var/run/docker.sock allows spawning privileged containers and taking over the host.',
              fix: 'Route API access through a scoped socket-proxy (e.g., tecnativa/docker-socket-proxy) instead of mounting docker.sock directly.',
              autoFixable: false
            });
          }
        }
      }

      // DC004: host network / pid
      if (svc.network_mode === 'host' || svc.pid === 'host') {
        findings.push({
          id: 'DC004',
          severity: 'high',
          scope,
          title: `Host namespace shared (${svc.network_mode === 'host' ? 'network_mode: host' : 'pid: host'})`,
          detail: 'Sharing host network or PID namespace weakens container isolation and exposes host services.',
          fix: 'Use a dedicated user-defined bridge network and publish only required ports.',
          autoFixable: false
        });
      }

      // DC005: Sensitive ports bound to 0.0.0.0
      if (Array.isArray(svc.ports)) {
        for (const p of svc.ports) {
          const parsed = parseComposePort(p);
          if (!parsed) continue;
          const isAllIfaces = parsed.hostIp === '0.0.0.0' || parsed.hostIp === '::';
          const portNum = parsed.containerPort || parsed.hostPort;
          if (isAllIfaces && SENSITIVE_PORTS.has(portNum)) {
            findings.push({
              id: 'DC005',
              severity: 'high',
              scope,
              title: `Sensitive port ${portNum} exposed on all interfaces (${parsed.raw})`,
              detail: 'Docker bypasses UFW by default. Binding database or admin ports to 0.0.0.0 exposes them to the LAN/internet.',
              fix: `Bind to localhost only (127.0.0.1:${parsed.raw}) or remove host port mapping and use an internal Docker network.`,
              autoFixable: true
            });
          }
        }
      }

      // DC006: Mutable image tag
      if (svc.image && hasMutableTag(svc.image)) {
        findings.push({
          id: 'DC006',
          severity: 'medium',
          scope,
          title: `Mutable image tag (${svc.image})`,
          detail: 'Floating tags like :latest or untagged images can silently pull breaking or compromised builds.',
          fix: 'Pin to an explicit version tag (e.g., :16.4-alpine) or immutable @sha256 digest.',
          autoFixable: false
        });
      }

      // DC007: Missing restart policy
      const hasRestart = Boolean(svc.restart || (svc.deploy && svc.deploy.restart_policy));
      if (!hasRestart) {
        findings.push({
          id: 'DC007',
          severity: 'medium',
          scope,
          title: 'Missing restart policy',
          detail: 'Container will stay stopped after a crash or host reboot.',
          fix: 'Add restart: unless-stopped (or deploy.restart_policy in Swarm).',
          autoFixable: true
        });
      }

      // DC008: Missing no-new-privileges or cap_drop ALL
      const secOpts = Array.isArray(svc.security_opt) ? svc.security_opt.map(String) : [];
      const hasNoNewPriv = secOpts.some((o) => o.includes('no-new-privileges:true'));
      const capDrop = Array.isArray(svc.cap_drop) ? svc.cap_drop.map((c) => String(c).toUpperCase()) : [];
      if (!hasNoNewPriv || !capDrop.includes('ALL')) {
        findings.push({
          id: 'DC008',
          severity: 'medium',
          scope,
          title: 'Missing Linux privilege hardening',
          detail: 'Container retains default Linux capabilities and allows setuid privilege escalation.',
          fix: 'Add security_opt: ["no-new-privileges:true"] and cap_drop: ["ALL"] (re-add minimal cap_add if needed).',
          autoFixable: true
        });
      }

      // DC009: Missing resource limits
      const hasLimits = Boolean(
        svc.mem_limit ||
        svc.cpus ||
        (svc.deploy && svc.deploy.resources && svc.deploy.resources.limits)
      );
      if (!hasLimits) {
        findings.push({
          id: 'DC009',
          severity: 'medium',
          scope,
          title: 'No CPU/memory resource limits',
          detail: 'A memory leak or runaway process in this service can trigger OOM kills across the host.',
          fix: 'Define deploy.resources.limits (memory and cpus).',
          autoFixable: true
        });
      }

      // DC010: Missing read_only
      if (svc.read_only !== true) {
        findings.push({
          id: 'DC010',
          severity: 'low',
          scope,
          title: 'Root filesystem is writable',
          detail: 'Writable container filesystems make persistence easier if an attacker exploits the app.',
          fix: 'Consider setting read_only: true and mounting writable paths via tmpfs or named volumes.',
          autoFixable: false
        });
      }

      // DC011: Missing healthcheck
      if (!svc.healthcheck) {
        findings.push({
          id: 'DC011',
          severity: 'low',
          scope,
          title: 'Missing healthcheck',
          detail: 'Docker cannot verify if the process inside is healthy or handle depends_on: service_healthy.',
          fix: 'Add a lightweight healthcheck command tailored to the service.',
          autoFixable: false
        });
      }

      // DC012: Missing non-root user
      if (!svc.user) {
        findings.push({
          id: 'DC012',
          severity: 'low',
          scope,
          title: 'No explicit non-root user set',
          detail: 'Unless the image defines USER, processes default to UID 0 (root) inside the container.',
          fix: 'Verify image USER or set user: "1000:1000" when compatible with mounted volumes.',
          autoFixable: false
        });
      }
    }

    return findings;
  }

  function extractPodSpec(docData) {
    const kind = docData.kind;
    if (kind === 'Pod') return docData.spec || null;
    if (['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job'].includes(kind)) {
      return docData.spec && docData.spec.template && docData.spec.template.spec ? docData.spec.template.spec : null;
    }
    if (kind === 'CronJob') {
      return docData.spec && docData.spec.jobTemplate && docData.spec.jobTemplate.spec && docData.spec.jobTemplate.spec.template
        ? docData.spec.jobTemplate.spec.template.spec
        : null;
    }
    return null;
  }

  function auditKubernetes(doc) {
    const findings = [];
    const data = doc.data;
    const kind = data.kind || 'Resource';
    const metaName = (data.metadata && data.metadata.name) || 'unnamed';
    const podSpec = extractPodSpec(data);
    if (!podSpec) return findings;

    const podScope = `${kind}/${metaName}`;

    // K8S003: hostNetwork / hostPID / hostIPC
    for (const flag of ['hostNetwork', 'hostPID', 'hostIPC']) {
      if (podSpec[flag] === true) {
        findings.push({
          id: 'K8S003',
          severity: 'critical',
          scope: podScope,
          title: `${flag}: true enabled on Pod`,
          detail: `Exposes the node's ${flag.replace('host', '').toLowerCase()} namespace directly to the pod.`,
          fix: `Set ${flag}: false unless running a cluster CNI/node agent.`,
          autoFixable: true
        });
      }
    }

    const podSec = podSpec.securityContext || {};
    const containers = []
      .concat(Array.isArray(podSpec.containers) ? podSpec.containers : [])
      .concat(Array.isArray(podSpec.initContainers) ? podSpec.initContainers : []);

    for (const c of containers) {
      if (!c || typeof c !== 'object') continue;
      const cName = c.name || 'container';
      const scope = `${podScope} -> ${cName}`;
      const sc = c.securityContext || {};

      // K8S001: Hardcoded secrets in env
      if (Array.isArray(c.env)) {
        for (const e of c.env) {
          if (e && e.name && SECRET_KEY_RE.test(e.name) && isLiteralSecret(e.value)) {
            findings.push({
              id: 'K8S001',
              severity: 'critical',
              scope,
              title: `Hardcoded secret in env (${e.name})`,
              detail: `Plaintext secret in manifest for ${e.name}.`,
              fix: 'Reference a Kubernetes Secret via valueFrom.secretKeyRef (or External Secrets Operator).',
              autoFixable: true
            });
          }
        }
      }

      // K8S002: privileged: true
      if (sc.privileged === true) {
        findings.push({
          id: 'K8S002',
          severity: 'critical',
          scope,
          title: 'Privileged container enabled',
          detail: 'securityContext.privileged: true bypasses almost all container isolation.',
          fix: 'Set securityContext.privileged: false.',
          autoFixable: true
        });
      }

      // K8S004: allowPrivilegeEscalation
      if (sc.allowPrivilegeEscalation !== false) {
        findings.push({
          id: 'K8S004',
          severity: 'high',
          scope,
          title: 'allowPrivilegeEscalation is not false',
          detail: 'Child processes can gain more privileges than their parent process.',
          fix: 'Set securityContext.allowPrivilegeEscalation: false.',
          autoFixable: true
        });
      }

      // K8S005: runAsNonRoot
      const nonRoot = sc.runAsNonRoot === true || podSec.runAsNonRoot === true;
      const explicitRoot = sc.runAsUser === 0 || podSec.runAsUser === 0;
      if (!nonRoot || explicitRoot) {
        findings.push({
          id: 'K8S005',
          severity: 'high',
          scope,
          title: explicitRoot ? 'Container explicitly runs as UID 0 (root)' : 'runAsNonRoot is not enforced',
          detail: 'Running workloads as root increases blast radius on container breakout.',
          fix: 'Set securityContext.runAsNonRoot: true and a non-zero runAsUser (e.g., 10001).',
          autoFixable: true
        });
      }

      // K8S006: capabilities.drop ALL
      const drops = sc.capabilities && Array.isArray(sc.capabilities.drop)
        ? sc.capabilities.drop.map((d) => String(d).toUpperCase())
        : [];
      if (!drops.includes('ALL')) {
        findings.push({
          id: 'K8S006',
          severity: 'medium',
          scope,
          title: 'Linux capabilities not dropped',
          detail: 'Default kernel capabilities remain available inside the container.',
          fix: 'Add securityContext.capabilities.drop: ["ALL"].',
          autoFixable: true
        });
      }

      // K8S007: readOnlyRootFilesystem
      if (sc.readOnlyRootFilesystem !== true) {
        findings.push({
          id: 'K8S007',
          severity: 'medium',
          scope,
          title: 'readOnlyRootFilesystem is not true',
          detail: 'Processes can modify binaries or drop payloads on the container root filesystem.',
          fix: 'Set securityContext.readOnlyRootFilesystem: true and mount emptyDir for /tmp or cache paths.',
          autoFixable: true
        });
      }

      // K8S008: Mutable image tag
      if (c.image && hasMutableTag(c.image)) {
        findings.push({
          id: 'K8S008',
          severity: 'medium',
          scope,
          title: `Mutable image tag (${c.image})`,
          detail: 'Unpinned tags can cause inconsistent pods across nodes or unexpected upgrades.',
          fix: 'Pin to an immutable semantic version tag or @sha256 digest.',
          autoFixable: false
        });
      }

      // K8S009: Missing resources requests/limits
      const res = c.resources || {};
      const hasReq = res.requests && (res.requests.cpu || res.requests.memory);
      const hasLim = res.limits && (res.limits.cpu || res.limits.memory);
      if (!hasReq || !hasLim) {
        findings.push({
          id: 'K8S009',
          severity: 'medium',
          scope,
          title: 'Missing CPU/memory requests or limits',
          detail: 'Without requests and limits, the scheduler cannot place pods reliably and noisy neighbors can starve nodes.',
          fix: 'Set both resources.requests and resources.limits (cpu + memory).',
          autoFixable: true
        });
      }

      // K8S010: Probes (skip initContainers)
      const isInit = Array.isArray(podSpec.initContainers) && podSpec.initContainers.includes(c);
      if (!isInit && (!c.livenessProbe || !c.readinessProbe)) {
        findings.push({
          id: 'K8S010',
          severity: 'low',
          scope,
          title: 'Missing livenessProbe or readinessProbe',
          detail: 'Kubernetes may route traffic to unready pods or fail to restart deadlocked containers.',
          fix: 'Define both readinessProbe and livenessProbe.',
          autoFixable: false
        });
      }
    }

    return findings;
  }

  function calculateScore(findings) {
    const weights = { critical: 25, high: 15, medium: 7, low: 3 };
    let penalty = 0;
    for (const f of findings) penalty += weights[f.severity] || 0;
    return Math.max(0, 100 - penalty);
  }

  // --- Auto-Hardener (non-destructive, structure-preserving text patcher) ---
  function hardenComposeText(rawText) {
    const lines = rawText.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let inServices = false;
    let servicesIndent = 0;
    let currentSvcIndent = null;
    let svcBuffer = [];
    let currentSvcName = null;

    function flushService() {
      if (!svcBuffer.length) return;
      const bodyIndent = ' '.repeat(currentSvcIndent + 2);
      const joined = svcBuffer.join('\n');

      // 1. Patch line-by-line issues inside service
      const patched = svcBuffer.map((line) => {
        // Remove privileged: true
        if (/^\s+privileged\s*:\s*true\b/.test(line)) {
          return line.replace(/true/, 'false # hardened by YamlGuard');
        }
        // Redact hardcoded secrets in environment (- KEY=val or KEY: val)
        const listEnv = line.match(/^(\s*-\s*)([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
        if (listEnv && SECRET_KEY_RE.test(listEnv[2]) && isLiteralSecret(stripInlineComment(listEnv[3]))) {
          return `${listEnv[1]}${listEnv[2]}=\${${listEnv[2]}} # moved to env var by YamlGuard`;
        }
        const mapEnv = line.match(/^(\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.+)$/);
        if (mapEnv && SECRET_KEY_RE.test(mapEnv[2]) && isLiteralSecret(stripInlineComment(mapEnv[3])) && !/^image|restart|network_mode|user$/.test(mapEnv[2])) {
          return `${mapEnv[1]}${mapEnv[2]}: "\${${mapEnv[2]}}" # moved to env var by YamlGuard`;
        }
        // Bind exposed sensitive ports to 127.0.0.1
        const portLine = line.match(/^(\s*-\s*["']?)(\d{2,5}:\d{2,5}(?:\/(?:tcp|udp))?)(["']?\s*(?:#.*)?)$/);
        if (portLine) {
          const parsed = parseComposePort(portLine[2]);
          const portNum = parsed && (parsed.containerPort || parsed.hostPort);
          if (parsed && SENSITIVE_PORTS.has(portNum)) {
            return `${portLine[1]}127.0.0.1:${portLine[2]}${portLine[3]}`;
          }
        }
        return line;
      });

      // 2. Append missing hardening blocks cleanly
      const additions = [];
      if (!/^\s+restart\s*:/m.test(joined) && !/^\s+restart_policy\s*:/m.test(joined)) {
        additions.push(`${bodyIndent}restart: unless-stopped`);
      }
      if (!/no-new-privileges:true/.test(joined)) {
        if (!/^\s+security_opt\s*:/m.test(joined)) {
          additions.push(`${bodyIndent}security_opt:\n${bodyIndent}  - no-new-privileges:true`);
        }
      }
      if (!/^\s+cap_drop\s*:/m.test(joined)) {
        additions.push(`${bodyIndent}cap_drop:\n${bodyIndent}  - ALL`);
      }
      if (!/^\s+(mem_limit|cpus)\s*:/m.test(joined) && !/^\s+limits\s*:/m.test(joined)) {
        if (!/^\s+deploy\s*:/m.test(joined)) {
          additions.push(
            `${bodyIndent}deploy:\n${bodyIndent}  resources:\n${bodyIndent}    limits:\n${bodyIndent}      cpus: "0.50"\n${bodyIndent}      memory: 512M`
          );
        }
      }

      // Trim trailing blank lines inside buffer before inserting additions
      const trailingBlanks = [];
      while (patched.length && patched[patched.length - 1].trim() === '') {
        trailingBlanks.unshift(patched.pop());
      }
      out.push(...patched, ...additions, ...trailingBlanks);
      svcBuffer = [];
      currentSvcName = null;
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      const indent = line.match(/^ */)[0].length;

      if (!inServices) {
        out.push(line);
        if (/^services\s*:/.test(trimmed)) {
          inServices = true;
          servicesIndent = indent;
        }
        continue;
      }

      // Exit services section if another top-level key starts
      if (trimmed && !trimmed.startsWith('#') && indent <= servicesIndent) {
        flushService();
        inServices = false;
        out.push(line);
        continue;
      }

      // Detect service header
      if (trimmed && !trimmed.startsWith('#') && currentSvcIndent === null && indent > servicesIndent && trimmed.endsWith(':')) {
        currentSvcIndent = indent;
      }

      if (trimmed && !trimmed.startsWith('#') && currentSvcIndent !== null && indent === currentSvcIndent && /^[A-Za-z0-9_.-]+\s*:/.test(trimmed)) {
        flushService();
        currentSvcName = trimmed.replace(/:.*/, '');
        svcBuffer.push(line);
      } else if (currentSvcName) {
        svcBuffer.push(line);
      } else {
        out.push(line);
      }
    }
    flushService();
    return out.join('\n');
  }

  function hardenKubernetesText(rawText) {
    const lines = rawText.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let inEnvSecret = null;

    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];

      // Disable hostNetwork / hostPID / hostIPC / privileged
      if (/^\s+(hostNetwork|hostPID|hostIPC|privileged)\s*:\s*true\b/.test(line)) {
        line = line.replace(/true/, 'false # hardened by YamlGuard');
      }

      // Track env secret name for next line value replacement
      const envNameMatch = line.match(/^(\s*)-\s*name\s*:\s*["']?([A-Za-z0-9_.-]+)["']?/);
      if (envNameMatch && SECRET_KEY_RE.test(envNameMatch[2])) {
        inEnvSecret = { key: envNameMatch[2], indent: envNameMatch[1].length + 2 };
        out.push(line);
        continue;
      }
      if (inEnvSecret) {
        const valMatch = line.match(/^(\s*)value\s*:\s*(.+)$/);
        if (valMatch && isLiteralSecret(stripInlineComment(valMatch[2]))) {
          const pad = valMatch[1];
          out.push(`${pad}valueFrom: # hardened by YamlGuard`);
          out.push(`${pad}  secretKeyRef:`);
          out.push(`${pad}    name: app-secrets`);
          out.push(`${pad}    key: ${inEnvSecret.key}`);
          inEnvSecret = null;
          continue;
        }
        inEnvSecret = null;
      }

      out.push(line);
    }

    // Add missing container securityContext & resources for each container block
    const result = [];
    const joinedAll = out.join('\n');
    const hasContainerSec = /^\s+allowPrivilegeEscalation\s*:\s*false/m.test(joinedAll);
    const hasResources = /^\s+resources\s*:/m.test(joinedAll);

    for (let i = 0; i < out.length; i++) {
      result.push(out[i]);
      const imgMatch = out[i].match(/^(\s+)image\s*:\s*.+$/);
      if (imgMatch) {
        const pad = imgMatch[1];
        if (!hasContainerSec) {
          result.push(
            `${pad}securityContext:`,
            `${pad}  allowPrivilegeEscalation: false`,
            `${pad}  runAsNonRoot: true`,
            `${pad}  runAsUser: 10001`,
            `${pad}  readOnlyRootFilesystem: true`,
            `${pad}  capabilities:`,
            `${pad}    drop:`,
            `${pad}      - ALL`
          );
        }
        if (!hasResources) {
          result.push(
            `${pad}resources:`,
            `${pad}  requests:`,
            `${pad}    cpu: "100m"`,
            `${pad}    memory: "128Mi"`,
            `${pad}  limits:`,
            `${pad}    cpu: "500m"`,
            `${pad}    memory: "512Mi"`
          );
        }
      }
    }

    return result.join('\n');
  }

  // --- Simple LCS line diff ---
  function computeDiff(oldText, newText) {
    const a = oldText.replace(/\r\n/g, '\n').split('\n');
    const b = newText.replace(/\r\n/g, '\n').split('\n');
    const m = a.length;
    const n = b.length;
    const dp = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));

    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }

    const diff = [];
    let i = 0, j = 0;
    while (i < m && j < n) {
      if (a[i] === b[j]) {
        diff.push({ type: 'same', text: a[i] });
        i++; j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        diff.push({ type: 'del', text: a[i] });
        i++;
      } else {
        diff.push({ type: 'add', text: b[j] });
        j++;
      }
    }
    while (i < m) diff.push({ type: 'del', text: a[i++] });
    while (j < n) diff.push({ type: 'add', text: b[j++] });
    return diff;
  }

  function auditManifest(rawText) {
    if (!rawText || !rawText.trim()) {
      return { type: 'empty', score: 100, findings: [], hardened: '', diff: [], counts: { critical: 0, high: 0, medium: 0, low: 0 } };
    }

    const docs = parseYAML(rawText);
    const type = detectType(docs);
    let findings = [];

    for (const doc of docs) {
      if (doc.data.services && typeof doc.data.services === 'object') {
        findings = findings.concat(auditCompose(doc));
      }
      if (doc.data.apiVersion && doc.data.kind) {
        findings = findings.concat(auditKubernetes(doc));
      }
    }

    const severityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
    findings.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

    const counts = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const f of findings) counts[f.severity]++;

    let hardened = rawText;
    if (type === 'compose') hardened = hardenComposeText(rawText);
    else if (type === 'kubernetes') hardened = hardenKubernetesText(rawText);
    else if (type === 'mixed') hardened = hardenKubernetesText(hardenComposeText(rawText));

    const diff = computeDiff(rawText, hardened);

    return {
      type,
      docCount: docs.length,
      score: calculateScore(findings),
      findings,
      counts,
      hardened,
      diff
    };
  }

  function toMarkdownReport(result) {
    const lines = [
      `# YamlGuard Audit Report`,
      ``,
      `- **Manifest type:** ${result.type}`,
      `- **Security score:** ${result.score}/100`,
      `- **Findings:** ${result.counts.critical} Critical · ${result.counts.high} High · ${result.counts.medium} Medium · ${result.counts.low} Low`,
      ``
    ];
    if (!result.findings.length) {
      lines.push(`No issues detected.`);
    } else {
      lines.push(`| Severity | Rule | Scope | Issue | Recommended Fix |`);
      lines.push(`|---|---|---|---|---|`);
      for (const f of result.findings) {
        lines.push(`| **${f.severity.toUpperCase()}** | \`${f.id}\` | \`${f.scope}\` | ${f.title} | ${f.fix} |`);
      }
    }
    return lines.join('\n');
  }

  const EXAMPLES = {
    compose: `services:
  web:
    image: nginx:latest
    privileged: true
    ports:
      - "8080:80"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    environment:
      - API_SECRET=super-secret-prod-key-9912
      - APP_ENV=production

  db:
    image: postgres
    ports:
      - "5432:5432"
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: my_plain_password_123
      POSTGRES_DB: appdb
`,
    kubernetes: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: payments-api
  namespace: production
spec:
  replicas: 2
  selector:
    matchLabels:
      app: payments-api
  template:
    metadata:
      labels:
        app: payments-api
    spec:
      hostNetwork: true
      containers:
        - name: api
          image: ghcr.io/acme/payments-api:latest
          ports:
            - containerPort: 8080
          env:
            - name: STRIPE_API_KEY
              value: sk_live_example_hardcoded_value
            - name: LOG_LEVEL
              value: info
`
  };

  const api = { parseYAML, auditManifest, computeDiff, toMarkdownReport, EXAMPLES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.YamlGuard = api;
})(typeof window !== 'undefined' ? window : globalThis);
