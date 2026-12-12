# Stack logos

Each mark below is the owner's own artwork, downloaded from that project's official site. None are
redrawn, traced, recoloured beyond a monochrome-on-dark treatment, or taken from a third-party logo
collection. They are used here only to indicate that Mainspring integrates with the named project.

| File | Project | Official source (page → asset) | Treatment |
| --- | --- | --- | --- |
| `arc.svg` | Arc | https://arc.io header mark → `https://cdn.prod.website-files.com/685311a976e7c248b5dfde95/699e21e934a48439675361dc_arc-icon.svg` | Unmodified; already a white mark for dark backgrounds. |
| `walrus.svg` | Walrus | https://docs.wal.app (site logo) → `https://docs.wal.app/img/logo.svg` | Unmodified geometry; the source ships no `fill`, so a uniform `#faf8f5` (site ink) is applied. |
| `sui.svg` | Sui | https://sui.io header lockup → `https://cdn.prod.website-files.com/68e8e0120513ba12c5cd12e0/691b669368b8677fe201e79a_logo-sui.svg` | The droplet path is extracted verbatim from the lockup, in its own viewBox; fill set to `#faf8f5`. |
| `seal.svg` | Seal | https://sui.io (Seal mark) → `https://cdn.prod.website-files.com/68e8e0120513ba12c5cd12e0/6abcf01ed0c37880848d424e_seal-logo.svg` | Unmodified. |
| `morse.svg` | Morse | https://morsecms.xyz header brand link (`aria-label="Morse home"`), inline SVG | Path and stroke copied verbatim; stroke colour set to `#faf8f5` instead of `currentColor`. |

Seal is the one mark without a standalone vector on its own site: https://seal.mystenlabs.com
publishes the mascot only inside wordmark lockups (`Seal Logo Lockup_Clouds.svg`, cream mascot on a
near-black wordmark), plus a 32×32 PNG favicon. The vector above is the same mascot drawing, taken
from the seal mark Sui publishes for it.

The CDN hosts above (`cdn.prod.website-files.com`) are the Webflow asset buckets of the projects' own
sites — the files are served by `arc.io` and `sui.io` themselves, not by an aggregator.

Heights are tuned per mark in `src/components/ProofStrip.astro` so the five read at one optical size:
the Walrus `W` and Morse glyph are wide and heavy, so they sit shorter than the tall Sui droplet and
Arc `A`.

Brand assets remain the property of their owners. If a project publishes a brand kit that permits
logo use in an integrations strip, that kit governs; nothing here grants a licence to the marks.
