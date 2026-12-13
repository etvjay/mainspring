/**
 * Fill every `[data-registry]` node with the registry the service is actually running.
 *
 * Markup renders the compiled fallback so the page is right with scripting off and correct on arrival
 * when the service is down; this upgrades it to the live value, and records where it came from so a
 * reader can tell an address read from the service from one that is only the last known deployment.
 */
import { readRegistry, shortRegistry } from "../lib/registry";
import { NETWORKS } from "../content/networks";
import { selectedNetwork } from "../lib/network-store";

export async function mountRegistryLabels(root: ParentNode = document): Promise<void> {
  const nodes = [...root.querySelectorAll<HTMLElement>("[data-registry]")];
  if (nodes.length === 0) return;
  const read = await readRegistry();
  const explorer = NETWORKS[selectedNetwork()].arc.explorer;
  for (const node of nodes) {
    const full = node.dataset.registry === "full";
    node.textContent = full ? read.address : shortRegistry(read.address, 10, 4);
    node.dataset.registrySource = read.source;
    node.title =
      read.source === "api"
        ? `${read.address}, read from the service`
        : `${read.address}, the last known deployment${read.error ? ` (${read.error})` : ""}`;
    // The address and its explorer are one pair: take the host from the selected network, never from
    // the markup a testnet build shipped.
    if (node instanceof HTMLAnchorElement) node.setAttribute("href", `${explorer}/address/${read.address}`);
  }

  // The footer's status line states what this read found, so it never claims a service state it did
  // not measure. `api` means `/health` answered and named a registry.
  const label = document.querySelector<HTMLElement>("[data-status-label]");
  const dot = document.querySelector<HTMLElement>("[data-status-dot]");
  if (label && dot) {
    const up = read.source === "api";
    label.textContent = up ? "Service answering" : "Service not answering";
    dot.dataset.state = up ? "up" : "down";
  }
}
