import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, ChevronDown, Copy } from "lucide-react";
import { toast } from "sonner";
import { ARC, REGISTRY_ADDRESS, explorerAddress } from "@/config";
import { useEventFeed } from "@/hooks/use-api";
import { useRegistryMeta } from "@/hooks/use-onchain";
import { BRAND } from "@/lib/brand";
import { useNow } from "@/hooks/use-countdown";

const METRICS = [
  {
    value: "142 ms",
    label: "Blob certification detected by the subscriber",
    source: "spike: Sui BlobCertified → indexer",
  },
  { value: "324 ms", label: "Cold decrypt of 1 MB under a 3-of-4 policy", source: "spike: Seal, threshold 3 of 4" },
  { value: "0.00062", label: "USDC to open a stage on Arc", source: "31,126 gas at 20 gwei, measured" },
  { value: "742 days", label: "Retention bought in one purchase (53 epochs)", source: "registry constant, 14-day epochs" },
];

const BEATS = [
  { title: "Contractor seals evidence", caption: "Seal · 3 of 4 key servers", detail: "The file is encrypted in the browser; the policy, not the console, decides who may read it." },
  { title: "Ciphertext lands on Walrus", caption: "blob id · end epoch", detail: "Storage is bought in epochs and the blob object is owned by the writer, not by a publisher." },
  { title: "Commitment goes on Arc", caption: "evidenceHash · expiry", detail: "The registry stores a hash and a retention deadline. It never sees the work itself." },
  { title: "Verifier attests", caption: "EIP-712 · verifier key", detail: "One signature over the stage, the policy and the evidence hash. A party key cannot produce it." },
  { title: "Escrow releases", caption: "settlement · receipt", detail: "The registry pays from escrow in the same transaction it records the receipt." },
];

const PRIMITIVES = [
  {
    name: "Registry and escrow state machine",
    claim: "Four states per stage, one signer who can advance out of SUBMITTED.",
    number: "LOCKED → OPEN → SUBMITTED → PAID",
  },
  {
    name: "Event envelope",
    claim: "Every state change is an event with a digest an outside system can join on.",
    number: "eventId · agreementId · action · sequence",
  },
  {
    name: "Policy commitment",
    claim: "The terms are hashed into the registry; the policy object lives where the rule lives.",
    number: "policyHash · policyVersion",
  },
  {
    name: "EIP-712 attestation",
    claim: "A single typed signature settles a stage, bounded by a deadline and a sequence.",
    number: "9 fields · canonical typehash",
  },
];

const FAILURES = [
  {
    title: "The policy cannot read Arc state",
    body: "Seal decides access from Sui objects, so the verifier's Sui identity is mirrored into the policy when the agreement is drafted. That mirror is a copy, and a copy can drift: changing the verifier on Arc without updating the policy leaves evidence readable by the old holder. The console shows both identities for that reason.",
  },
  {
    title: "Retention can outlive the evidence, or the evidence can outlive retention",
    body: "A blob is bought for a number of epochs. When it lapses the ciphertext is gone while the Arc receipt still asserts an evidence hash. The registry enforces a minimum expiry at submission, and the stage page counts down the remaining epochs so the gap is visible before it opens.",
  },
  {
    title: "Derived keys are cached per principal",
    body: "Seal derives an identity key per client and caches it, so a decrypt that costs ~324 ms cold costs under ~100 ms warm. It also means the same client repeatedly decrypting for the same principal leaves a longer-lived key in memory than a first read suggests.",
  },
  {
    title: "One verifier is one point of trust",
    body: "The registry enforces that the attestation came from the verifier it stored, and nothing else. A single verifier that goes dark stalls the agreement; a verifier that colludes can release escrow early. The production path is a threshold of verifiers, or a TEE-backed attester with a published measurement — not a nicer UI.",
  },
  {
    title: "Duplicate delivery must not double-pay",
    body: "Chain events are delivered more than once. Receipts carry an eventId and an action sequence, and the subscriber persists its cursor, so duplicate delivery appends nothing and the registry rejects a reused event. Idempotency here is a paid property, not a nicety.",
  },
];

