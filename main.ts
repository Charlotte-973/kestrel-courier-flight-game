// Kestrel Courier — hand-in program (Node 22, standard library only).
//
// The game lives beside this file: game/ holds the static browser game
// (index.html plus its ES modules, no network, no build step) and
// screenshots/ holds real renders of it. This program copies both into the
// output directory — /output in the grader, MAKEFUN_OUTPUT_DIR elsewhere —
// and writes dossier.json there with the kit's buildDossier, so the judge
// reads exactly the game and screenshots that were handed in.
//
// Local check:  mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The gate's caps: dossier text, screenshot count/size, and the game tree's
// file count, total bytes and path length. Passing them here means a local
// run refuses anything the scorer would refuse, before it is submitted.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(outputDir, { recursive: true });
cpSync(join(repoRoot, 'game'), join(outputDir, 'game'), { recursive: true });
mkdirSync(join(outputDir, 'screenshots'), { recursive: true });
if (existsSync(join(repoRoot, 'screenshots'))) {
  cpSync(join(repoRoot, 'screenshots'), join(outputDir, 'screenshots'), { recursive: true });
}

try {
  const dossier = buildDossier(outputDir, caps);
  writeFileSync(join(outputDir, 'dossier.json'), dossier);
  console.log(`Kestrel Courier handed in: dossier.json (${dossier.length} bytes) written to ${outputDir}`);
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`main.ts: buildDossier refused this entry: ${err.message}`);
    console.error('Check game/ file count and size, and that screenshots/ holds 3-4 images of at most 256 KiB.');
    process.exitCode = 1;
  } else {
    throw err;
  }
}