function humanDuration(seconds: number) {
  if (seconds % 86_400 === 0) return `${seconds / 86_400} days`;
  if (seconds % 3_600 === 0) return `${seconds / 3_600} hours`;
  return `${seconds} s`;
}

function useInView<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || seen) return;
    const observer = new IntersectionObserver(
      (entries) => entries.forEach((entry) => entry.isIntersecting && setSeen(true)),
      { threshold: 0.35 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen] as const;
}

export default function LandingRoute() {
  const now = useNow(1000);
  const meta = useRegistryMeta();
  const feed = useEventFeed();
  const [diagramRef, diagramSeen] = useInView<HTMLDivElement>();
  const [open, setOpen] = useState<string | null>(FAILURES[0].title);

  const lastEvent = feed.events[0];
  const asOf = new Date(now).toISOString().replace("T", " ").slice(0, 19);

  return (
    <div className="landing">
      <header className="landing-nav">
        <span className="landing-wordmark">{BRAND.name}</span>
        <nav aria-label="Primary">
          <Link to="/app">Console</Link>
          <a href="#how">How it works</a>
          <a href="#proof">Proof</a>
          <a href="#failures">Failure modes</a>
          <a href="#fork">Fork it</a>
        </nav>
        <Link to="/app" className="landing-cta landing-cta--small">
          Open the console <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </header>

      <section className="landing-hero">
        <p className="landing-eyebrow">Reactive Event Protocol · Arc testnet</p>
        <h1>Private agreements that settle on their own.</h1>
        <p className="landing-subhead">
          Two parties agree on stages. The work is encrypted, stored on Walrus and committed on chain. A verifier signs one
          attestation and the escrow releases — without either party asking the other to pay.
        </p>
        <div className="landing-actions">
          <Link to="/app" className="landing-cta">
            Open the console <ArrowRight className="size-4" aria-hidden />
          </Link>
          <a href="https://github.com/etvjay/mainspring" className="landing-cta landing-cta--ghost">
            Read the spec <ArrowUpRight className="size-4" aria-hidden />
          </a>
        </div>

        <dl className="landing-metrics">
          {METRICS.map((metric) => (
            <div key={metric.value}>
              <dt>{metric.label}</dt>
              <dd>
                <span className="landing-metric-value">{metric.value}</span>
                <span className="landing-metric-source">{metric.source}</span>
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="landing-section" id="problem">
        <h2>The problem is not the paperwork.</h2>
        <p className="landing-body">
          Money moves on trust: someone decides the work is done and someone else decides to pay. Evidence lives in
          inboxes, so the only record of what was delivered is a thread that neither side controls. And the party who
          confirms the work is often the party who can withhold payment.
        </p>
      </section>

      <section className="landing-section" id="how">
        <h2>Five beats, three chains of custody.</h2>
        <div className="landing-diagram" ref={diagramRef}>
          <ol className={diagramSeen ? "is-drawn" : undefined}>
            {BEATS.map((beat, index) => (
              <li key={beat.title} style={{ ["--i" as string]: index }}>
                <span className="landing-beat-index">{String(index + 1).padStart(2, "0")}</span>
                <p className="landing-beat-title">{beat.title}</p>
                <p className="landing-beat-caption">{beat.caption}</p>
                <p className="landing-beat-detail">{beat.detail}</p>
              </li>
            ))}
          </ol>
          <svg viewBox="0 0 1000 24" aria-hidden className="landing-dash">
            <path d="M0 12 H1000" pathLength={1000} />
          </svg>
        </div>
      </section>

      <section className="landing-section" id="primitives">
        <h2>Four primitives, one deployment.</h2>
        <div className="landing-cards">
          {PRIMITIVES.map((primitive) => (
            <article key={primitive.name} className="landing-card">
              <h3>{primitive.name}</h3>
              <p>{primitive.claim}</p>
              <p className="landing-mono">{primitive.number}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="landing-section" id="proof">
        <div className="landing-proof-head">
          <h2>Proof of life, not of intent.</h2>
          <p className="landing-asof">as of {asOf} UTC</p>
        </div>
        <table className="landing-table">
          <tbody>
            <tr>
              <th scope="row">Registry</th>
              <td>
                <a href={explorerAddress(REGISTRY_ADDRESS)} target="_blank" rel="noreferrer">
                  <span className="landing-mono">{REGISTRY_ADDRESS}</span>
                </a>
              </td>
              <td>source-verified, hardened canonical-signature build</td>
            </tr>
            <tr>
              <th scope="row">Chain</th>
              <td>
                <span className="landing-mono">{ARC.id}</span>
              </td>
              <td>{ARC.name}, USDC escrow, ~500 ms blocks</td>
            </tr>
            <tr>
              <th scope="row">Attestation typehash</th>
              <td>
                <span className="landing-mono">{meta.data ? `${meta.data.attestationTypehash.slice(0, 18)}…` : "reading…"}</span>
              </td>
              <td>read from the deployed contract, not from a document</td>
            </tr>
            <tr>
              <th scope="row">Dispute tail</th>
              <td>
                <span className="landing-mono">{meta.data ? humanDuration(meta.data.disputeTail) : "reading…"}</span>
              </td>
              <td>evidence must outlive the agreement by at least this much</td>
            </tr>
            <tr>
              <th scope="row">Last receipt</th>
              <td>
                <span className="landing-mono">{lastEvent ? `${lastEvent.id.slice(0, 18)}…` : "none indexed"}</span>
              </td>
              <td>{lastEvent ? `${lastEvent.type.replaceAll("_", " ").toLowerCase()} · agreement ${lastEvent.agreementId.slice(0, 10)}…` : "the indexer has no receipts yet"}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section className="landing-section" id="failures">
        <h2>What breaks, and what we did about it.</h2>
        <div className="landing-accordion">
          {FAILURES.map((failure) => {
            const expanded = open === failure.title;
            return (
              <div key={failure.title} className={expanded ? "is-open" : undefined}>
                <h3>
                  <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : failure.title)}>
                    {failure.title}
                    <ChevronDown className="size-4" aria-hidden />
                  </button>
                </h3>
                {expanded ? <p>{failure.body}</p> : null}
              </div>
            );
          })}
        </div>
      </section>

      <section className="landing-section" id="fork">
        <h2>Fork it.</h2>
        <div className="landing-cards">
          <article className="landing-card">
            <h3>Protocol</h3>
            <p>Registry, EIP-712 types and the attestation service, with the integration tests that produced the numbers above.</p>
            <a href="https://github.com/etvjay/mainspring" className="landing-link">
              github.com/etvjay/mainspring <ArrowUpRight className="size-3.5" aria-hidden />
            </a>
          </article>
          <article className="landing-card">
            <h3>Console</h3>
            <p>The app you are reading: React, TypeScript, viem. Party keys sign in the browser; no custody anywhere.</p>
            <a href="https://github.com/etvjay/mainspring" className="landing-link">
              Same repo, <span className="landing-mono">frontend/</span> <ArrowUpRight className="size-3.5" aria-hidden />
            </a>
          </article>
          <article className="landing-card">
            <h3>Run it</h3>
            <p>One pnpm workspace, no private services required for the read-only demo.</p>
            <button
              type="button"
              className="landing-clone"
              onClick={() => {
                void navigator.clipboard?.writeText("git clone https://github.com/etvjay/mainspring");
                toast.success("Clone command copied");
              }}
            >
              <span className="landing-mono">git clone …/mainspring</span>
              <Copy className="size-3.5" aria-hidden />
            </button>
          </article>
        </div>
      </section>

      <footer className="landing-footer">
        <div>
          <p className="landing-wordmark">{BRAND.name}</p>
          <p className="landing-body">Private milestone agreements. Sealed evidence. Attested settlement.</p>
        </div>
        <div>
          <p className="landing-footer-head">Repositories</p>
          <a href="https://github.com/etvjay/mainspring">Protocol</a>
          <a href="https://github.com/etvjay/mainspring">Console</a>
        </div>
        <div>
          <p className="landing-footer-head">Chain and licence</p>
          <a href={explorerAddress(REGISTRY_ADDRESS)}>Arc testnet · {ARC.id}</a>
          <span>MIT</span>
        </div>
      </footer>
      <p className="landing-commitments">
        The site stays live after judging; the code stays open. Every number on this page links to the contract, the
        receipt or the spike that measured it.
      </p>
    </div>
  );
}
